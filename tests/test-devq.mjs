import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { loadRunner } from '../workflow/core/index.mjs';

const cli = fileURLToPath(new URL('../bin/workflow-run.mjs', import.meta.url));
const task = { goal: '修正提示', scope: ['message'], criteria: ['文案正确'], check: [process.execPath, 'check.cjs'] };
const passed = task.criteria.map(criterion => ({ criterion, result: 'passed', evidence: 'check.cjs 断言了实际文案，退出码为 0' }));
const reply = (runner, state, value) => runner.reply({ id: state.id, requestId: state.pending.id, reply: value });
const node = state => state.visits.at(-1).key;
function project(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'workflow-devq-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', args, { cwd: root });
  git('init', '-q', '-b', 'main');
  fs.writeFileSync(path.join(root, 'message'), 'old');
  fs.writeFileSync(path.join(root, 'check.cjs'), "process.exit(require('node:fs').readFileSync('message','utf8') === 'fixed' ? 0 : 1)");
  git('add', '.'); git('-c', 'user.name=Test', '-c', 'user.email=test@example.org', 'commit', '-qm', 'baseline');
  fs.writeFileSync(path.join(root, 'existing.txt'), '开始前已有的用户文件');
  return root;
}
const start = runner => runner.start({ workflowId: 'devQ', inputs: { source: { text: '修正提示' } } });
async function reachImplementation(runner, card = task) {
  let state = await start(runner);
  state = await reply(runner, state, 'message 和 check.cjs');
  state = await reply(runner, state, card);
  assert.equal(node(state), 'Q2', state.reason);
  return state;
}

test('单独安装 /devQ，可在同一安装版运行内从失败测试返工、复验、审查和交付', async t => {
  const root = project(t);
  const original = fs.readFileSync(new URL('../bin/commands/devQ.toml', import.meta.url), 'utf8').replaceAll('{{skillDir}}', '.qwen/skills/devq');
  const qwenCommand = path.join(root, '.qwen/commands/devQ.toml');
  fs.mkdirSync(path.dirname(qwenCommand), { recursive: true });
  fs.writeFileSync(qwenCommand, original);
  const run = (script, args, input) => execFileSync(process.execPath, [script, ...args], {
    cwd: root, input, encoding: 'utf8', env: { ...process.env, WORKFLOW_RUN_ADMIN: '1', DOCNEXUS_PKG: path.join(root, 'missing'), npm_config_offline: 'true' },
  });
  run(cli, ['--skills', 'devQ', '--envs', 'all', '--copy', '--yes']);
  run(cli, ['upgrade']);
  assert.match(run(cli, ['doctor', '--offline']), /0 个错误/);
  const skills = path.join(root, '.agents/skills');
  assert.deepEqual(Object.keys(JSON.parse(fs.readFileSync(path.join(skills, '.workflow-run.json'))).skills).sort(), ['devq', 'workflow']);
  assert.equal(fs.existsSync(path.join(root, '.docnexus')), false);
  assert.match(fs.readFileSync(path.join(root, 'AGENTS.md'), 'utf8'), /\/devQ/);
  for (const [dir, file] of [['.claude', 'devQ.md'], ['.codebuddy', 'devQ.md'], ['.qwen', 'devQ.toml']]) {
    const commands = path.join(root, dir, 'commands');
    assert.deepEqual(fs.readdirSync(commands), [file]);
    assert.ok(fs.readFileSync(path.join(commands, file), 'utf8').includes(dir + '/skills/devq/SKILL.md'));
  }
  const installed = await import(pathToFileURL(path.join(skills, 'workflow/core/index.mjs')));
  const runner = await installed.loadRunner(root);
  const source = '修正空状态文案，保留 $ 和换行\n--workflow bug';
  let s = JSON.parse(run(path.join(skills, 'devq/scripts/start.mjs'), ['-'], source));
  assert.equal(s.workflowId, 'devQ');
  assert.equal(s.inputs.source.text, source);
  const id = s.id;
  const firstVisit = s.visits[0].id;
  s = await reply(runner, s, '已检查 message 与当前工作区');
  s = await reply(runner, s, { question: '期望文案？' });
  assert.equal(s.status, 'waiting_user');
  s = await reply(runner, s, '改为 fixed');
  assert.equal(s.pending.data.clarifications[0].answer, '改为 fixed');
  assert.equal(s.visits[0].id, firstVisit);
  s = await reply(runner, s, task);
  fs.writeFileSync(path.join(root, 'message'), 'wrong');
  s = await reply(runner, s, '首次改动');
  assert.equal(s.visits.find(v => v.key === 'Q2').steps.recordChange.children[0].name, 'core.codeSnapshot');
  assert.equal(node(s), 'Q3');
  assert.equal(s.pending.data.exitCode, 1);
  s = await reply(runner, s, { cause: 'implementation', reason: '文案断言失败' });
  assert.equal(node(s), 'Q2');
  assert.equal(s.pending.data.rework.evidence.check.exitCode, 1);
  fs.writeFileSync(path.join(root, 'message'), 'fixed');
  s = await reply(runner, s, '修正文案');
  assert.deepEqual(s.pending.data.change.paths, ['message']);
  assert.equal(s.pending.data.verification.exitCode, 0);
  s = await reply(runner, s, []);
  assert.equal(node(s), 'Q3'); assert.equal(s.status, 'waiting_host');
  s = await reply(runner, s, passed);
  s = await reply(runner, s, { blockers: ['人工复核'], notes: ['核对了实际变更'] });
  assert.equal(s.status, 'waiting_user');
  s = await reply(runner, s, { choice: 'deliver' });
  assert.equal(s.status, 'waiting_user');
  s = await reply(runner, s, { choice: 'deliver', acceptedRisks: ['人工复核'] });
  assert.equal(s.id, id); assert.equal(s.status, 'completed');
  assert.deepEqual(s.visits.map(v => v.key), ['Q1', 'Q2', 'Q3', 'Q2', 'Q3', 'Q4']);
  assert.deepEqual(s.outputs.delivery.coverage, passed);
  assert.deepEqual(runner.list().map(r => r.workflowId), ['devQ']);
  assert.equal(s.outputs.delivery.change.digest, s.outputs.delivery.verification.changeDigest);

  const owned = path.join(root, '.claude/commands/devQ.md');
  fs.writeFileSync(owned, '项目自定义命令');
  run(cli, ['upgrade']); run(cli, ['uninstall']);
  assert.equal(fs.readFileSync(owned, 'utf8'), '项目自定义命令');
  assert.equal(fs.readFileSync(qwenCommand, 'utf8'), original);
  assert.equal(fs.existsSync(path.join(root, '.codebuddy/commands/devQ.md')), false);
});

