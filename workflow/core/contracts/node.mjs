import { bindPorts, checkId, deferredPort, defineGuide, defineRule, fail, fields, freezeDefinition, incoming,
  level, names, owns, ports, references, text, validateModule, versioned } from './index.mjs';

export const scopes = ['core', 'workflow', 'node'];
export function indexed(items, key, where) {
  if (!Array.isArray(items)) fail(where, '需要数组');
  const map = new Map();
  for (const item of items) {
    const id = item?.[key];
    checkId(id, where);
    if (map.has(id)) fail(where, `重复标识 ${id}`);
    map.set(id, item);
  }
  return map;
}
export function shared(items, scope, where) {
  const map = indexed(items ?? [], 'id', where);
  return Object.fromEntries([...map].map(([id, item]) => {
    fields(item, ['id', 'use'], where);
    validateModule(item.use, `${where}.${id}`);
    return [`${scope}.${id}`, item.use];
  }));
}

// 未装配时只解析节点内部的端口、资源和依赖。外部钩子与上层资源等到装配时绑定。
export function sortedSteps(items, node, where, flow, startup, owners = new Map()) {
  const mounts = indexed(items, 'id', where);
  const dependencies = new Map();
  for (const [id, step] of mounts) {
    const label = `${where}.${id}`;
    const scope = owners.get(step) ?? node;
    const canRead = other => !step.on || (other?.on && (scope === owners.get(other) || owners.get(other)?.level === 'core'));
    if (['run', ...scopes].includes(id)) fail(label, '步骤标识与保留作用域重名');
    fields(step, ['id', 'use', 'from', 'uses', 'guides', 'rules', 'after', 'order', 'when', 'onError', ...(owners.has(step) ? ['on'] : [])], label);
    validateModule(step.use, label, true);
    if ((owns(step, 'order') && !Number.isFinite(step.order)) || (owns(step, 'when') && typeof step.when !== 'function') ||
      (owns(step, 'onError') && !['continue', 'block'].includes(step.onError))) fail(label, '无效调度条件');
    if (owns(step, 'after')) names(step.after, label + '.after');
    for (const key of ['uses', 'guides', 'rules']) {
      for (const name of references(step, key, label)) {
        const [level, resource, ...extra] = name.split('.');
        if (!scopes.includes(level) || !resource || extra.length) fail(label, '无效 ' + key + ' 引用 ' + name);
        checkId(resource, label);
        if (!flow && level !== 'node') continue;
        if (key === 'uses' && !owns(scope.services, name)) fail(label, `未知共享能力 ${name}`);
        if (!flow && key !== 'uses' && !scope.resources[key].has(resource)) fail(label, `未注册的 ${key} ${name}`);
      }
    }
    const deps = new Set();
    for (const dep of step.after ?? []) {
      checkId(dep, label);
      if (flow || mounts.has(dep) || ['run', ...scopes].includes(dep)) deps.add(dep);
    }
    bindPorts(step.use.inputs, step.from, (ref) => {
      const [prefix, key, output, startPort, ...rest] = ref.split('.');
      if (prefix === 'run' && key === 'start' && output && startPort && !rest.length) {
        checkId(output, label); checkId(startPort, label);
        if (!flow) return deferredPort;
        const hook = startup?.get(output);
        return canRead(hook) ? hook?.use.outputs[startPort] : undefined;
      }
      if (prefix === 'run' && key === 'input' && output && startPort === undefined) {
        checkId(output, label);
        return flow ? flow.inputs[output] : deferredPort;
      }
      if (ref === 'run.incoming' && node.definition) return incoming;
      if (!key || output !== undefined || ['run', 'core', 'workflow'].includes(prefix)) return undefined;
      checkId(prefix, label); checkId(key, label);
      if (prefix === 'node') return node.definition?.inputs[key];
      if (!flow && !mounts.has(prefix)) return deferredPort;
      deps.add(prefix);
      return mounts.get(prefix)?.use.outputs[key];
    }, label);
    for (const dep of deps) {
      if (!mounts.has(dep)) fail(label, `未知步骤依赖 ${dep}`);
      if (!canRead(mounts.get(dep))) fail(label, `钩子不能引用下层私有步骤 ${dep}`);
    }
    dependencies.set(id, deps);
  }
  const sorted = [];
  const done = new Set();
  while (done.size < mounts.size) {
    const ready = [...mounts.values()].filter(s => !done.has(s.id) && [...dependencies.get(s.id)].every(d => done.has(d)));
    ready.sort((a, b) => (a.order ?? 100) - (b.order ?? 100) || (a.id < b.id ? -1 : 1));
    if (!ready.length) fail(where, `步骤依赖环 ${[...mounts.keys()].filter(k => !done.has(k)).join(', ')}`);
    const next = ready[0];
    done.add(next.id);
    sorted.push(next);
  }
  return sorted;
}

export function defineNode(value) {
  const where = value?.id ?? 'node';
  level(value, ['id', 'goal', 'inputs', 'outputs', 'expose', 'steps', 'accept', 'acceptRework'], where);
  checkId(value.id, where);
  if (!versioned(value.version)) fail(where, '节点需要正整数 version');
  if (owns(value, 'acceptRework') && typeof value.acceptRework !== 'function') fail(where, 'acceptRework 需要函数');
  if (!text(value.goal) || typeof value.accept !== 'function' || !Array.isArray(value.steps)) fail(where, '节点需要 goal、steps 和 accept');
  ports(value.inputs, where); ports(value.outputs, where);
  const resources = {};
  for (const [key, validate] of [['guides', defineGuide], ['rules', defineRule]]) {
    resources[key] = indexed(value[key] ?? [], 'id', where + '.' + key);
    for (const entry of resources[key].values()) validate(entry);
  }
  const services = shared(value.shared, 'node', where + '.shared');
  const steps = new Map(sortedSteps(value.steps, { definition: value, resources, services }, where).map(s => [s.id, s]));
  bindPorts(value.outputs, value.expose, ref => {
    const [id, name, ...rest] = ref.split('.');
    return !rest.length && steps.get(id)?.use.outputs[name];
  }, where + '.expose');
  return freezeDefinition(value);
}
