import path from 'node:path';
import { executeStandard } from '../../integrations/standards.mjs';
import { matchGlob } from '../../lib/path-match.mjs';

function eslintFindings(root, output, files) {
  const rows = JSON.parse(output);
  if (!Array.isArray(rows)) throw new Error();
  const seen = new Set(), findings = [];
  let errors = 0, total = 0;
  for (const row of rows) {
    const file = path.relative(root, path.resolve(root, row.filePath)).split(path.sep).join('/');
    if (!file || file === '..' || file.startsWith('../') || path.isAbsolute(file) || (files && !files.includes(file)) ||
        !Array.isArray(row.messages)) throw new Error();
    seen.add(file);
    for (const item of row.messages) {
      if (![1, 2].includes(item.severity) || typeof item.message !== 'string') throw new Error();
      total++;
      if (item.severity === 2) errors++;
      if (findings.length < 100) findings.push({ file, severity: item.severity === 2 ? 'error' : 'warning',
        message: item.message.slice(0, 400), line: Number.isSafeInteger(item.line) ? item.line : null,
        rule: typeof item.ruleId === 'string' ? item.ruleId : null });
    }
  }
  if (files?.some(file => !seen.has(file))) throw new Error();
  return { findings, errors, total };
}

export async function checkRule({ root, signal }, rule, command, scope, paths) {
  const files = rule.scope === 'files' ? paths.filter(f => !rule.include || rule.include.some(g => matchGlob(f, g))) : null;
  const info = { rule: rule.id, scope: files ? scope : 'project', ...(files && { files }) };
  if (files && !files.length) return { ...info, status: 'not_applicable' };
  let exitCode = 0, stdout, stderr = '';
  try {
    const args = files ? [...command, ...files.map(file => './' + file)] : command;
    ({ stdout } = await executeStandard(root, args, signal));
  } catch (error) {
    if (signal?.aborted) throw error;
    if (error.killed || !Number.isInteger(error.code)) {
      return { ...info, status: 'error', reason: error.killed ? '检查超时' : error.cause?.code ?? error.code ?? '检查启动失败' };
    }
    exitCode = error.code;
    stdout = error.stdout;
    stderr = error.stderr ?? '';
  }
  if (exitCode !== 0 && (exitCode !== 1 || /MODULE_NOT_FOUND|Cannot find module|Missing script:|command not found|not recognized as an internal/i.test(stderr))) {
    return { ...info, exitCode, status: 'error', reason: '检查程序异常' };
  }
  if (rule.format === 'eslint') {
    try {
      const details = eslintFindings(root, stdout, files);
      if (exitCode && !details.total) throw new Error();
      return { ...info, exitCode, ...details, status: exitCode || details.errors ? 'failed' : 'passed' };
    } catch {
      return { ...info, exitCode, status: 'error', reason: 'ESLint JSON 无效或检查范围不匹配' };
    }
  }
  return { ...info, exitCode, status: exitCode === 0 ? 'passed' : 'failed' };
}
