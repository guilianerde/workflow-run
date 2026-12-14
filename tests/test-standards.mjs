import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { loadRunner } from '../workflow/core/index.mjs';

const bin = fileURLToPath(new URL('../bin/workflow-run.mjs', import.meta.url));
const example = fileURLToPath(new URL('../examples/protocol-v3/workflow-run/assembly.mjs', import.meta.url));

function project(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'standards-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const file = name => path.join(root, name);
  const write = (name, value) => {
    fs.mkdirSync(path.dirname(file(name)), { recursive: true });
    fs.writeFileSync(file(name), typeof value === 'string' ? value : JSON.stringify(value));
  };
  function cli(...args) {
    const r = spawnSync(process.execPath, [bin, '--project-root', root, ...args], { encoding: 'utf8' });
    if (r.status !== 0) throw new Error(r.stderr || r.stdout);
    return JSON.parse(r.stdout);
  }
  const cmd = (...args) => cli('standards', ...args);
  const approve = () => cmd('approve', '--confirm', cmd('preview').digest);
  return { root, file, write, cli, cmd, approve };
}

test('规范推断只读，按来源记录工具和缩进，排除生成物、依赖及敏感内容', t => {
  const { file, write, cmd } = project(t);
  write('package.json', { scripts: { lint: 'echo PRIVATE', test: 'node --test' } });
  write('pnpm-lock.yaml', '');
  write('eslint.config.mjs', "throw new Error('不加载配置')");
  write('src/a.js', 'function a() {\n  return "PRIVATE";\n}');
  write('src/b.js', 'if (true) {\n  doSomething();\n}');
  write('tests/api.test.js', 'test("api", () => {});');
  for (const dir of ['node_modules', 'dist', '.agents']) write(dir + '/bad.js', '    ignored();');
  const inferred = cmd('infer');
  assert.equal(fs.existsSync(file('workflow-run')), false);
  assert.doesNotMatch(JSON.stringify(inferred), /PRIVATE|ignored/);
  assert.deepEqual(inferred.rules.lint.command, ['pnpm', 'lint']);
  assert.deepEqual(inferred.rules.test.command, ['pnpm', 'test']);
  assert.match(inferred.guides['coding-style'], /2 个空格/);
  assert.match(inferred.guides['coding-style'], /eslint.config.mjs/);
  assert.match(inferred.guides.testing, /pnpm test/);
  assert.match(inferred.guides.testing, /tests\/api.test.js/);
  assert.match(inferred.evidence.lint, /package.json/);
  write('Makefile', 'lint:\n\t@echo check\n');
  assert.deepEqual(cmd('infer').rules.lint.command, ['make', 'lint']);
});

test('混用多种命名或缩进时不建议统一风格，测试优先引用具体用例', t => {
  const { write, cmd } = project(t);
  write('src/order-list.js', '  load();');
  write('src/order-item.js', '  load();');
  write('tests/helpers/fake.js', '    stub();');
  write('tests/order.test.js', '    test();');
  const inferred = cmd('infer');
  assert.match(inferred.guides['coding-style'], /kebab-case/);
  assert.equal(inferred.evidence.tests[0], 'tests/order.test.js');
  write('src/order_details.js', '    load();');
  const mixed = cmd('infer');
  assert.equal(mixed.evidence.indentation.style, null);
  assert.doesNotMatch(mixed.guides['coding-style'], /空格|kebab-case|snake_case/);
});

test('规范草稿不发布，确认绑定内容和版本，重复写入安全，变动须重新审阅', t => {
  const { file, write, cmd, approve } = project(t);
  write('workflow-run/assembly.mjs', 'throw new Error("不导入装配")');
  const initial = cmd('init');
  assert.equal(initial.approved, false);
  assert.equal(initial.rules.lint, undefined);
  assert.equal(fs.existsSync(file('workflow-run/standards.lock.json')), false);
  assert.throws(() => cmd('check'), /未确认/);
  assert.throws(() => cmd('approve', '--yes'), /confirm/);
  const guide = 'workflow-run/guides/coding-style.md';
  write(guide, '# 使用四个空格');
  assert.throws(() => cmd('init'), /已存在/);
  assert.equal(fs.readFileSync(file(guide), 'utf8'), '# 使用四个空格');
  assert.throws(() => cmd('approve', '--confirm', initial.digest), /摘要/);
  assert.equal(approve().version, 1);
  assert.equal(approve().version, 1);
  assert.equal(cmd('check').version, 1);
  write(guide, '# 使用两个空格');
  assert.throws(() => cmd('check'), /变更/);
  assert.equal(approve().version, 2);
  assert.throws(() => cmd('approve', '--confirm', initial.digest), /摘要/);
  write('workflow-run/standards.lock.json', 'null');
  assert.throws(() => cmd('preview'), /standards.lock.json/);
  assert.match(fs.readFileSync(file('workflow-run/assembly.mjs'), 'utf8'), /不导入装配/);
});

test('通过管道审阅长指引时输出完整正文', t => {
  const { write, cmd } = project(t);
  const content = '待审阅正文\n'.repeat(20000);
  write('workflow-run/standards.json', { guides: ['coding-style'], rules: [] });
  write('workflow-run/guides/coding-style.md', content);
  assert.equal(cmd('preview').guides['coding-style'], content);
});

