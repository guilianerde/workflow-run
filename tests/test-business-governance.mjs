import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { flowFixture, BRANCH } from './helpers/run-flow.mjs';
import { withLocalDocNexus } from './helpers/docnexus-pkg.mjs';
import { loadRunner } from '../workflow/core/index.mjs';
import { templateParts } from '../workflow/lib/template-parts.mjs';

const repo = fileURLToPath(new URL('../', import.meta.url));
const clear = { blockers: [], notes: [] };
const check = [process.execPath, '--check', 'app.js'];
const inputs = { source: { text: '把值改为 2' }, check };
const coverage = [{ criterion: '返回 2', result: 'passed', evidence: '读取 app.js 的 value 为 2' }];
async function fixture(t, skills = 'workflow') {
  const f = flowFixture(t);
  execFileSync(process.execPath, [path.join(repo, 'bin/workflow-run.mjs'), '--envs', 'codex', '--skills', skills,
    '--copy', '--yes', '--skip-db'], { cwd: f.root, env: { ...withLocalDocNexus(), WORKFLOW_RUN_ADMIN: '1' }, stdio: 'pipe' });
  const runner = await loadRunner(f.root);
  let state;
  return { ...f, runner, get state() { return state; }, get current() { return state.visits.at(-1); },
    write(name, body) { fs.writeFileSync(path.join(f.root, name), body); },
    async start(id, data) { state = await runner.start({ workflowId: id, inputs: data }); },
    async reply(...answers) {
      for (const reply of answers) {
        assert.ok(state.pending, state.reason ?? state.status);
        state = await runner.reply({ id: state.id, requestId: state.pending.id, reply });
      }
    },
  };
}
async function toImplementation(f) {
  await f.start('feature', inputs);
  await f.reply({ points: ['值'], criteria: ['返回 2'], questions: [] }, clear,
    { remaining: 1, checked: ['A'], sources: ['source A'] }, { remaining: 0, checked: ['B'], sources: ['source B'] });
  assert.deepEqual(f.state.pending.data.progress, { remaining: 0, checked: ['A', 'B'], sources: ['source A', 'source B'] });
  await f.reply({ text: '需求' }, { confirmed: true }, { text: '计划' }, { confirmed: true }, { basis: '内部修改', changes: [] });
  assert.equal(f.current.key, 'F5');
}

test('已有工作区改动不能充当本次变更，无改动必须另行确认，回归不能取代逐项证据', async t => {
  const f = await fixture(t);
  f.write('app.js', 'export const value = 2;');
  await toImplementation(f);
  await f.reply('值已经为 2');
  assert.equal(f.current.steps.snapshot.children[0].name, 'core.codeSnapshot');
  assert.equal(f.current.key, 'F5');
  assert.equal(f.state.status, 'waiting_user');
  await f.reply({ confirmed: true, reason: '开工前已实现，核验即可' });
  assert.equal(f.current.key, 'F6');
  await f.reply([]);
  assert.equal(f.current.key, 'F6');
  await f.reply(coverage);
  assert.equal(f.current.key, 'F7');
  await f.reply(clear, { choice: 'deliver' });
  assert.equal(f.state.status, 'completed', f.state.reason);
  const file = fs.readFileSync(path.join(f.root, f.state.outputs.delivery.path), 'utf8');
  assert.match(file, /开工前已实现/);
  assert.match(file, /读取 app.js 的 value 为 2/);
});

test('F5 等待和 F8 确认期间已批准的计划变化都必须重新确认', async t => {
  const f = await fixture(t);
  for (const at of ['F5','F8']) {
    await toImplementation(f);
    const plan = f.state.pending.data.plan;
    f.write('app.js', 'export const value = 2; // ' + at);
    if (at === 'F8') await f.reply('完成', coverage, clear);
    assert.equal(f.current.key, at);
    f.write(plan.path, '未确认的变动');
    await f.reply(at === 'F5' ? '已改' : { choice: 'deliver' });
    assert.equal(f.current.key, 'F4', f.state.reason);
    assert.equal(f.state.outputs, undefined);
  }
});

test('B1 启动成功但测试脚本缺失时不能记为缺陷复现', async t => {
  const f = await fixture(t);
  await f.start('bug', { ...inputs, check: [process.execPath, 'missing-regression.cjs'] });
  await f.reply({ id: 'original', actual: '1', expected: '2', steps: ['读值'] });
  assert.equal(f.current.key, 'B1');
  assert.equal(f.state.status, 'blocked');
  assert.match(f.state.reason, /环境|用例/);
});

