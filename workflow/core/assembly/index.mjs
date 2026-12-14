import { assemblyDigest, definitions } from '../registry/identity.mjs';
export { assemblyDigest };

import { defineCore, defineHook, defineWorkflow, fail, fields, owns, bindPorts, record, references, stepFiles } from '../contracts/index.mjs';
import { nodeOwners } from '../registry/ownership.mjs';
import { indexed, scopes, shared, sortedSteps } from '../contracts/node.mjs';
import { resolveResources, resources } from './resources.mjs';

function hooks(list, where) {
  if (!Array.isArray(list)) fail(where, 'hooks 需要数组');
  for (const hook of list) defineHook(hook);
  return list;
}

function plan(items, node, flow, startup, where, owners) {
  return sortedSteps(items, node, where, flow, startup, owners).map(step => {
    const scope = owners.get(step) ?? node;
    const services = Object.fromEntries(references(step, 'uses', where).map(name => [name, scope.services[name]]));
    const policy = resolveResources(step, scope.resources, where + '.' + step.id);
    return { ...step, services, policy };
  });
}

// 保留同一份模块的所有引用。执行状态另存于各自的访问轮次中。
export function copyDeclarations(value, copies = new Map()) {
  if (value === null || typeof value !== 'object') return value;
  if (!copies.has(value)) {
    const copy = Array.isArray(value) ? value.map(item => copyDeclarations(item, copies)) :
      Object.fromEntries(Object.entries(value).map(([key, item]) => [key, copyDeclarations(item, copies)]));
    if (stepFiles.has(value)) stepFiles.set(copy, stepFiles.get(value));
    copies.set(value, copy);
  }
  return copies.get(value);
}

export function compileAssembly(declarations, { root = process.cwd(), digest } = {}, capabilityDigests = new Map()) {
  const core = defineCore(copyDeclarations(declarations));
  definitions().check(core);
  const common = resources(core, 'core', root, []);
  const flows = indexed(core.workflows, 'id', 'core.workflows');
  const owners = nodeOwners(root, core.workflows);
  const projectServices = shared(core.shared, 'core', 'core.shared');
  const globalHooks = hooks(core.hooks ?? [], 'core.hooks');
  const result = new Map();
  for (const [id, flow] of flows) {
    defineWorkflow(flow);
    const owner = ['workflows', id];
    const local = resources(flow, 'workflow', root, owner, common);
    const nodes = indexed(flow.nodes, 'key', id + '.nodes');
    if (!nodes.has(flow.entry)) fail(id, `未知入口 ${flow.entry}`);
    const services = { ...projectServices, ...shared(flow.shared, 'workflow', id + '.shared') };
    const events = [...globalHooks, ...hooks(flow.hooks ?? [], id)];
    const coreScope = { level: 'core', services: projectServices, resources: common };
    const flowScope = { level: 'workflow', services, resources: local };
    const hookOwners = new Map(events.map(h => [h, globalHooks.includes(h) ? coreScope : flowScope]));
    const initial = events.filter(h => h.on === 'run.start');
    const start = plan(initial, flowScope, flow, null, id + '.run.start', hookOwners);
    const startup = new Map(initial.map(h => [h.id, h]));
    const locations = new Map();
    for (const [key, position] of nodes) {
      const where = `${id}.${key}`;
      fields(position, ['key', 'use', 'from'], where);
      const def = position.use;
      const available = resources(def, 'node', root, [...owner, 'nodes', def.id], local, owners.get(def.id));
      const location = { key, resources: available, definition: def, position, services: { ...services, ...shared(def.shared, 'node', where) } };
      location.plan = plan([...events.filter(h => h.on === 'node.enter'), ...def.steps], location, flow, startup, where, hookOwners);
      locations.set(key, location);
    }
    const edges = [...indexed(flow.transitions, 'id', id + '.transitions').values()];
    const fallback = new Set();
    for (const e of edges) {
      fields(e, ['id', 'from', 'to', 'on', 'when', 'bind'], id + '.' + e.id);
      if (!nodes.has(e.from) || !(e.to === '$end' || nodes.has(e.to))) fail(id, `转移端点错误 ${e.id}`);
      if ((owns(e, 'on') && !['accepted', 'rework'].includes(e.on)) || (e.when !== undefined && typeof e.when !== 'function')) fail(id, `转移条件错误 ${e.id}`);
      if (e.on === 'rework' && (!e.when || e.to === '$end')) fail(id, `返工需要目标节点和证据条件 ${e.id}`);
      if (e.on === 'rework' && !locations.get(e.from).definition.acceptRework) fail(id + '.' + e.from, '返工出口需要节点声明 acceptRework');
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
      if (!routes.get(key).has('$end')) fail(id, '节点无法到达结束出口 ' + key);
      if (!edges.some(e => e.from === key && (!e.on || e.on === 'accepted'))) fail(id, '节点缺少普通出口 ' + key);
      const incoming = edges.filter(e => e.to === key);
      if (flow.entry === key) incoming.push(null);
      for (const edge of incoming) {
        for (const value of [location.position.from, edge?.bind]) {
          if (value !== undefined && !record(value)) fail(id + '.' + key, 'from/bind 需要对象');
        }
        const from = { ...location.position.from, ...edge?.bind };
        bindPorts(location.definition.inputs, from, (ref) => {
          const [a, b, c, ...rest] = ref.split('.');
          if (a === 'run' && b === 'input' && c !== undefined && !rest.length) return flow.inputs[c];
          if (!edge || c !== undefined || !routes.get(a)?.has(edge.from)) return undefined;
          return locations.get(a)?.definition.outputs[b];
        }, `${id}.${key} 入边 ${edge?.id ?? 'entry'}`);
      }
    }
    const plans = [start, ...Array.from(locations.values(), l => l.plan)];
    const authorized = new Set(), guides = new Set(), sharedUses = {}, rules = new Set();
    for (const mount of plans.flat()) {
      for (const guide of mount.policy.guides) guides.add(guide);
      for (const rule of mount.policy.rules) rules.add(rule);
      for (const [name, impl] of Object.entries(mount.services)) {
        if (name.startsWith('core.')) sharedUses[name] = impl;
        if (capabilityDigests.has(impl.id)) authorized.add(impl.id);
      }
    }
    const definition = assemblyDigest({ protocol: 3, flow, globalHooks, sharedUses, rules: [...rules],
      version: core.version, config: core.config, digest: typeof digest === 'function' ? digest(id) : digest });
    result.set(id, { flow, locations, start, services, edges, get digest() {
      const capabilities = authorized.size ? [...authorized].sort().map(key => [key, capabilityDigests.get(key)()]) : undefined;
      return assemblyDigest({ definition, capabilities, guides: [...guides].map(g => [g.name, g.version, g.digest()]) });
    } });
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