test('规范清单强制文件类型、标识、范围和检查契约，拒绝越界及静默覆盖', t => {
  const { file, write, cmd } = project(t);
  write('workflow-run/guides/testing.md', '团队版');
  assert.throws(() => cmd('init'), /已存在/);
  assert.equal(fs.existsSync(file('workflow-run/standards.json')), false);
  const manifest = value => write('workflow-run/standards.json', value);
  manifest({ guides: ['../other'], rules: [] });
  assert.throws(() => cmd('preview'), /标识/);
  manifest({ guides: ['testing', 'testing'], rules: [] });
  assert.throws(() => cmd('preview'), /重复/);
  manifest({ guides: ['testing'], rules: ['lint'] });
  assert.throws(() => cmd('preview'), /lint.json/);
  const lint = { kind: 'check', command: ['node', '--version'], mandatory: false };
  for (const [invalid, reason] of [
    [{ ...lint, opt: 1 }, /opt/], [{ ...lint, command: 'npm run lint' }, /command/],
    [{ ...lint, mandatory: true }, /targets/], [{ ...lint, targets: ['x.y.z'] }, /targets/],
    [{ ...lint, mandatory: true, targets: ['feature.*'] }, /targets/],
    [{ kind: 'agent', mandatory: false, instruction: ' ' }, /instruction/],
  ]) {
    write('workflow-run/rules/lint.json', invalid);
    assert.throws(() => cmd('preview'), reason);
  }
  write('workflow-run/rules/lint.json', lint);
  write('workflow-run/guides/testing.md', '\n ');
  assert.throws(() => cmd('preview'), /为空/);
  if (process.platform !== 'win32') {
    fs.unlinkSync(file('workflow-run/guides/testing.md'));
    fs.symlinkSync(file('workflow-run/assembly.mjs'), file('workflow-run/guides/testing.md'));
    assert.throws(() => cmd('preview'), /链接|越界/);
  }
});

test('程序检查只在显式运行或命中步骤时执行，失败返回非零，拒绝未确认的变化', t => {
  const { file, write, cmd, approve } = project(t);
  write('package.json', { scripts: { lint: 'node check.mjs' } });
  write('check.mjs', "import fs from 'node:fs'; fs.writeFileSync('executed', 'yes');");
  cmd('init');
  approve();
  cmd('check');
  assert.equal(fs.existsSync(file('executed')), false);
  assert.throws(() => cmd('run', 'coverage'), /程序检查/);
  assert.equal(cmd('run', 'lint').pass, true);
  assert.ok(fs.existsSync(file('executed')));
  write('check.mjs', "console.error('src/order.js 第 12 行缺少分号'); process.exit(2)");
  assert.throws(() => cmd('run', 'lint'), /退出码[\s\S]*缺少分号/);
  write('workflow-run/rules/lint.json', { kind: 'check', mandatory: false, command: ['node', '--version'] });
  assert.throws(() => cmd('run', 'lint'), /变更/);
});

test('显式接入项目规范，V3 限定强制步骤，隔离无关指引，保留已有装配与 Agent 举证', async t => {
  const { root, file, write, cmd, cli, approve } = project(t);
  cmd('init');
  const base = 'workflow-run/';
  fs.cpSync(path.dirname(example), file(base), { recursive: true });
  fs.renameSync(file(base + 'assembly.mjs'), file(base + 'inspection.mjs'));
  write(base + 'inspection.mjs', fs.readFileSync(example, 'utf8')
    .replace("guides: ['core.inspect']", "guides: ['core.inspect', 'core.coding-style']"));
  write(base + 'assembly.mjs', `import inspection from './inspection.mjs';
    export default (core, api, integrations) => {
      const project = inspection(core, api);
      return integrations.withStandards(project);
    };`);
  write(base + 'standards.json', { guides: ['coding-style', 'testing'], rules: ['gate', 'coverage'] });
  const gate = target => write(base + 'rules/gate.json', { kind: 'check', mandatory: true, targets: [target],
    command: ['node', '-e', "process.exit(require('fs').existsSync('ready') ? 0 : 2)"] });
  gate('inspection.I1.missing');
  assert.throws(() => cli('validate'), /未确认/);
  approve();
  assert.throws(() => cli('validate'), /inspection.I1.missing/);
  gate('inspection.I1.inspect');
  write(base + 'rules/coverage.json', { kind: 'agent', mandatory: true, targets: ['inspection.I1.inspect'], instruction: '列出测试证据' });
  approve();
  assert.equal(cli('validate').workflows.length, 8);
  const start = async () => (await loadRunner(root)).start({ workflowId: 'inspection', inputs: { file: 'app.mjs' } });
  const blocked = await start();
  assert.equal(blocked.status, 'blocked');
  assert.match(blocked.reason, /core.gate/);
  write('ready', '');
  const s = await start();
  assert.equal(s.pending.contract, 'rule-evidence');
  assert.deepEqual(s.pending.guides.map(g => g.name), ['core.inspect', 'core.coding-style']);
  assert.deepEqual(s.pending.rules.map(r => r.name), ['core.source', 'core.gate', 'core.coverage', 'workflow.coverage']);
  assert.equal(s.pending.guides[1].version, 2);
  const runner = await loadRunner(root);
  const reply = { 'workflow.coverage': { pass: true, evidence: 'tests/a.mjs' } };
  const answer = () => runner.reply({ id: s.id, requestId: s.pending.id, reply });
  await assert.rejects(answer, /依据/);
  reply['core.coverage'] = { pass: false, evidence: '缺少错误路径' };
  const failed = await answer();
  assert.equal(failed.status, 'blocked');
  assert.match(failed.reason, /缺少错误路径/);
  write(base + 'guides/testing.md', '# 新约定');
  assert.throws(() => cli('validate'), /变更/);
  approve();
  const updated = await loadRunner(root);
  assert.throws(() => updated.context(s.id), /原装配/);
});
