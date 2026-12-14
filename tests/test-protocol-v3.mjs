import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import assemble from '../examples/protocol-v3/workflow-run/assembly.mjs';
import * as api from '../workflow/core/api.mjs';
import { compileAssembly, copyDeclarations } from '../workflow/core/assembly/index.mjs';
import { createRunner } from '../workflow/core/runtime/runner.mjs';
import { validateLayout } from '../workflow/core/validation/layout.mjs';
import { execFileSync } from 'node:child_process';
import { flowFixture, BRANCH } from './helpers/run-flow.mjs';
import { withLocalDocNexus } from './helpers/docnexus-pkg.mjs';

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'protocol-v3-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.cpSync(fileURLToPath(new URL('../examples/protocol-v3/', import.meta.url)), root, { recursive: true });
  const core = copyDeclarations(assemble({ workflows: [] }, api));
  return { root, core, open: () => createRunner({ root, core }) };
}

test('V3 对每层拒绝未知字段、漏版本、错误资源和跨流程引用', t => {
  const { root, core } = fixture(t);
  const compile = value => compileAssembly(value, { root });
  for (const select of [c => c, c => c.workflows[0], c => c.workflows[0].nodes[0].use,
    c => c.workflows[0].nodes[0].use.steps[0], c => c.workflows[0].nodes[0].use.steps[0].use]) {
    const copy = copyDeclarations(core);
    select(copy).typo = true;
    assert.throws(() => compile(copy), /不支持字段 typo/);
  }
  const module = core.workflows[0].nodes[0].use.steps[0].use;
  delete module.version;
  assert.throws(() => compile(core), /version/);
  module.version = 1;
  module.rules = ['core.unregistered'];
  assert.throws(() => compile(core), /未注册/);
  module.rules = [];
  core.guides[0].file = '../other.md';
  assert.throws(() => compile(core), /无效指引/);
  core.guides[0].file = 'missing.md';
  assert.throws(() => compile(core), /不存在/);
  const base = path.join(root, 'workflow-run/workflows');
  fs.mkdirSync(path.join(base, 'one'), { recursive: true });
  assert.throws(() => validateLayout(path.dirname(base)), /workflow.mjs/);
  fs.writeFileSync(path.join(base, 'one/workflow.mjs'), "import '../two/private.mjs';");
  assert.throws(() => validateLayout(path.dirname(base)), /跨流程/);
});

test('V3 继承强制规则，Agent 依据随步骤保存，恢复时只发当前指引', async t => {
  const { open, core } = fixture(t);
  const start = file => open().start({ workflowId: 'inspection', inputs: { file } });
  core.workflows[0].nodes[0].use.steps[0].onError = 'continue';
  const denied = await start('wrong.txt');
  assert.equal(denied.status, 'blocked');
  assert.match(denied.reason, /core.source/);
  const s = await start('app.mjs');
  assert.equal(s.pending.contract, 'rule-evidence');
  assert.deepEqual(s.pending.rules.map(r => r.name), ['core.source', 'workflow.coverage']);
  assert.match(s.pending.guides[0].text, /遗漏/);
  const send = (state, reply) => open().reply({ id: state.id, requestId: state.pending.id, reply });
  await assert.rejects(send(s, {}), /依据/);
  const bad = await send(s, { 'workflow.coverage': { pass: false, evidence: '缺少测试' } });
  assert.equal(bad.status, 'blocked');
  const next = await open().retry({ id: s.id });
  const work = await send(next, { 'workflow.coverage': { pass: true, evidence: 'tests/app.mjs' } });
  assert.equal(work.pending.contract, 'inspection-text');
  assert.deepEqual(open().context(s.id).pending, work.pending);
  assert.equal(work.pending.rules[1].evidence, 'tests/app.mjs');
  assert.equal((await send(work, '检查完成')).status, 'completed');
});


