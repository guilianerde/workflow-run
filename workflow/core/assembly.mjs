import { createHash } from 'node:crypto';

const owns = (obj, key) => Object.hasOwn(obj, key);
const scopes = ['core', 'workflow', 'node'];
const fail = (where, message) => { throw new Error(`${where}: ${message}`); };
const record = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const checkId = (value, where) => {
  if (typeof value !== 'string' || !/^[\p{L}\p{N}_-]+$/u.test(value) ||
      (value === 'prototype' || Object.hasOwn(Object.prototype, value))) fail(where, `非法标识 ${value}`);
};

export function contract(id, validate, version = 1) { return { id, version, validate }; }
export const port = (spec) => spec.contract ?? spec;
function fields(value, allowed, where) {
  if (!record(value)) fail(where, '需要声明对象');
  for (const name of Object.keys(value)) if (!allowed.includes(name)) fail(where, `不支持字段 ${name}`);
}
function ports(specs, where) {
  if (!record(specs)) fail(where, '需要命名端口');
  for (const [key, spec] of Object.entries(specs)) {
    checkId(key, where);
    const type = spec && port(spec);
    if (!type?.id || type.version == null || typeof type.validate !== 'function') fail(where, `无效契约 ${key}`);
  }
}
export function validateValues(specs, values, where) {
  if (!record(values)) fail(where, '需要命名输入或输出');
  for (const name of Object.keys(values)) if (!owns(specs, name)) fail(where, `未知端口 ${name}`);
  for (const [name, spec] of Object.entries(specs)) {
    if (!owns(values, name) && spec.optional) continue;
    if (!owns(values, name) || port(spec).validate(values[name]) !== true) fail(where, `端口 ${name} 缺失或不符合 ${port(spec).id}`);
  }
}
export function validateModule(use, where) {
  if (!use?.id || typeof use.run !== 'function') fail(where, '需要含 id 和 run 的模块');
  ports(use.inputs, where); ports(use.outputs, where);
  for (const key of ['resume', 'recover']) if (use[key] !== undefined && typeof use[key] !== 'function') fail(where, `${key} 需要函数`);
  if (use.idempotent !== undefined && typeof use.idempotent !== 'boolean') fail(where, 'idempotent 需要布尔值');
  if (use.reply) ports({ reply: use.reply }, where);
}
function indexed(items, key, where) {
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
function shared(items, scope, where) {
  const map = indexed(items ?? [], 'id', where);
  return Object.fromEntries([...map].map(([id, item]) => {
    fields(item, ['id', 'use'], where);
    validateModule(item.use, `${where}.${id}`);
    return [`${scope}.${id}`, item.use];
  }));
}
function bindPorts(specs, from = {}, source, where) {
  if (!record(from)) fail(where, 'from/bind/expose 需要对象');
  for (const name of Object.keys(from)) if (!owns(specs, name)) fail(where, `未知端口 ${name}`);
  for (const [name, spec] of Object.entries(specs)) {
    if (!owns(from, name) && spec.optional) continue;
    if (typeof from[name] !== 'string') fail(where, `缺少输入输出绑定 ${name}`);
    const upstream = source(from[name]);
    if (!upstream) fail(where, `未知来源 ${from[name]}`);
    if (port(upstream).id !== port(spec).id || port(upstream).version !== port(spec).version) {
      fail(where, `契约不匹配 ${from[name]} → ${name}`);
    }
  }
}
function hooks(list, where) {
  if (!Array.isArray(list)) fail(where, 'hooks 需要数组');
  for (const hook of list) if (!['run.start', 'node.enter'].includes(hook.on)) fail(where, `未知事件 ${hook.on}`);
  return list;
}

function plan(items, node, flow, startup, where) {
  const mounts = indexed(items, 'id', where);
  const dependencies = new Map();
  for (const [id, step] of mounts) {
    const label = `${where}.${id}`;
    if (['run', ...scopes].includes(id)) fail(label, '步骤标识与保留作用域重名');
    fields(step, ['id', 'use', 'from', 'uses', 'after', 'order', 'when', 'onError', ...(step.on ? ['on'] : [])], label);
    validateModule(step.use, label);
    if (!Number.isFinite(step.order ?? 100) || typeof (step.when ?? (() => true)) !== 'function' ||
      !['continue', 'block'].includes(step.onError ?? 'block')) fail(label, '无效调度条件');
    if (!Array.isArray(step.after ?? []) || (step.uses !== undefined && !Array.isArray(step.uses))) fail(label, 'after/uses 需要数组');
    for (const name of step.uses ?? []) {
      if (typeof name !== 'string' || !owns(node.services, name)) fail(label, `未知共享能力 ${name}`);
    }
    const deps = new Set(step.after ?? []);
    bindPorts(step.use.inputs, step.from, (ref) => {
      const [prefix, key, output, startPort, ...rest] = ref.split('.');
      if (prefix === 'run' && key === 'start' && startPort && !rest.length) return startup?.get(output)?.use.outputs[startPort];
      if (prefix === 'run' && key === 'input' && output && !startPort && !node.key) return flow.inputs[output];
      if (!key || output) return undefined;
      if (prefix === 'node') return node.definition?.inputs[key];
      deps.add(prefix);
      return mounts.get(prefix)?.use.outputs[key];
    }, label);
    for (const dep of deps) if (!mounts.has(dep)) fail(label, `未知步骤依赖 ${dep}`);
    dependencies.set(id, deps);
  }
  const sorted = [];
  const done = new Set();
  while (done.size < mounts.size) {
    const ready = [...mounts.values()].filter(s => !done.has(s.id) && [...dependencies.get(s.id)].every(d => done.has(d)));
    ready.sort((a, b) => (a.order ?? 100) - (b.order ?? 100) || (a.id < b.id ? -1 : 1));
    if (!ready.length) fail(where, `步骤依赖环 ${[...mounts.keys()].filter(k => !done.has(k)).join(', ')}`);
    const next = ready[0];
    const services = Object.fromEntries((next.uses ?? []).map(name => [name, node.services[name]]));
    done.add(next.id);
    sorted.push({ ...next, services });
  }
  return sorted;
}

export function assemblyDigest(definition) {
  const canonical = (value) => {
    if (typeof value === 'function') return { $function: Function.prototype.toString.call(value) };
    if (Array.isArray(value)) return value.map(canonical);
    if (record(value)) return Object.fromEntries(Object.keys(value).sort().map(k => [k, canonical(value[k])]));
    return value;
  };
  return createHash('sha256').update(JSON.stringify(canonical(definition))).digest('hex');
}

// 声明是数据和函数引用。每个项目和每次编译拥有自己的挂载对象。
export function copyDeclarations(value) {
  if (Array.isArray(value)) return value.map(copyDeclarations);
  if (record(value)) return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, copyDeclarations(item)]));
  return value;
}

