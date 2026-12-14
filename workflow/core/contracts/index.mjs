import { getCallSites } from 'node:util';
import { fileURLToPath } from 'node:url';

// 唯一的字段表。构造函数和装配器对普通 ESM 对象执行相同校验。
export const owns = (obj, key) => Object.hasOwn(obj, key);
export const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
export const fail = (where, message) => { throw new Error(`${where}: ${message}`); };
export const text = value => typeof value === 'string' && value.trim().length > 0;
export const versioned = value => Number.isSafeInteger(value) && value > 0;
// 声明只包含数据与回调。冻结所有嵌套声明，回调的闭包由实现方管理。
export function freezeDefinition(value) {
  if (value && typeof value === 'object') {
    for (const child of Object.values(value)) freezeDefinition(child);
    Object.freeze(value);
  }
  return value;
}
export function checkId(id, where) {
  if (!text(id) || !/^[\p{L}\p{N}_-]+$/u.test(id) || id === 'prototype' || owns(Object.prototype, id)) fail(where, '非法标识 ' + id);
}
export function fields(value, allowed, where) {
  if (!record(value)) fail(where, '需要声明对象');
  if (owns(value, 'config') && allowed.includes('config')) {
    JSON.stringify(value.config, (_, item) => {
      if (['undefined', 'function', 'symbol', 'bigint'].includes(typeof item) ||
          (typeof item === 'number' && !Number.isFinite(item))) fail(where, 'config 需要 JSON 数据');
      return item;
    });
  }
  for (const name of Object.keys(value)) if (!allowed.includes(name)) fail(where, '不支持字段 ' + name);
}
export function names(value, where) {
  if (!Array.isArray(value) || !value.every(text) || new Set(value).size !== value.length) fail(where, '需要不重复的名称数组');
}
export function contract(id, validate, version = 1) {
  const value = { id, version, validate };
  ports({ value }, 'contract');
  return Object.freeze(value);
}
export const incoming = contract('incoming-transition', value => value === null || (record(value) && text(value.edge)));
export function port(spec) { return spec.contract ?? spec; }
export function ports(specs, where) {
  if (!record(specs)) fail(where, '需要命名端口');
  for (const [key, spec] of Object.entries(specs)) {
    checkId(key, where);
    const type = spec && port(spec);
    if (!text(type?.id) || !versioned(type.version) || typeof type.validate !== 'function') fail(where, '无效契约 ' + key);
    fields(type, ['id', 'version', 'validate'], where + '.' + key);
    if (type !== spec) {
      fields(spec, ['contract', 'optional'], where + '.' + key);
      if (typeof spec.optional !== 'boolean') fail(where, 'optional 需要布尔值');
    }
  }
}
export const deferredPort = Symbol('external port');
export function bindPorts(specs, from = {}, source, where) {
  if (!record(from)) fail(where, 'from/bind/expose 需要对象');
  for (const name of Object.keys(from)) if (!owns(specs, name)) fail(where, `未知端口 ${name}`);
  for (const [name, spec] of Object.entries(specs)) {
    if (!owns(from, name) && spec.optional) continue;
    if (typeof from[name] !== 'string') fail(where, `缺少输入输出绑定 ${name}`);
    const upstream = source(from[name]);
    if (upstream === deferredPort) continue;
    if (!upstream) fail(where, `未知来源 ${from[name]}`);
    if (port(upstream).id !== port(spec).id || port(upstream).version !== port(spec).version) {
      fail(where, `契约不匹配 ${from[name]} → ${name}`);
    }
  }
}
export function validateValues(specs, values, where) {
  if (!record(values)) fail(where, '需要命名输入或输出');
  for (const name of Object.keys(values)) if (!owns(specs, name)) fail(where, '未知端口 ' + name);
  for (const [name, spec] of Object.entries(specs)) {
    if (!owns(values, name) && spec.optional) continue;
    if (!owns(values, name) || port(spec).validate(values[name]) !== true) fail(where, `端口 ${name} 缺失或不符合 ${port(spec).id}`);
  }
}
const refs = ['uses', 'guides', 'rules'];
const executable = ['config', 'writes', 'id', 'version', 'inputs', 'outputs', 'run', 'resume', 'recover', 'reply', 'idempotent', 'prompt'];
export function validateModule(use, where = 'module', step = false) {
  fields(use, step ? [...executable, ...refs] : executable, where);
  if (!text(use.id) || typeof use.run !== 'function') fail(where, '需要含 id 和 run 的模块');
  for (const part of use.id.split('.')) checkId(part, where);
  ports(use.inputs, where); ports(use.outputs, where);
  if (!versioned(use.version)) fail(where, '可执行模块需要正整数 version');
  for (const key of ['resume', 'recover']) if (owns(use, key) && typeof use[key] !== 'function') fail(where, key + ' 需要函数');
  if (owns(use, 'idempotent') && typeof use.idempotent !== 'boolean') fail(where, 'idempotent 需要布尔值');
  if (owns(use, 'writes') && typeof use.writes !== 'boolean') fail(where, 'writes 需要布尔值');
  if (owns(use, 'prompt') && !text(use.prompt)) fail(where, 'prompt 需要非空文本');
  if (owns(use, 'reply')) {
    ports({ reply: use.reply }, where);
    if (!use.resume) fail(where, 'reply 需要 resume');
  }
  for (const key of refs) if (owns(use, key)) names(use[key], where + '.' + key);
  return freezeDefinition(use);
}
// 记录声明时的物理入口，运行中的挂载方不能通过声明字段伪造来源。
export const stepFiles = new WeakMap();
export function defineStep(use) {
  validateModule(use, use?.id ?? 'step', true);
  if (!stepFiles.has(use)) {
    const site = getCallSites(10, { sourceMap: false }).find(({ scriptName }) =>
      scriptName.startsWith('file:') && /\/(step|node|workflow|assembly)\.mjs(?:\?|$)/.test(scriptName));
    stepFiles.set(use, site ? fileURLToPath(site.scriptName) : null);
  }
  return use;
}
export const defineCapability = use => validateModule(use, use?.id ?? 'capability');
const resources = ['shared', 'guides', 'rules'];
export function level(value, allowed, where) {
  fields(value, [...resources, 'config', 'version', ...allowed], where);
  if (owns(value, 'version') && !versioned(value.version)) fail(where, 'version 需要正整数');
  for (const key of [...resources, 'hooks', 'workflows', 'nodes', 'steps', 'transitions']) {
    if (owns(value, key) && !Array.isArray(value[key])) fail(where, key + ' 需要数组');
  }
  return value;
}
export function defineCore(value) {
  level(value, ['protocol', 'workflows', 'hooks'], 'core');
  if (owns(value, 'protocol') && value.protocol !== 3) fail('core', '仅支持 V3 装配');
  if (!Array.isArray(value.workflows)) fail('core', '缺少 workflows');
  for (const field of ['workflows', 'shared', 'hooks', 'guides', 'rules']) freezeDefinition(value[field]);
  return value;
}
export function defineWorkflow(value) {
  const where = value?.id ?? 'workflow';
  level(value, ['id', 'entry', 'inputs', 'hooks', 'nodes', 'transitions'], where);
  checkId(value.id, where); checkId(value.entry, where); ports(value.inputs, where);
  if (!value.nodes?.length || !value.transitions?.length) fail(where, '流程需要 nodes 和 transitions');
  return freezeDefinition(value);
}
export function defineHook(value) {
  const where = value?.id ?? 'hook';
  fields(value, ['id', 'on', 'use', 'from', 'after', 'order', 'when', 'onError', ...refs], where);
  checkId(value.id, where);
  if (!['run.start', 'node.enter'].includes(value.on)) fail(where, '未知事件 ' + value.on);
  validateModule(value.use, where, true);
  return freezeDefinition(value);
}
export function defineGuide(value) {
  fields(value, ['id', 'version', 'file', 'source'], 'guide');
  checkId(value.id, 'guide');
  if (!versioned(value.version) || !text(value.file) || !/^[\p{L}\p{N}_.-]+\.md$/u.test(value.file) ||
      ![undefined, 'builtin', 'project'].includes(value.source)) fail(value.id, '无效指引文件或版本');
  return freezeDefinition(value);
}
export function defineRule(value) {
  fields(value, ['config', 'id', 'version', 'kind', 'mandatory', 'when', 'check', 'instruction'], 'rule');
  checkId(value.id, 'rule');
  if (!versioned(value.version) || (owns(value, 'mandatory') && typeof value.mandatory !== 'boolean') ||
      (owns(value, 'when') && typeof value.when !== 'function')) fail(value.id, '无效规则版本或条件');
  if (value.kind === 'check' ? typeof value.check !== 'function' || owns(value, 'instruction')
    : value.kind !== 'agent' || !text(value.instruction) || owns(value, 'check')) fail(value.id, '规则需要 check 函数或 agent 指引');
  return freezeDefinition(value);
}
export function defineStandalone(value) {
  fields(value, ['intent', 'guide'], 'standalone.mjs');
  if (!text(value.intent) || !text(value.guide)) fail('standalone.mjs', '需要 intent 和 guide');
  return freezeDefinition(value);
}

export function references(step, key, where) {
  if (owns(step, key) && owns(step.use, key)) fail(where, key + ' 重复声明');
  const refs = owns(step, key) ? step[key] : step.use[key] ?? [];
  names(refs, where + '.' + key);
  return refs;
}
