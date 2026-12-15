import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { loadRunner } from '../workflow/core/index.mjs';
import { readStandards } from '../workflow/integrations/standards.mjs';
import { snapshot } from '../workflow/shared/modules.mjs';
import { codeStyleCheck } from '../workflow/capabilities/code-style-check/capability.mjs';
import { flowFixture } from './helpers/run-flow.mjs';

function setup(t) {
  const f = flowFixture(t);
  const { root } = f;
  function write(file, data) {
    const dest = path.join(root, file);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, typeof data === 'string' ? data : JSON.stringify(data));
  }
  write('.docnexus/node_modules/.bin/' + (process.platform === 'win32' ? 'docnexus.cmd' : 'docnexus'), '');
  write('.docnexus/project.json', { format_version: 7, output_dir: 'workflow-run' });
  write('.agents/skills/project-review/skill.json', '{}');
  write('workflow-run/standards.json', { guides: ['coding-style'], rules: ['lint'] });
  write('workflow-run/guides/coding-style.md', '避免使用 BAD 标记');
  write('workflow-run/check.cjs', `
    const fs = require('node:fs');
    const mode = fs.existsSync('workflow-run/mode') && fs.readFileSync('workflow-run/mode','utf8');
    const files = process.argv.slice(3);
    fs.appendFileSync('workflow-run/log',JSON.stringify(files)+'\\n');
    if (mode === 'write') fs.appendFileSync('app.js','// changed');
    if (mode === 'drift') fs.appendFileSync('workflow-run/guides/coding-style.md','!');
    if (mode === 'error') process.exit(2);
    const rows = files.map(filePath => ({filePath, messages: fs.readFileSync(filePath,'utf8').includes('BAD') ?
      [{ severity:2, message:'bad name', line:1, ruleId:'test/name' }] : []}));
    console.log(JSON.stringify(rows));
    process.exitCode = rows.some(row => row.messages.length) ? 1 : 0;
  `);
  const rule = { kind: 'check', mandatory: false, command: [process.execPath, 'workflow-run/check.cjs', '--'] };
  const options = { workflows: ['feature', 'devQ', 'bug', 'project-review'],
    rules: [{ id: 'lint', scope: 'files', format: 'eslint', include: ['*.js'] }] };
  function assemble(cfg = options) {
    write('workflow-run/assembly.mjs', 'export default (core, api, {withCodeStyle}) => withCodeStyle(core, ' + JSON.stringify(cfg) + ');');
  }
  function approve(item = rule) {
    write('workflow-run/rules/lint.json', item);
    const { version, digest } = readStandards(root, { preview: true });
    write('workflow-run/standards.lock.json', { version, digest });
  }
  assemble();
  approve();
  const open = workflowId => loadRunner(root, { workflowId });
  const log = () => fs.readFileSync(path.join(root, 'workflow-run/log'), 'utf8').trim().split('\n').map(line => JSON.parse(line));
  return { ...f, write, open, approve, assemble, rule, options, log };
}

async function runFlow(f, id, inputs) {
  const runner = await f.open(id);
  let state = await runner.start({ workflowId: id, inputs });
  return {
    get state() { return state; },
    get current() { return state.visits.at(-1); },
    async reply(...values) {
      for (const reply of values) {
        assert.ok(state.pending, state.reason ?? state.status);
        state = await runner.reply({ id: state.id, requestId: state.pending.id, reply });
      }
    },
    async retry() { state = await runner.retry({ id: state.id }); },
  };
}

