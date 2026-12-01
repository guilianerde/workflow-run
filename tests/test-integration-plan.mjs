import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { hash } from '../workflow/lib/code-snapshot.mjs';
import { withLocalDocNexus } from './helpers/docnexus-pkg.mjs';

const cli = fileURLToPath(new URL('../bin/workflow-run.mjs', import.meta.url));
const templatePath = 'workflow-run/docnexus/library/templates/dev/integration-plan-template.md';
const plan = '# 订单状态\nGET /orders 返回 REFUNDING；前端展示退款中，履约系统暂缓发货。';
const impact = { basis: '已核对订单页面和履约订阅方', changes: [
  { interface: 'GET /orders', change: '增加 REFUNDING 枚举', audiences: ['前端', '履约系统'] },
  { interface: 'order.updated', change: '暂停派单', audiences: ['履约系统'] },
] };
const current = state => state.visits.at(-1);

function project(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'feature-integration-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const env = { ...withLocalDocNexus(), WORKFLOW_RUN_ADMIN: '1' };
  const run = (script, args, input) => execFileSync(process.execPath, [script, ...args], { cwd: root, env, encoding: 'utf8', input });
  execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: root });
  run(cli, ['--envs', 'codex', '--skills', 'dev', '--copy', '--yes', '--skip-db']);
  const scripts = path.join(root, '.agents/skills/workflow/scripts');
  const flow = (args, input) => JSON.parse(run(path.join(scripts, 'flow.mjs'), args, JSON.stringify(input)));
  const answer = (state, value) => flow(['reply', '--id', state.id, '--request', state.pending.id, '--input', '-'], value);
  let s = flow(['start', '--workflow', 'feature', '--input', '-'], { source: { text: '展示退款中状态' } });
  s = answer(s, { points: ['识别退款中'], criteria: ['退款中可见'], questions: [] });
  s = answer(s, { blockers: [], notes: [] });
  s = answer(s, { remaining: 0, checked: ['退款'], sources: ['订单需求'] });
  s = answer(s, { text: '# 需求\n退款中可见' });
  s = answer(s, { confirmed: true });
  s = answer(s, { text: plan });
  s = answer(s, { confirmed: true });
  assert.equal(current(s).key, 'F4A', s.reason);
  assert.equal(s.pending.data.planText, plan);
  return { root, state: s, flow, answer, template: (...args) => JSON.parse(run(path.join(scripts, 'template.mjs'), args)) };
}