test('范围扩大停在 Q1 等待用户，环境故障可在 Q3 原轮次重试', async t => {
  const root = project(t), runner = await loadRunner(root);
  const envDir = fs.mkdtempSync(path.join(os.tmpdir(), 'devq-check-env-'));
  t.after(() => fs.rmSync(envDir, { recursive: true, force: true }));
  const readyFile = path.join(envDir, 'ready');
  const check = [process.execPath, '-e', "if (!require('node:fs').existsSync(process.argv[1])) process.exit(2); require('./check.cjs')", readyFile];
  let s = await reachImplementation(runner);
  fs.writeFileSync(path.join(root, 'existing.txt'), '本轮触及已有文件');
  s = await reply(runner, s, '修改已有文件');
  assert.equal(node(s), 'Q1');
  assert.deepEqual(s.pending.data.rework.evidence.outside, ['existing.txt']);
  s = await reply(runner, s, '发现额外文件');
  assert.equal(s.status, 'waiting_user');
  s = await reply(runner, s, '这次只改文案');
  s = await reply(runner, s, { ...task, check });
  fs.writeFileSync(path.join(root, 'existing.txt'), '开始前已有的用户文件');
  fs.writeFileSync(path.join(root, 'message'), 'fixed');
  s = await reply(runner, s, '修订本轮范围');
  const visitId = s.visits.at(-1).id;
  assert.equal(s.pending.data.exitCode, 2);
  s = await reply(runner, s, { cause: 'environment', reason: '检查环境需修复' });
  assert.equal(s.status, 'blocked'); assert.equal(node(s), 'Q3');
  fs.writeFileSync(readyFile, 'ok');
  s = await runner.retry({ id: s.id });
  assert.equal(s.visits.at(-1).id, visitId);
  assert.equal(s.pending.data.verification.exitCode, 0);
  const cancelled = runner.cancel({ id: s.id, reason: '用户选择结束' });
  assert.equal(cancelled.status, 'cancelled');
});

test('人工验证、版本过期与修改目标只在 devQ 内流转', async t => {
  const root = project(t), runner = await loadRunner(root);
  const card = { goal: task.goal, scope: task.scope, criteria: task.criteria, manual: '观察实际提示' };
  let s = await reachImplementation(runner, card);
  fs.writeFileSync(path.join(root, 'message'), 'fixed');
  s = await reply(runner, s, '完成文案修改');
  const observed = { result: 'passed', observed: '实际显示 fixed', reference: 'screen-1' };
  assert.equal(s.status, 'waiting_user');
  s = await reply(runner, s, observed);
  s = await reply(runner, s, passed);
  s = await reply(runner, s, { blockers: [], notes: [] });
  fs.writeFileSync(path.join(root, 'message'), 'fixed!');
  s = await reply(runner, s, { choice: 'deliver' });
  assert.equal(node(s), 'Q2'); assert.equal(s.visits.at(-1).incoming.evidence.result, 'stale');
  s = await reply(runner, s, '重新核对文案');
  s = await reply(runner, s, observed);
  s = await reply(runner, s, passed);
  s = await reply(runner, s, { blockers: [], notes: [] });
  s = await reply(runner, s, { choice: 'rescope', reason: '需要中英双语' });
  assert.equal(node(s), 'Q1'); assert.equal(s.pending.data.rework.reason, '需要中英双语');
  assert.deepEqual(runner.list().map(r => r.workflowId), ['devQ']);
});

test('CLI 精确匹配 /devQ，保留命令后的原文', t => {
  const root = project(t);
  for (const token of ['/dev', '/devqueue', '/devq', '/devQextra']) {
    assert.notEqual(spawnSync(process.execPath, [cli, token, '任务'], { cwd: root }).status, 0);
  }
  assert.notEqual(spawnSync(process.execPath, [cli, '/devQ'], { cwd: root }).status, 0);
  assert.equal(fs.existsSync(path.join(root, 'workflow-run/runs')), false);
  const state = JSON.parse(execFileSync(process.execPath, [cli, '/devQ', '--help', '改文案'], { cwd: root }));
  assert.equal(state.workflowId, 'devQ'); assert.equal(state.inputs.source.text, '--help 改文案');
  assert.equal(node(state), 'Q1');
});