export function compileAssembly(declarations) {
  const core = copyDeclarations(declarations);
  const flows = indexed(core.workflows, 'id', 'core.workflows');
  const projectServices = shared(core.shared, 'core', 'core.shared');
  const globalHooks = hooks(core.hooks ?? [], 'core.hooks');
  const result = new Map();
  for (const [id, flow] of flows) {
    ports(flow.inputs, id);
    const nodes = indexed(flow.nodes, 'key', id + '.nodes');
    if (!nodes.has(flow.entry)) fail(id, `未知入口 ${flow.entry}`);
    const services = { ...projectServices, ...shared(flow.shared, 'workflow', id + '.shared') };
    const events = [...globalHooks, ...hooks(flow.hooks ?? [], id)];
    const start = plan(events.filter(h => h.on === 'run.start'), { services }, flow, null, id + '.run.start');
    const startup = new Map(start.map(h => [h.id, h]));
    const locations = new Map();
    for (const [key, position] of nodes) {
      const where = `${id}.${key}`;
      fields(position, ['key', 'use', 'from', 'expose'], where);
      const def = position.use;
      if (!def?.id || !def.goal || typeof def.accept !== 'function' || !Array.isArray(def.steps)) fail(where, '节点需要 id、goal、steps 和 accept');
      ports(def.inputs, where); ports(def.outputs, where);
      for (const s of def.steps) if (s.on !== undefined) fail(where, `节点步骤不能声明事件 ${s.id}`);
      const location = { key, definition: def, position, services: { ...services, ...shared(def.shared, 'node', where) } };
      location.plan = plan([...events.filter(h => h.on === 'node.enter'), ...def.steps], location, flow, startup, where);
      const steps = new Map(location.plan.map(s => [s.id, s]));
      bindPorts(def.outputs, position.expose, (ref) => {
        const [s, p, ...rest] = ref.split('.');
        return !rest.length && steps.get(s)?.use.outputs[p];
      }, where + '.expose');
      locations.set(key, location);
    }
    const edges = [...indexed(flow.transitions, 'id', id + '.transitions').values()];
    const fallback = new Set();
    for (const e of edges) {
      fields(e, ['id', 'from', 'to', 'on', 'when', 'bind'], id + '.' + e.id);
      if (!nodes.has(e.from) || !(e.to === '$end' || nodes.has(e.to))) fail(id, `转移端点错误 ${e.id}`);
      if (!['accepted', 'rework'].includes(e.on ?? 'accepted') || (e.when !== undefined && typeof e.when !== 'function')) fail(id, `转移条件错误 ${e.id}`);
      if (e.on === 'rework' && (!e.when || e.to === '$end')) fail(id, `返工需要目标节点和证据条件 ${e.id}`);
      if (e.to === '$end' && e.bind) fail(id, '结束出口不能绑定节点输入');
      if (!e.when && fallback.has(e.from)) fail(id, `重复兜底 ${e.from}`);
      if (!e.when) fallback.add(e.from);
    }
    const reachable = (origin) => {
      const seen = new Set([origin]);
      for (const key of seen) for (const edge of edges) if (edge.from === key) seen.add(edge.to);
      return seen;
    };
    const routes = new Map([...nodes.keys()].map(k => [k, reachable(k)]));
    for (const [key, location] of locations) {
      if (!routes.get(flow.entry).has(key)) fail(id, `节点不可达 ${key}`);
      const incoming = edges.filter(e => e.to === key);
      if (flow.entry === key) incoming.push(null);
      for (const edge of incoming) {
        const from = { ...location.position.from, ...edge?.bind };
        bindPorts(location.definition.inputs, from, (ref) => {
          const [a, b, c, ...rest] = ref.split('.');
          if (a === 'run' && b === 'input' && c !== undefined && !rest.length) return flow.inputs[c];
          if (!edge || c || !routes.get(a)?.has(edge.from)) return undefined;
          return locations.get(a)?.definition.outputs[b];
        }, `${id}.${key} 入边 ${edge?.id ?? 'entry'}`);
      }
    }
    result.set(id, { flow, locations, start, services, edges, digest: assemblyDigest({ capabilityProtocol: 2, flow, globalHooks, projectServices, version: core.version }) });
  }
  return result;
}

export function selectTransition(edges, current, context, isRework = false) {
  const event = isRework ? 'rework' : 'accepted';
  const candidates = edges.filter(e => e.from === current && (e.on ?? 'accepted') === event);
  const matches = candidates.filter(e => {
    if (!e.when) return false;
    try {
      const match = e.when(context);
      if (typeof match !== 'boolean') throw new Error('when 必须返回布尔值');
      return match;
    } catch (error) {
      fail(current, `出口 ${e.id} 求值失败 [${candidates.map(edge => edge.id).join(', ')}]：${error.message}`);
    }
  });
  if (matches.length === 1) return matches[0];
  if (!matches.length) {
    const fallback = candidates.find(e => !e.when);
    if (fallback) return fallback;
  }
  fail(current, `出口${matches.length ? '冲突' : '未匹配'} [${(matches.length ? matches : candidates).map(e => e.id).join(', ')}]`);
}

export function visibleServices(services, owner) {
  const level = scopes.indexOf(owner.split('.')[0]);
  return Object.fromEntries(Object.entries(services).filter(([name]) => scopes.indexOf(name.split('.')[0]) <= level));
}
