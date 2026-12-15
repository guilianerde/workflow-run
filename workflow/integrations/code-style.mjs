import { fields, names } from '../core/contracts/index.mjs';
import { readStandards, withStandards } from './standards.mjs';
import { codeStyleCheck } from '../capabilities/code-style-check/capability.mjs';

export function withCodeStyle(root, core, selected, variants, options) {
  fields(options, ['workflows', 'rules'], 'codeStyle');
  const { workflows, rules } = options;
  names(workflows, 'codeStyle.workflows');
  if (!workflows.length || !Array.isArray(rules) || !rules.length) throw new Error('请指定风格检查流程和规则');
  names(rules.map(rule => rule?.id), 'codeStyle.rules');
  const standards = readStandards(root);
  if (!standards.guides['coding-style']) throw new Error('请登记并确认 guides/coding-style.md');
  const commands = new Set(Object.values(standards.rules).filter(r => r.mandatory && r.kind === 'check').map(r => JSON.stringify(r.command)));
  for (const rule of rules) {
    const { id, scope, format, include } = rule;
    fields(rule, ['id', 'scope', 'format', 'include'], 'codeStyle.' + id);
    const check = standards.rules[id];
    if (check?.kind !== 'check') throw new Error(id + ' 需要已确认的程序检查规则');
    const command = JSON.stringify(check.command);
    if (commands.has(command)) throw new Error(id + ' 与强制规则或其他风格检查重复');
    commands.add(command);
    if (check.command.some(arg => /^(--fix|--write|--fix-dry-run|-w|--apply)(=|$)/i.test(arg))) throw new Error(id + ' 不允许自动修复或写入参数');
    if (!['files', 'project'].includes(scope) || (format !== undefined && !['exit', 'eslint'].includes(format))) {
      throw new Error(id + ' 检查范围或格式无效');
    }
    if (scope === 'project' && (include || workflows.includes('project-review'))) throw new Error('项目级检查不能限定文件或用于范围审查');
    if (scope === 'files' && check.command.at(-1) !== '--') throw new Error(id + ' 文件检查命令应以 -- 结束');
    if (include !== undefined) {
      names(include, id + '.include');
      if (!include.length) throw new Error(id + ' 适用范围不能为空');
    }
  }
  const enabled = workflows.filter(id => !selected || selected === id);
  for (const id of enabled) {
    if (!variants.has(id) || !core.workflows.some(flow => flow.id === id)) throw new Error('不支持风格检查的流程 ' + id);
  }
  const configured = { ...core, workflows: core.workflows.map(flow =>
    enabled.includes(flow.id) ? variants.get(flow.id)(flow) : flow) };
  if (enabled.length) configured.shared = [...(core.shared ?? []), { id: 'codeStyleCheck', use: codeStyleCheck(standards, rules) }];
  return withStandards(root, configured, selected, standards);
}