test('R4 的阻塞项必须逐项复核，R7 必须保留已确认发现和未覆盖路径', async t => {
  const f = await fixture(t, 'project-review');
  f.write('app.js', 'export const value = 2;');
  f.write('other.js', 'export const other = 2;');
  await f.start('project-review', { task: '审查本次改动' });
  const preview = await f.runner.call({id:f.state.id, requestId:f.state.pending.id, name:'core.codeSnapshot',
    inputs:{base:'main', exclude:['.docnexus/**','.gitignore','.ignore']}});
  f.write('app.js', 'export const value = 3;');
  await f.reply({ base:'main', depth:'标准', exclude:['.docnexus/**','.gitignore','.ignore'] });
  const recorded = f.state.visits[0].steps.scope.children[0];
  assert.equal(recorded.name, 'core.codeSnapshot');
  assert.deepEqual(recorded.outputs.snapshot, f.state.pending.data.basis.snapshot);
  assert.notEqual(recorded.outputs.snapshot.digest, preview.outputs.snapshot.digest);
  const uncovered = f.state.pending.data.basis.scope.review.map(r => r.path).filter(p => p !== 'app.js');
  assert.ok(uncovered.includes('other.js'));
  await f.reply('依据', { reviewed:['app.js'], uncovered, summary:'值变更' }, { blockers:['值违反约定'], notes:[] }, '调用方依赖原值');
  const [candidate] = f.state.pending.data.review.candidates;
  await f.reply([]);
  assert.equal(f.current.key, 'R6');
  await f.reply([{ id:candidate.id, severity:'HIGH', verification:'confirmed', file:'app.js', line:1, summary:'值违反约定', scope:'in_scope' }]);
  const required = f.state.pending.data.requiredEvidence;
  assert.match(required, /app.js:1/);
  assert.match(required, /other.js/);
  const body = templateParts(fs.readFileSync(path.join(repo,'project-review/references/report.md.tpl'),'utf8')).content
    .replace(/\{\{([^}]+)\}\}/g, (_, key) => key.includes('dev分支') ? BRANCH : key.includes('基线分支') ? 'main' : '无');
  await f.reply({ text: body });
  assert.equal(f.state.status,'blocked');
  assert.match(f.state.reason,/复核|证据/);
  assert.ok(!fs.existsSync(path.join(f.root,f.req.dir,'review.md')));
  const retry = await f.runner.retry({ id:f.state.id });
  const done = await f.runner.reply({ id:retry.id, requestId:retry.pending.id, reply:{ text: body + '\n' + required } });
  assert.equal(done.status,'completed',done.reason);
});

test('图运行 T2/L2 可取材，PRD 状态互斥，已用技术方案发生变化后重新取材', async t => {
  const f = await fixture(t, 'create-tech-md-doc,create-release-md-doc');
  const base = { branch:BRANCH, base:'main' };
  const query = () => JSON.parse(execFileSync(process.execPath, ['.agents/skills/workflow/scripts/document-sources.mjs',
    '--branch', BRANCH, '--id', f.state.id], { cwd:f.root, encoding:'utf8' }));
  for (const kind of ['tech','release']) {
    const dir = path.join(f.root,'workflow-run/docnexus/library/templates/create-' + kind + '-md-doc');
    fs.mkdirSync(dir,{recursive:true});
    fs.writeFileSync(path.join(dir,'template.md'),'# 文档\n## 背景 *\n');
  }
  const body = { text:'# 文档\n\n> **自动生成**\n> 对比分支：`' + BRANCH + '` ←→ `main`\n> diff 概览：本版\n> 模板来源：DocNexus\n\n## 背景\n\n变更字段。\n' };
  await f.start('tech',{...base,prd:'42'});
  await assert.rejects(f.reply({summary:'已读',skipped:'无权限'}), /document-prd/);
  await f.reply({summary:'已读',version:'8'});
  assert.equal(f.state.pending.data.prd.source,'42');
  assert.equal(query().dev,null);
  await f.reply('事实');
  assert.equal(f.current.steps.load.children[0].name, 'core.templateRead');
  assert.deepEqual(f.current.steps.load.children[0].outputs.template, f.state.pending.data.template);
  await f.reply(body);
  const tech = f.state.outputs.artifact.path;
  await f.start('release',base);
  assert.equal(query().tech.path,tech);
  assert.equal(f.state.pending.data.range.techSource.mode,'auto');
  await f.reply('取材');
  assert.equal(f.current.steps.load.children[0].name, 'core.templateRead');
  assert.equal(f.current.steps.load.children[0].inputs.skill, 'create-release-md-doc');
  f.write(tech, body.text + '变更');
  await f.reply(body);
  assert.equal(f.current.key,'L2', f.state.reason);
  assert.ok(!fs.existsSync(path.join(f.root,f.req.dir,'release-doc.md')));
  await f.start('release',{...base,tech:false});
  assert.equal(f.state.pending.data.range.techSource.mode,'skipped');
});

