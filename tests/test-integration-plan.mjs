import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { hash } from '../workflow/lib/code-snapshot.mjs';
import { withLocalDocNexus, withGlobalDocNexus } from './helpers/docnexus-pkg.mjs';

const cli = fileURLToPath(new URL('../bin/workflow-run.mjs', import.meta.url));
const templatePath = 'workflow-run/docnexus/library/templates/dev/integration-plan-template.md';
const plan = '# 订单状态\nGET /orders 返回 REFUNDING；前端展示退款中，履约系统暂缓发货。';
const impact = { basis: '已核对订单页面和履约订阅方', changes: [
  { interface: 'GET /orders', change: '增加 REFUNDING 枚举', audiences: ['前端', '履约系统'] },
  { interface: 'order.updated', change: '暂停派单', audiences: ['履约系统'] },
] };
const changes = impact.changes.map((c, i) => ({ ...c, id: 'C' + (i + 1) }));
const coverage = [{ criterion: '退款中可见', result: 'passed', evidence: '退款订单显示退款中' }];
const current = state => state.visits.at(-1);

function project(t, check = [process.execPath, '--version'], docnexusEnv = withLocalDocNexus()) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'feature-integration-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const env = { ...docnexusEnv, WORKFLOW_RUN_ADMIN: '1' };
  const run = (script, args, input) => execFileSync(process.execPath, [script, ...args], { cwd: root, env, encoding: 'utf8', input });
  execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: root });
  execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.test', 'commit', '-qm', 'baseline', '--allow-empty'], { cwd: root });
  run(cli, ['--envs', 'codex', '--skills', 'dev', '--copy', '--yes', '--skip-db']);
  const scripts = path.join(root, '.agents/skills/workflow/scripts');
  const flow = (args, input) => JSON.parse(run(path.join(scripts, 'flow.mjs'), args, JSON.stringify(input)));
  const answer = (state, value) => flow(['reply', '--id', state.id, '--request', state.pending.id, '--input', '-'], value);
  let s = flow(['start', '--workflow', 'feature', '--input', '-'], { source: { text: '展示退款中状态', ...(docnexusEnv.DOCNEXUS_HOME && { knowledgeQuery: '团队联调约定' }) }, check });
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
  const { root, state, flow, answer, template } = project(t, undefined, withGlobalDocNexus(t));
  assert.ok(fs.existsSync(path.join(root, '.docnexus.json')));
  const visit = current(state).id;
  const file = path.join(root, templatePath);
  const seed = fs.readFileSync(file, 'utf8');
  fs.unlinkSync(file);

  let s = answer(state, impact);
  const question = s.pending.id;
  assert.equal(s.status, 'waiting_user');
  assert.deepEqual(s.pending.data.changes, changes);
  assert.match(s.pending.prompt, /audiences/);
  assert.equal(flow(['continue', '--id', s.id]).pending.id, question);
  s = answer(s, { choice: 'generate', audiences: ['未知系统'] });
  assert.equal(s.status, 'waiting_user');
  assert.match(s.pending.prompt, /"skip"/);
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
  assert.deepEqual(s.pending.data.changes, [{ ...changes[0], audiences: ['前端'] }]);
  assert.match(s.pending.data.template.rules, /已确认的实施方案/);
  assert.match(s.pending.data.template.content, /旧版兼容策略/);
  assert.equal(s.pending.data.template.digest, hash(teamTemplate));
  const load = current(s).steps.loadTemplate;
  assert.equal(load.children[0].name, 'core.templateRead');
  assert.deepEqual(load.outputs.template, { path: templatePath, text: teamTemplate, digest: hash(teamTemplate) });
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
  assert.deepEqual(artifact.scenarios, [{ ...scenario, id: 'S1', changeIds: ['C1'] }]);
  assert.deepEqual(artifact.changes, [{ ...changes[0], audiences: ['前端'] }]);
  assert.deepEqual(s.pending.data.integrationPlan, artifact);
  assert.match(s.pending.prompt, /integrationPlan\.path/);
  assert.equal(fs.readFileSync(path.join(root, artifact.path), 'utf8'), draft.text);
  assert.equal(artifact.digest, hash(draft.text));
  assert.equal(fs.readdirSync(path.join(root, path.dirname(artifact.path))).length, 1);

  const edit = template('draft', 'integration');
  assert.equal(edit.current, templatePath);
  fs.appendFileSync(path.join(root, edit.draft), '\n## 灰度安排 *\n');
  const preview = template('check', 'integration');
  assert.equal(preview.impact.affected[0].path, artifact.path.split(path.sep).join('/'));
  assert.ok(preview.impact.affected[0].new_errors.some(e => e.includes('灰度安排')));

  fs.writeFileSync(path.join(root, 'orders.cjs'), 'exports.status = "REFUNDING";\n');
  s = answer(s, '实现前端展示');
  assert.equal(current(s).key, 'F6', s.reason);
  const previousCode = s.pending.data.change.digest;
  fs.writeFileSync(path.join(root, 'orders.cjs'), 'exports.status = "changed";\n');
  s = answer(s, [{ scenarioId: 'S1', result: 'passed', evidence: '上一版的订单查询记录' }]);
  assert.equal(current(s).key, 'F5', s.reason);
  assert.equal(current(s).incoming.evidence.result, 'stale');
  assert.equal(current(s).incoming.evidence.changeDigest, previousCode);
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
  assert.match(s.pending.prompt, /rework/);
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
  assert.equal(done.steps.loadTemplate.children?.length ?? 0, 0);
  assert.equal(done.outputs.artifact, undefined);
  assert.equal(s.pending.data.integrationPlan, undefined);
  assert.equal(fs.existsSync(path.join(root, 'workflow-run/runs', s.id, 'artifacts', visit)), false);
  fs.writeFileSync(path.join(root, 'orders.cjs'), 'exports.status = "REFUNDING";\n');
  s = answer(s, '实施新版退款方案');
  assert.equal(current(s).key, 'F6', s.reason);
  s = answer(s, coverage);
  assert.equal(current(s).key, 'F7', s.reason);
  assert.equal(s.visits.at(-2).steps.verifyIntegration.status, 'skipped');
  s = answer(s, { blockers: [], notes: [] });
  assert.equal(s.pending.data.integration, undefined);
  s = answer(s, { choice: 'deliver' });
  assert.equal(s.status, 'completed', s.reason);
  assert.doesNotMatch(fs.readFileSync(path.join(root, s.outputs.delivery.path), 'utf8'), /## 联调/);
});