test('安装后的技术方案、上线方案按步骤加载，缺模板恢复，提交变化重新提取，正式归档可重放', t => {
  const f = flowFixture(t);
  const bin = fileURLToPath(new URL('../bin/workflow-run.mjs', import.meta.url));
  const env = { ...withLocalDocNexus(), WORKFLOW_RUN_ADMIN: '1' };
  const node = (args, input) => execFileSync(process.execPath, args, { cwd: f.root, env, input, encoding: 'utf8', stdio: 'pipe' });
  node([bin, '--envs', 'codex', '--skills', 'create-tech-md-doc,create-release-md-doc', '--yes', '--skip-db']);
  assert.deepEqual(JSON.parse(node([bin, 'validate'])).workflows, ['feature', 'bug', 'devQ', 'project-review', 'tech', 'release', 'wiki']);
  const flow = (args, data) => JSON.parse(node(['.agents/skills/workflow/scripts/flow.mjs', ...args, '--context-only',
    ...(data === undefined ? [] : ['--input', '-'])], JSON.stringify(data)));
  for (const [kind, prefix] of [['tech', 'T'], ['release', 'L']]) {
    const input = { branch: BRANCH, base: 'main', ...(kind === 'tech' ? { prd: '42' } : { tech: f.req.dir + '/tech-doc.md' }) };
    let state = flow(['start', '--workflow', kind], input);
    const { id } = state;
    const reply = value => state = flow(['reply', '--id', id, '--request', state.pending.id], value);
    const draft = { text: '# 文档\n\n> **自动生成**\n> 对比分支：`' + BRANCH + '` ←→ `main`\n> diff 概览：本版\n> 模板来源：DocNexus\n\n## 背景\n\n本次改造。\n' };
    if (kind === 'tech') {
      assert.equal(state.node, 'T1', state.reason);
      assert.deepEqual(state.pending.guides.map(g => g.name), ['workflow.prd']);
      reply({ skipped: '测试环境无法读取' });
    }
    assert.equal(state.node, prefix + '2', state.reason);
    assert.deepEqual(state.pending.guides.map(g => g.name), ['workflow.collect']);
    assert.ok(state.pending.data.prd.skipped);
    reply('按本轮分支核对事实');
    assert.equal(state.status, 'blocked');
    assert.match(state.reason, /模板/);
    const dir = path.join(f.root, 'workflow-run/docnexus/library/templates/create-' + kind + '-md-doc');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'template.md'), '# 文档\n## 背景 *\n');
    state = flow(['retry', '--id', id]);
    assert.equal(state.node, prefix + '3', state.reason);
    assert.deepEqual(state.pending.guides.map(g => g.name), ['workflow.draft']);
    if (kind === 'release') {
      f.git('commit', '--allow-empty', '-m', 'new head');
      reply(draft);
      assert.equal(state.node, 'L2', state.reason);
      reply('补核新版');
    }
    const last = state.pending.id;
    reply(draft);
    assert.equal(state.status, 'completed', state.reason);
    assert.equal(state.outputs.artifact.path, f.req.dir + '/' + kind + '-doc.md');
    const archive = Object.values(JSON.parse(fs.readFileSync(f.file, 'utf8')).runs).find(r => r.context?.flowId === id);
    assert.deepEqual(Object.keys(archive.steps), ['archive']);
    assert.equal(fs.readFileSync(path.resolve(f.root, state.outputs.artifact.path), 'utf8'), draft.text);
    assert.deepEqual(flow(['reply', '--id', id, '--request', last], draft), state);
  }
});

test('安装前、升级和 CLI 使用相同的 V3 装配校验，跨宿主恢复同一份规则依据', t => {
  const { root } = fixture(t);
  const cli = fileURLToPath(new URL('../bin/workflow-run.mjs', import.meta.url));
  const env = { ...withLocalDocNexus(), WORKFLOW_RUN_ADMIN: '1' };
  const run = args => execFileSync(process.execPath, [cli, ...args], { encoding: 'utf8', stdio: 'pipe', cwd: root, env });
  const install = ['--skills', 'devQ', '--envs', 'codex,claude', '--copy', '--yes'];
  const file = path.join(root, 'workflow-run/assembly.mjs');
  const source = fs.readFileSync(file, 'utf8');
  const bad = source.replace('...core, workflows:', '...core, typo: true, workflows:');
  fs.writeFileSync(file, bad);
  for (const args of [['validate'], install]) assert.throws(() => run(args), /不支持字段 typo/);
  assert.equal(fs.existsSync(path.join(root, '.agents/skills')), false);
  fs.writeFileSync(file, source);
  run(install);
  assert.ok(JSON.parse(run(['validate'])).workflows.includes('inspection'));
  const flow = (host, args, data) => JSON.parse(execFileSync(process.execPath, [host + '/skills/workflow/scripts/flow.mjs',
    ...args, ...(data ? ['--context-only', '--input', '-'] : [])], { encoding: 'utf8', cwd: root, env, input: JSON.stringify(data) }));
  const state = flow('.claude', ['start', '--workflow', 'inspection'], { file: 'app.mjs' });
  assert.equal(state.pending.contract, 'rule-evidence');
  assert.deepEqual(flow('.agents', ['context', '--id', state.id]), state);
  const next = flow('.agents', ['reply', '--id', state.id, '--request', state.pending.id],
    { 'workflow.coverage': { pass: true, evidence: 'tests/app.mjs' } });
  assert.deepEqual(flow('.claude', ['context', '--id', state.id]), next);
  assert.equal(next.pending.rules[1].evidence, 'tests/app.mjs');
  fs.writeFileSync(file, bad);
  assert.throws(() => run(['upgrade']), /不支持字段 typo/);
  fs.writeFileSync(file, source);
  assert.deepEqual(flow('.agents', ['context', '--id', state.id]), next);
});

test('V3 指引只在命中时读正文，节点规则独立，强制项和版本受校验', async t => {
  const { core, root, open } = fixture(t);
  const workflow = core.workflows[0];
  const node = workflow.nodes[0].use;
  const step = node.steps[0];
  const dir = path.join(root, 'workflow-run/workflows/inspection/nodes/inspection/guides');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'local.md'), '节点内的具体核对方法');
  node.guides = [{ id: 'local', file: 'local.md', version: 1 }];
  node.rules = [{ id: 'local', kind: 'check', version: 1, check: () => ({ pass: true }) }];
  step.use.guides = ['node.local'];
  step.use.rules = ['node.local'];
  const runner = open();
  fs.writeFileSync(path.join(root, 'workflow-run/guides/inspect.md'), '');
  const state = await runner.start({ workflowId: 'inspection', inputs: { file: 'order.mjs' } });
  assert.deepEqual(state.pending.guides.map(g => g.text), ['节点内的具体核对方法']);
  assert.deepEqual(state.pending.rules.map(r => r.name), ['core.source', 'node.local']);
  assert.equal(state.pending.contract, 'inspection-text');
  assert.throws(() => api.defineRule({ ...node.rules[0], mandatory: 'false' }), /规则/);
  step.use.version++;
  assert.throws(() => open().context(state.id), /原装配/);
  node.guides.push({ id: 'local', version: 2, file: 'local.md' });
  assert.throws(() => open(), /重复标识/);
});