test('装配只对四条指定流程的自动步骤授权，拒绝未确认、重复、未登记、写入或扩大审查范围的规则', async t => {
  const f = setup(t);
  const grants = (await f.open()).definitions().flatMap(flow => flow.nodes.flatMap(node =>
    node.plan.filter(s => s.uses.includes('core.codeStyleCheck')).map(s => node.key + '.' + s.id)));
  assert.deepEqual(grants, ['F6.styleCheck', 'B4.styleCheck', 'Q3.styleCheck', 'R3.styleCheck']);
  assert.equal(fs.existsSync(path.join(f.root, 'workflow-run/log')), false);
  const [item] = f.options.rules;
  for (const rules of [[item, item], [{ ...item, id: 'unknown' }], [{ id: 'lint', scope: 'project' }], [{ ...item, command: ['node'] }]]) {
    f.assemble({ ...f.options, rules });
    await assert.rejects(f.open(), /规则|范围|审查|字段|重复/);
  }
  f.assemble();
  f.approve({ ...f.rule, mandatory: true, targets: ['feature.F6.regression'] });
  await assert.rejects(f.open(), /强制/);
  f.approve({ ...f.rule, command: ['eslint', '--fix', '--'] });
  await assert.rejects(f.open(), /修复|写入/);
  f.write('workflow-run/guides/coding-style.md', '漂移');
  await assert.rejects(f.open(), /未确认/);
});

const task = { goal: '修改', scope: ['app.js'], criteria: ['通过'], check: [process.execPath, '--check', 'app.js'] };
const source = { text: '修改 app.js' };
async function quick(f) {
  const flow = await runFlow(f, 'devQ', { source });
  await flow.reply('上下文', task);
  assert.equal(flow.current.key, 'Q2');
  assert.ok(flow.state.pending.guides.some(g => g.name === 'core.coding-style'));
  assert.deepEqual(flow.state.pending.capabilities, []);
  return flow;
}
test('devQ 只检查本轮文件，违规先返工，修正后重新检查并交付', async t => {
  const f = setup(t);
  f.write('old.js', 'BAD');
  const flow = await quick(f);
  f.write('app.js', '// BAD');
  await flow.reply('完成');
  assert.equal(flow.current.key, 'Q2', flow.state.reason);
  const { report } = flow.state.pending.data.rework.evidence;
  assert.equal(report.status, 'failed');
  assert.equal(report.results[0].findings[0].file, 'app.js');
  assert.equal(report.standardsVersion, 1);
  assert.equal(flow.state.visits.at(-2).steps.runChecks, undefined);
  f.write('app.js', '// good');
  await flow.reply('修正');
  const checked = flow.current.steps.styleCheck.outputs.report;
  assert.equal(checked.status, 'passed');
  assert.notEqual(checked.changeDigest, report.changeDigest);
  assert.equal(checked.changeDigest, flow.state.pending.data.change.digest);
  assert.deepEqual(f.log(), [['./app.js'], ['./app.js']]);
  await flow.reply([{ criterion: '通过', result: 'passed', evidence: '观察' }], { blockers: [], notes: [] }, { choice: 'deliver' });
  assert.equal(flow.state.status, 'completed', flow.state.reason);
  assert.deepEqual(flow.state.outputs.delivery.verification.style, checked);
});

test('feature 只在实施步骤下发风格指引，检查在回归前，修正后保留业务验收', async t => {
  const f = setup(t);
  const flow = await runFlow(f, 'feature', { source, check: task.check });
  assert.ok(!flow.state.pending.guides.some(g => g.name === 'core.coding-style'));
  await flow.reply({ points: ['修改'], criteria: task.criteria, questions: [] }, { blockers: [], notes: [] },
    { remaining: 0, checked: ['接口'], sources: ['app.js'] }, { text: '需求' }, { confirmed: true },
    { text: '方案' }, { confirmed: true }, { basis: '内部修改', changes: [] });
  assert.equal(flow.current.key, 'F5', flow.state.reason);
  assert.ok(flow.state.pending.guides.some(g => g.name === 'core.coding-style'));
  f.write('app.js', '// BAD');
  await flow.reply('首次实施');
  assert.equal(flow.current.key, 'F5', flow.state.reason);
  assert.equal(flow.state.pending.data.rework.evidence.kind, 'style');
  f.write('app.js', '// GOOD');
  await flow.reply('修正');
  assert.equal(flow.current.key, 'F6', flow.state.reason);
  assert.equal(flow.current.steps.styleCheck.outputs.report.status, 'passed');
  assert.equal(flow.state.pending.contract, 'criteria-evidence');
  assert.equal(flow.state.pending.data.verification.exitCode, 0);
});

