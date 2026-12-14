import { isDeepStrictEqual } from 'node:util';
import { createHash } from 'node:crypto';
import { defineNode } from '../contracts/node.mjs';
import { defineCapability, defineStep, defineWorkflow, fail, incoming, port, ports, record } from '../contracts/index.mjs';

export function assemblyDigest(definition) {
  function canonical(value) {
    if (typeof value === 'function') return { $function: Function.prototype.toString.call(value) };
    if (Array.isArray(value)) return value.map(canonical);
    if (record(value)) return Object.fromEntries(Object.keys(value).sort().map(k => [k, canonical(value[k])]));
    return value;
  }
  return createHash('sha256').update(JSON.stringify(canonical(definition))).digest('hex');
}

// 一次装配共用一个注册表。函数源码仅用于跨进程摘要，不能区分本次装配内的闭包。
export function definitions() {
  const seen = new Map();
  const catalog = { workflows: new Map(), nodes: new Map(), steps: new Map(), capabilities: new Map(), contracts: new Map() };

  // 先检查整批定义，全部通过才登记，避免失败的编辑占用模块或契约身份。
  function register(kind, use, where, reserveOnly = false) {
    const modules = new Map(), contracts = new Map(), entries = [];
    function claim(spec, location) {
      const { id, version, validate } = port(spec);
      const key = id + '@' + version;
      const old = contracts.get(key) ?? catalog.contracts.get(key);
      if (old && old.validate !== validate) {
        fail(location, '契约 ' + key + ' 定义冲突，首次声明在 ' + old.where + '，请复用公共契约或公开端口');
      }
      if (!contracts.has(key)) contracts.set(key, { validate, where: old?.where ?? location, references: new Set(old?.references) });
      contracts.get(key).references.add(location);
    }
    function add(type, def, location) {
      if (!def && type !== 'nodes') return;
      if (type !== 'core' && def?.id) {
        if (type !== 'workflows') {
          const key = (type === 'nodes' ? '节点 ' : '模块 ') + def.id;
          const old = modules.get(key) ?? seen.get(key);
          if (old && !isDeepStrictEqual(old.use, def)) {
            fail(location, key + ' 定义冲突，首次声明在 ' + old.where + '，特异化请使用新 ID');
          }
          if (!old) modules.set(key, { use: def, where: location });
        }
        entries.push([type, def]);
        if (!reserveOnly) {
          for (const field of ['inputs', 'outputs']) {
            if (def[field] === undefined) continue;
            const label = location + '.' + field;
            ports(def[field], label);
            for (const [name, spec] of Object.entries(def[field])) claim(spec, label + '.' + name);
          }
          if (def.reply !== undefined) {
            ports({ reply: def.reply }, location);
            claim(def.reply, location + '.reply');
          }
        }
      }
      if (type === 'nodes' && !reserveOnly) defineNode(def);
      for (const field of ['shared', 'hooks', 'steps']) {
        if (!Array.isArray(def[field])) continue;
        for (const item of def[field]) {
          add(field === 'shared' ? 'capabilities' : 'steps', item?.use, location + '.' + field + '.' + item?.id);
        }
      }
      if (Array.isArray(def.nodes)) {
        for (const position of def.nodes) add('nodes', position?.use, location + '.' + position?.key);
      }
      if (Array.isArray(def.workflows)) {
        for (const flow of def.workflows) add('workflows', flow, flow?.id);
      }
    }
    if (!reserveOnly) claim(incoming, 'run.incoming');
    add(kind, use, where);
    for (const [key, entry] of modules) seen.set(key, entry);
    for (const [key, entry] of contracts) catalog.contracts.set(key, entry);
    for (const [type, def] of entries) catalog[type].set(def.id, def);
    return use;
  }

  const registrations = {
    registerWorkflow(flow) {
      defineWorkflow(flow);
      const old = catalog.workflows.get(flow.id);
      if (old && old !== flow) fail(flow.id, '流程重复注册');
      return register('workflows', flow, flow.id);
    },
    registerNode: use => register('nodes', use, 'registerNode.' + use?.id),
    registerStep: use => register('steps', defineStep(use), 'registerStep.' + use.id),
    registerCapability: use => register('capabilities', defineCapability(use), 'registerCapability.' + use.id),
  };
  return { check: core => register('core', core, 'core'), reserve: core => register('core', core, 'core', true),
    registrations, catalog };
}