test('B4 删除原断言即使退出码为零也无法交付', async t => {
  const f = await fixture(t);
  const assertion = "require('node:assert').equal(1, 2)";
  f.write('case.cjs', assertion);
  await f.start('bug', { ...inputs, check: [process.execPath, 'case.cjs'] });
  await f.reply({ id: 'original', actual: '1', expected: '2', steps: ['读取值'] });
  assert.equal(f.current.key, 'B1');
  await f.reply({ kind:'target', reproductionId:'original', assertion, file:'case.cjs', evidence:'断言失败，1 不等于 2' });
  assert.equal(f.current.key, 'B2');
  await f.reply({ cause:'值不匹配', scope:'读取结果', evidence:'case.cjs' });
  f.write('case.cjs','');
  await f.reply('去掉断言');
  assert.equal(f.state.visits.find(v => v.key === 'B3').steps.snapshot.children[0].name, 'core.codeSnapshot');
  assert.equal(f.current.key, 'B4');
  assert.equal(f.state.status, 'blocked');
  assert.match(f.state.reason,/原失败断言/);
});

test('只有显式关联、已完成的开发图运行才能跨流程取材，已改写文件单独标记缺失', async t => {
  const f = await fixture(t, 'create-tech-md-doc');
  await toImplementation(f);
  f.write('app.js','export const value = 2;');
  await f.reply('已修改',coverage,clear,{choice:'deliver'});
  const dev = f.state;
  const open = () => f.start('tech',{branch:BRANCH,base:'main'});
  await open();
  assert.equal(f.state.pending.data.sources.dev,null);
  assert.match(f.state.pending.data.sources.hint,/确认/);
  const { createWorkflow } = await import('../workflow/core/index.mjs');
  createWorkflow({ root:f.root }).requirements.linkRun({ id:dev.id, branch:BRANCH, name:f.req.name });
  await open();
  const { sources } = f.state.pending.data;
  assert.equal(sources.dev.id,dev.id);
  assert.equal(sources.artifacts.delivery.path,dev.outputs.delivery.path);
  assert.deepEqual(Object.keys(sources.artifacts).sort(), ['delivery','plan','requirement']);
  f.write(sources.artifacts.plan.path,'改过的文件');
  await open();
  assert.deepEqual(f.state.pending.data.sources.missing,['plan']);
  assert.equal(f.state.pending.data.sources.artifacts.plan,undefined);
});

test('R6 排除需要依据，待确认问题不能在正式报告中标成已复核', async t => {
  const f = await fixture(t, 'project-review');
  f.write('app.js','export const value = 3;');
  await f.start('project-review',{task:'审查代码'});
  await f.reply({base:'main',depth:'标准',exclude:['.gitignore','.ignore','.docnexus/**']});
  const reviewed = f.state.pending.data.basis.scope.review.map(file=>file.path);
  await f.reply('依据',{summary:'修改',reviewed,uncovered:[]},{blockers:['待核实','误报'],notes:[]},'影响');
  const [first,second] = f.state.pending.data.review.candidates;
  const pending = { id:first.id, severity:'HIGH', verification:'pending', file:'app.js', line:1, summary:first.summary };
  await assert.rejects(f.reply([pending,{id:second.id,verification:'excluded'}]),/review-findings/);
  await f.reply([pending,{id:second.id,verification:'excluded',reason:'已有保护'}]);
  const evidence = f.state.pending.data.requiredEvidence;
  assert.match(evidence,/已有保护/);
  await f.reply({ text:'app.js:1 已复核\n'+evidence });
  assert.equal(f.state.status,'blocked');
  assert.match(f.state.reason,/复核状态/);
});

test('T4/L4 发布时重新读取模板，起草后模板变更不得复用原快照归档', async t => {
  const f = await fixture(t, 'create-tech-md-doc,create-release-md-doc');
  for (const [kind, prefix] of [['tech','T'], ['release','L']]) {
    const dir = path.join(f.root, 'workflow-run/docnexus/library/templates/create-' + kind + '-md-doc');
    fs.mkdirSync(dir, { recursive:true });
    const file = path.join(dir, 'template.md');
    const text = '# 文档\n## 背景 *\n';
    fs.writeFileSync(file, text);
    await f.start(kind, { branch:BRANCH, base:'main', ...(kind === 'release' && { tech:false }) });
    await f.reply('已核对变更');
    assert.equal(f.current.key, prefix + '3', f.state.reason);
    assert.equal(f.state.pending.data.template.text, text);
    assert.deepEqual(f.state.pending.capabilities, []);
    fs.appendFileSync(file, '\n');
    await f.reply({ text:'# 文档\n\n> **自动生成**\n> 对比分支：`' + BRANCH + '` ←→ `main`\n> diff 概览：本版\n> 模板来源：DocNexus\n\n## 背景\n\n变更字段。\n' });
    assert.equal(f.current.key, prefix + '2', f.state.reason);
    assert.ok(!fs.existsSync(path.join(f.root, f.req.dir, kind + '-doc.md')));
    await f.reply('按新版本取材');
    assert.equal(f.state.pending.data.template.text, text + '\n');
  }
});