test('安装版 /dev 的 F4A 在原轮恢复，使用 DocNexus 团队模板并只交付所选对接方', t => {
  const { root, state, flow, answer, template } = project(t);
  const visit = current(state).id;
  const file = path.join(root, templatePath);
  const seed = fs.readFileSync(file, 'utf8');
  fs.unlinkSync(file);

  let s = answer(state, impact);
  const question = s.pending.id;
  assert.equal(s.status, 'waiting_user');
  assert.deepEqual(s.pending.data.changes, impact.changes);
  assert.equal(flow(['continue', '--id', s.id]).pending.id, question);
  s = answer(s, { choice: 'generate', audiences: ['未知系统'] });
  assert.equal(s.status, 'waiting_user');
  const decisionId = s.pending.id;
  const selection = { choice: 'generate', audiences: ['前端'] };
  s = answer(s, selection);
  assert.equal(s.status, 'blocked');
  assert.match(s.reason, /seed-templates/);
  assert.equal(current(s).steps.loadTemplate.status, 'failed');
  assert.equal(current(s).steps.draftPlan, undefined);

  const teamTemplate = seed + '\n## 旧版兼容策略 *\n';
  fs.writeFileSync(file, teamTemplate);
  s = flow(['retry', '--id', s.id]);
  assert.equal(current(s).id, visit);
  assert.equal(s.status, 'waiting_host');
  assert.deepEqual(s.pending.data.audiences, ['前端']);
  assert.deepEqual(s.pending.data.changes, [{ ...impact.changes[0], audiences: ['前端'] }]);
  assert.match(s.pending.data.template.rules, /已确认的实施方案/);
  assert.match(s.pending.data.template.content, /旧版兼容策略/);
  assert.equal(s.pending.data.template.digest, hash(teamTemplate));
  assert.equal(flow(['reply', '--id', s.id, '--request', decisionId, '--input', '-'], selection).pending.id, s.pending.id);

  const scenario = { audience: '前端', action: '打开退款订单', expected: '显示退款中' };
  const draft = { text: '# 订单联调\n## 对接范围与契约变化\nGET /orders 增加 REFUNDING。\n## 各方适配与联调准备\n前端加载测试订单。\n## 调用示例与预期\n前端打开退款订单，显示退款中。',
    scenarios: [scenario] };
  s = answer(s, draft);
  assert.equal(current(s).id, visit);
  assert.ok(s.pending.data.errors.some(e => e.includes('旧版兼容策略')));
  assert.equal(fs.existsSync(path.join(root, 'workflow-run/runs', s.id, 'artifacts', visit)), false);
  draft.text += '\n## 旧版兼容策略\n未知枚举沿用原展示。';
  s = answer(s, { ...draft, scenarios: [] });
  assert.ok(s.pending.data.errors.some(e => e.includes('前端')));
  s = answer(s, { ...draft, scenarios: [{ ...scenario, expected: '并未写入正文的预期' }] });
  assert.ok(s.pending.data.errors.some(e => e.includes('正文')));

  // 等待模型修稿时团队更新模板，本轮正文与校验都使用已送交的那一版。
  fs.writeFileSync(file, teamTemplate + '\n## 回滚开关 *\n');
  s = answer(s, draft);
  assert.equal(current(s).key, 'F5', s.reason);
  const { outcome, artifact } = s.visits.at(-2).outputs;
  assert.equal(outcome, 'generated');
  assert.equal(artifact.plan.digest, hash(plan));
  assert.deepEqual(artifact.template, { path: templatePath, digest: hash(teamTemplate), source: 'docnexus' });
  assert.deepEqual(artifact.audiences, ['前端']);
  assert.deepEqual(s.pending.data.integrationPlan, artifact);
  assert.equal(fs.readFileSync(path.join(root, artifact.path), 'utf8'), draft.text);
  assert.equal(artifact.digest, hash(draft.text));
  assert.equal(fs.readdirSync(path.join(root, path.dirname(artifact.path))).length, 1);

  const edit = template('draft', 'integration');
  assert.equal(edit.current, templatePath);
  fs.appendFileSync(path.join(root, edit.draft), '\n## 灰度安排 *\n');
  const preview = template('check', 'integration');
  assert.equal(preview.impact.affected[0].path, artifact.path);
  assert.ok(preview.impact.affected[0].new_errors.some(e => e.includes('灰度安排')));
});

test('F4A 收取澄清，契约冲突携证据回 F4，新版重新询问后可跳过', t => {
  const { root, state, answer } = project(t);
  let s = answer(state, { question: '履约系统是否读取订单状态？' });
  assert.equal(s.status, 'waiting_user');
  s = answer(s, '履约系统订阅 order.updated。');
  assert.match(s.pending.data.clarifications[0].answer, /order.updated/);
  s = answer(s, impact);
  s = answer(s, { choice: 'generate' });
  assert.deepEqual(s.pending.data.audiences, ['前端', '履约系统']);
  s = answer(s, { conflict: '退款中是否可发货存在两种约定', evidence: 'F4 的状态表写暂缓，时序图写立即派单' });
  assert.equal(current(s).key, 'F4', s.reason);
  assert.equal(s.pending.data.rework.evidence.plan.digest, hash(plan));
  s = answer(s, { text: plan + '\n以暂缓派单为准。' });
  s = answer(s, { confirmed: true });
  assert.equal(current(s).key, 'F4A');
  assert.notEqual(current(s).id, current(state).id);
  assert.notEqual(s.pending.data.plan.digest, hash(plan));
  const visit = current(s).id;
  fs.unlinkSync(path.join(root, templatePath));
  s = answer(s, impact);
  assert.equal(s.status, 'waiting_user');
  s = answer(s, { choice: 'skip' });
  assert.equal(current(s).key, 'F5', s.reason);
  const done = s.visits.at(-2);
  assert.equal(done.outputs.outcome, 'declined');
  assert.equal(done.steps.loadTemplate.status, 'skipped');
  assert.equal(done.outputs.artifact, undefined);
  assert.equal(s.pending.data.integrationPlan, undefined);
  assert.equal(fs.existsSync(path.join(root, 'workflow-run/runs', s.id, 'artifacts', visit)), false);
});