test('按对接方逐项核验契约，失败回 F5 重验，交付只引用本版代码的证据和待联调事项', t => {
  const { root, state, flow, answer } = project(t, [process.execPath, '--test', 'orders.test.cjs']);
  let s = answer(state, impact);
  s = answer(s, { choice: 'generate' });
  const visit = current(s).id;
  const frontend = { audience: '前端', changeIds: ['C1'], action: '打开退款订单', expected: '显示退款中' };
  const fulfillment = { audience: '履约系统', changeIds: ['C1', 'C2'], action: '读取订单并消费退款事件', expected: '暂停派单' };
  const body = '# 订单联调\n## 对接范围与契约变化\nGET /orders 增加退款状态。\n## 各方适配与联调准备\n前端和履约系统准备退款单。\n## 调用示例与预期\n前端打开退款订单，显示退款中。履约系统读取订单并消费退款事件，暂停派单。';
  const draft = { text: body.replace('GET /orders', '|`GET` | `/orders`|') + '\n由 order.updated 通知履约。', scenarios: [frontend, fulfillment] };
  s = answer(s, { text: body, scenarios: [frontend, { ...fulfillment, changeIds: ['C1'] }] });
  assert.equal(current(s).id, visit);
  assert.ok(s.pending.data.errors.some(e => /履约系统.*C2.*order\.updated/.test(e)));
  s = answer(s, { ...draft, text: body });
  assert.ok(s.pending.data.errors.some(e => /正文.*C2.*order\.updated/.test(e)));
  s = answer(s, { ...draft, scenarios: [{ ...frontend, changeIds: ['C2'] }, fulfillment] });
  assert.ok(s.pending.data.errors.some(e => /前端.*C1/.test(e)));
  s = answer(s, { ...draft, scenarios: [frontend, { ...fulfillment, changeIds: undefined }] });
  assert.ok(s.pending.data.errors.some(e => /履约系统.*C2/.test(e)));
  s = answer(s, draft);
  assert.equal(current(s).key, 'F5', s.reason);
  const artifact = s.pending.data.integrationPlan;
  assert.deepEqual(artifact.scenarios.map(s => [s.id, s.changeIds]), [['S1', ['C1']], ['S2', ['C1', 'C2']]]);

  const code = path.join(root, 'orders.cjs');
  const presentation = 'exports.status = "REFUNDING";\nexports.display = s => s === "REFUNDING" ? "退款中" : "其他";\n';
  fs.writeFileSync(code, presentation + 'exports.pause = false;\n');
  fs.writeFileSync(path.join(root, 'orders.test.cjs'),
    'const { status, display } = require("./orders.cjs");\nrequire("node:test")("refund status", () => require("node:assert/strict").equal(display(status), "退款中"));\n');
  s = answer(s, '实现退款状态与履约订阅');
  assert.equal(current(s).key, 'F6', s.reason);
  assert.equal(current(s).steps.regression.outputs.verification.exitCode, 0);
  const firstCode = s.pending.data.change.digest;
  const passed = { scenarioId: 'S1', result: 'passed', evidence: 'orders.test.cjs 中 refund status 通过' };
  const failure = { scenarioId: 'S2', result: 'failed', evidence: '退款事件回放后仍派单' };
  const pending = { scenarioId: 'S2', result: 'pending', reason: '履约团队需在联调环境回放退款事件' };
  const firstF6 = current(s).id;
  for (const incomplete of [[passed], [passed, passed], [passed, { ...pending, scenarioId: 'S3' }],
    [passed, { ...pending, reason: '' }], [{ ...passed, evidence: '' }, pending]]) {
    s = answer(s, incomplete);
    assert.equal(current(s).id, firstF6);
    assert.equal(s.status, 'waiting_host');
    assert.match(s.pending.prompt, /缺少/);
  }
  s = answer(s, [passed, failure]);
  assert.equal(current(s).key, 'F5', s.reason);
  assert.deepEqual(current(s).incoming.evidence, { kind: 'integration-failed', changeDigest: firstCode, planDigest: artifact.digest, failures: [failure] });
  fs.writeFileSync(code, presentation + 'exports.pause = true;\n');
  s = answer(s, '退款时暂停派单');
  assert.equal(current(s).key, 'F6', s.reason);
  assert.notEqual(current(s).id, firstF6);
  assert.deepEqual(s.pending.data.integrationPlan, artifact);
  const finalCode = s.pending.data.change.digest;
  assert.notEqual(finalCode, firstCode);
  const request = s.pending.id;
  assert.equal(flow(['continue', '--id', s.id]).pending.id, request);
  s = answer(s, [pending, passed]);
  assert.equal(current(s).key, 'F6', s.reason);
  s = answer(s, coverage);
  assert.equal(current(s).key, 'F7', s.reason);
  assert.equal(flow(['reply', '--id', s.id, '--request', request, '--input', '-'], [pending, passed]).pending.id, s.pending.id);
  s = answer(s, { blockers: [], notes: ['核对退款处理'] });
  assert.equal(current(s).key, 'F8', s.reason);
  assert.deepEqual(s.pending.data.integration, { changeDigest: finalCode, plan: artifact, results: [passed, pending] });
  assert.match(s.pending.prompt, /integration\.plan\.path/);
  const planFile = path.join(root, artifact.path);
  fs.appendFileSync(planFile, '\n手改了已经生成的方案。\n');
  s = answer(s, { choice: 'deliver' });
  assert.equal(s.status, 'blocked');
  assert.match(s.reason, /文档与已确认的版本不符/);
  assert.equal(s.outputs, undefined);
  fs.writeFileSync(planFile, draft.text);
  s = flow(['retry', '--id', s.id]);
  assert.equal(s.status, 'completed', s.reason);
  const file = path.join(root, s.outputs.delivery.path);
  const delivery = fs.readFileSync(file, 'utf8');
  const [, link] = delivery.match(/\[联调方案\]\(([^)]+)\)/);
  assert.equal(path.resolve(path.dirname(file), link), path.resolve(root, artifact.path));
  assert.match(delivery, /前端.*GET \/orders.*已验证.*refund status/);
  assert.match(delivery, /履约系统.*order\.updated.*待对方联调.*履约团队/);
  assert.ok(delivery.includes(finalCode));
  assert.ok(!delivery.includes(failure.evidence));
});