test('bug 按 Git 差异检查，保留原始失败断言复验', async t => {
  const f = setup(t);
  const assertion = "require('node:fs').readFileSync('app.js','utf8').includes('fixed')";
  f.write('case.cjs', 'process.exit(' + assertion + ' ? 0 : 1)');
  const flow = await runFlow(f, 'bug', { source, check: [process.execPath, 'case.cjs'] });
  const proof = { kind: 'target', reproductionId: 'original', file: 'case.cjs', assertion, evidence: '读取实际内容' };
  await flow.reply({ id: 'original', actual: 'broken', expected: 'fixed', steps: ['检查文件'] }, proof,
    { cause: '原因', scope: 'app.js', evidence: '观察' });
  assert.equal(flow.current.key, 'B3', flow.state.reason);
  assert.ok(flow.state.pending.guides.some(g => g.name === 'core.coding-style'));
  f.write('app.js', '// BAD fixed');
  await flow.reply('修复');
  assert.equal(flow.current.key, 'B3', flow.state.reason);
  assert.equal(flow.state.pending.data.rework.evidence.report.results[0].scope, 'diff');
  f.write('app.js', '// fixed');
  await flow.reply('修正');
  assert.equal(flow.current.key, 'B4', flow.state.reason);
  assert.equal(flow.state.pending.contract, 'bug-assertion');
  await flow.reply(proof);
  assert.equal(flow.current.key, 'B5', flow.state.reason);
});

test('project-review 严守 R1 审查范围，将风格问题传给精读与复核，不修改代码', async t => {
  const f = setup(t);
  f.write('app.js', '// BAD');
  f.write('excluded.js', '// BAD');
  const flow = await runFlow(f, 'project-review', { task: '审查' });
  await flow.reply({ base: 'main', depth: '标准', exclude: ['excluded.js', '.docnexus/**'] });
  assert.equal(flow.current.key, 'R2', flow.state.reason);
  assert.ok(flow.state.pending.guides.some(g => g.name === 'core.coding-style'));
  await flow.reply('依据');
  assert.equal(flow.current.key, 'R3', flow.state.reason);
  assert.deepEqual(f.log(), [['./app.js']]);
  assert.equal(flow.state.pending.data.style.status, 'failed');
  assert.deepEqual(flow.state.pending.capabilities, []);
  const reviewed = flow.state.pending.data.basis.scope.review.map(r => r.path);
  await flow.reply({ reviewed, uncovered: [], summary: '已读' });
  assert.equal(flow.current.key, 'R4', flow.state.reason);
  assert.equal(flow.state.pending.data.comparison.style.status, 'failed');
  assert.equal(fs.readFileSync(path.join(f.root, 'app.js'), 'utf8'), '// BAD');
});

test('环境错误阻塞并可原轮次重试，检查期间改码或改规范会使证据过期', async t => {
  for (const mode of ['error', 'write', 'drift']) {
    const f = setup(t);
    const flow = await quick(f);
    f.write('app.js', '// update');
    f.write('workflow-run/mode', mode);
    await flow.reply('实施');
    assert.equal(flow.state.status, 'blocked', flow.state.reason);
    assert.equal(flow.current.key, 'Q3');
    const report = flow.current.steps.styleCheck.children[0].outputs.report;
    assert.equal(report.status, mode === 'error' ? 'error' : 'stale');
    if (mode === 'error') {
      f.write('workflow-run/mode', 'ok');
      await flow.retry();
      assert.equal(flow.current.steps.styleCheck.outputs.report.status, 'passed');
      assert.equal(f.log().length, 2);
    }
  }
});

