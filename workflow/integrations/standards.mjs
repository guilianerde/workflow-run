// 项目管理文件为纯数据。只有项目装配显式调用 withStandards 时才注册普通 V3 资源。
import fs from 'node:fs';
import path from 'node:path';
import { checkId, defineGuide, defineRule, fields, names, text, versioned } from '../core/contracts/index.mjs';
import { canonicalJson, hash } from '../lib/code-snapshot.mjs';
import { execCheck, T } from '../shared/modules.mjs';

export function standardPath(root, relative) {
  let file = root;
  for (const part of ['workflow-run', ...relative.split('/')]) {
    file = path.join(file, part);
    if (fs.lstatSync(file, { throwIfNoEntry: false })?.isSymbolicLink()) throw new Error('规范文件不能使用符号链接 ' + file);
  }
  return file;
}

function read(file) {
  if (!fs.statSync(file, { throwIfNoEntry: false })?.isFile()) throw new Error('缺少规范文件 ' + file);
  const value = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
  if (!text(value)) throw new Error(file + ' 为空');
  if (file.endsWith('.md')) return value;
  try { return JSON.parse(value); }
  catch { throw new Error(file + ' 需要合法 JSON'); }
}

function validateRule(id, rule) {
  const label = 'rules/' + id + '.json';
  fields(rule, ['kind', 'mandatory', 'targets', rule?.kind === 'check' ? 'command' : 'instruction'], label);
  if (typeof rule.mandatory !== 'boolean') throw new Error(label + ' 需要布尔值 mandatory');
  if (rule.mandatory) {
    names(rule.targets, label + '.targets');
    if (!rule.targets.length) throw new Error(label + ' 需要非空 targets');
    for (const target of rule.targets) {
      const parts = target.split('.');
      if (parts.length !== 3) throw new Error(label + ' 的 targets 需要 流程.节点位置.步骤');
      for (const part of parts) checkId(part, label + '.targets');
    }
  } else if ('targets' in rule) throw new Error(label + ' 按需规则由步骤引用，不能声明 targets');
  if (rule.kind === 'check') {
    if (!T.command.validate(rule.command) || rule.command.some(s => /[\0\r\n]/.test(s))) throw new Error(label + ' 需要 command 参数数组');
  } else if (rule.kind !== 'agent' || !text(rule.instruction)) throw new Error(label + ' 需要 check 或带 instruction 的 agent');
}

export function readStandards(root, { preview = false } = {}) {
  const manifest = read(standardPath(root, 'standards.json'));
  fields(manifest, ['guides', 'rules'], 'standards.json');
  const data = { guides: {}, rules: {} };
  for (const area of ['guides', 'rules']) {
    names(manifest[area], 'standards.json.' + area);
    for (const id of manifest[area]) {
      checkId(id, area);
      if (!/^[a-z][a-z0-9-]*$/.test(id)) throw new Error('规范标识需要小写字母开头，仅支持小写字母、数字和短横线 ' + id);
      const entry = read(standardPath(root, area + '/' + id + (area === 'guides' ? '.md' : '.json')));
      if (area === 'rules') validateRule(id, entry);
      data[area][id] = entry;
    }
  }
  if (!manifest.guides.length && !manifest.rules.length) throw new Error('规范清单为空');
  const file = standardPath(root, 'standards.lock.json');
  const lock = fs.existsSync(file) ? read(file) : undefined;
  if (lock !== undefined) {
    fields(lock, ['version', 'digest'], file);
    if (!versioned(lock.version) || !text(lock.digest) || !/^[0-9a-f]{64}$/.test(lock.digest)) throw new Error(file + ' 的版本或摘要无效');
  }
  // 保留清单顺序。每次确认的整套项目规范共用一个 V3 版本。
  const digest = version => hash(canonicalJson({ version, manifest, ...data }));
  const approved = !!lock && digest(lock.version) === lock.digest;
  if (!approved && !preview) throw new Error((lock ? '规范有未确认的变更' : '规范未确认') + '，请运行 standards preview 复核');
  const version = approved ? lock.version : (lock?.version ?? 0) + 1;
  if (!versioned(version)) throw new Error('规范版本超出范围');
  return { version, digest: approved ? lock.digest : digest(version), approved, ...data };
}

export const executeStandard = (root, command, signal) =>
  execCheck(command, { cwd: root, signal, timeout: 120000, maxBuffer: 8 * 1024 * 1024 });

export async function runCheck(root, { command }, { diagnostics = false } = {}) {
  try {
    await executeStandard(root, command);
    return { pass: true };
  } catch (e) {
    const detail = Number.isInteger(e.code) ? '退出码 ' + e.code : e.signal ?? e.code ?? '无法启动';
    const result = { pass: false, reason: JSON.stringify(command) + ' 检查失败（' + detail + '）' };
    // 手动检查便于定位到文件和行号，流程状态不持久化项目脚本的输出。
    if (diagnostics) result.output = ([e.stdout, e.stderr].filter(Boolean).join('\n').trim() || e.message).slice(-4096);
    return result;
  }
}

export function withStandards(root, core, workflowId, standards = readStandards(root)) {
  const { version, guides, rules } = standards;
  const steps = new Set(core.workflows.flatMap(flow => flow.nodes.flatMap(node =>
    node.use.steps.map(step => [flow.id, node.key, step.id].join('.')))));
  const projectRules = Object.entries(rules).map(([id, rule]) => {
    const { kind, mandatory, targets } = rule;
    for (const target of targets ?? []) if ((!workflowId || target.startsWith(workflowId + '.')) && !steps.has(target)) throw new Error(id + ' 指向不存在的步骤 ' + target);
    return defineRule({ id, kind, version, mandatory, config: rule,
      ...(mandatory && { when: ctx => targets.includes([ctx.workflowId, ctx.node, ctx.step].join('.')) }),
      ...(kind === 'check' ? { check: () => runCheck(root, rule) } : { instruction: rule.instruction }),
    });
  });
  return { ...core,
    guides: [...(core.guides ?? []), ...Object.keys(guides).map(id => defineGuide({ id, version, file: id + '.md' }))],
    rules: [...(core.rules ?? []), ...projectRules],
  };
}