test('没有适用文件时不启动命令，项目检查不追加路径，未接入流程保持不变', async t => {
  const f = setup(t);
  f.assemble({ workflows: ['devQ'], rules: [{ id: 'lint', scope: 'files', include: ['*.ts'] }] });
  const defs = (await f.open()).definitions();
  assert.deepEqual(defs.filter(flow => flow.nodes.some(n => n.plan.some(s => s.id === 'styleCheck'))).map(flow => flow.id), ['devQ']);
  const flow = await quick(f);
  f.write('app.js', '// update');
  await flow.reply('实施');
  assert.equal(flow.current.steps.styleCheck.outputs.report.status, 'not_applicable');
  assert.equal(fs.existsSync(path.join(f.root, 'workflow-run/log')), false);
  f.assemble({ workflows: ['devQ'], rules: [{ id: 'lint', scope: 'project' }] });
  const project = await quick(f);
  f.write('app.js', '// second update');
  await project.reply('再次实施');
  assert.equal(project.current.steps.styleCheck.outputs.report.results[0].scope, 'project');
  assert.deepEqual(f.log(), [[]]);
});

test('文件范围拒绝路径逃逸、软链接及非普通文件，失效快照不运行检查', async t => {
  const f = setup(t);
  const ctx = { root: f.root };
  const { branch, base, digest } = snapshot(ctx);
  const tool = codeStyleCheck(readStandards(f.root), f.options.rules);
  assert.deepEqual(Object.keys(tool.inputs), ['target']);
  assert.equal(tool.inputs.target.validate({ branch, base, digest, scope: 'change', paths: [], command: ['unapproved'] }), false);
  const call = file => tool.run(ctx, { target: { branch, base, digest, scope: 'change', paths: [file] } });
  for (const file of ['../app.js', '/app.js', '.git/config', 'a\\b', 'workflow-run']) {
    await assert.rejects(call(file), /路径|普通文件/);
  }
  if (process.platform !== 'win32') {
    fs.symlinkSync('../app.js', path.join(f.root, 'workflow-run/link.js'));
    await assert.rejects(call('workflow-run/link.js'), /普通文件/);
  }
  f.write('app.js', '// changed');
  assert.equal((await call('app.js')).outputs.report.status, 'stale');
  assert.equal(fs.existsSync(path.join(f.root, 'workflow-run/log')), false);
});

test('工具缺失与错误 JSON 均为检查环境异常，不能驱动业务返工', async t => {
  const f = setup(t);
  for (const command of [['missing-style-fixture-abc123', '--'], [process.execPath, '-e', 'console.log("invalid")', '--']]) {
    f.approve({ ...f.rule, command });
    const flow = await quick(f);
    f.write('app.js', '// ' + command[0]);
    await flow.reply('实施');
    assert.equal(flow.current.key, 'Q3');
    assert.equal(flow.state.status, 'blocked');
    assert.match(flow.state.reason, /环境异常/);
    assert.equal(flow.current.steps.styleCheck.children[0].outputs.report.status, 'error');
  }
});

test('重新确认不同规则后旧运行拒绝恢复；未批准的规则不执行', async t => {
  const f = setup(t);
  const flow = await quick(f);
  f.write('workflow-run/rules/lint.json', { ...f.rule, command: ['node', '--version', '--'] });
  await assert.rejects(f.open('devQ'), /未确认/);
  f.approve({ ...f.rule, command: ['node', '--version', '--'] });
  const runner = await f.open('devQ');
  await assert.rejects(runner.continue({ id: flow.state.id }), /原运行的装配版本不可用/);
  assert.equal(fs.existsSync(path.join(f.root, 'workflow-run/log')), false);
});

test('随包示例在独立项目实际执行，保留包含空格的路径及违规行号', async t => {
  const f = flowFixture(t);
  fs.cpSync(new URL('../examples/code-style/workflow-run/', import.meta.url), path.join(f.root, 'workflow-run'), { recursive: true });
  const flow = await runFlow({ open: workflowId => loadRunner(f.root, { workflowId }) }, 'devQ', { source });
  await flow.reply('上下文', { ...task, scope: ['sample test.js'] });
  fs.writeFileSync(path.join(f.root, 'sample test.js'), '// test\nlet x = 1;  \n');
  await flow.reply('新增文件');
  const result = flow.state.pending.data.rework.evidence.report.results[0];
  assert.equal(result.rule, 'trailing-space');
  assert.equal(result.findings[0].file, 'sample test.js');
  assert.equal(result.findings[0].line, 2);
});
