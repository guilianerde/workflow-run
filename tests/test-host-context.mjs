import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { withLocalDocNexus } from './helpers/docnexus-pkg.mjs';
import { flowFixture } from './helpers/run-flow.mjs';

test('四个流程只返回当前待办，同一项目可从另一个宿主安装目录续接', t => {
  const { root } = flowFixture(t);
  const run = (args, input) => execFileSync(process.execPath, args, {
    cwd: root, env: { ...withLocalDocNexus(), WORKFLOW_RUN_ADMIN: '1' }, input, encoding: 'utf8',
  });
  const install = fileURLToPath(new URL('../bin/workflow-run.mjs', import.meta.url));
  run([install, '--envs', 'claude,codex', '--copy', '--yes', '--skip-db']);
  const cli = (host, args, input) => JSON.parse(run([host + '/skills/workflow/scripts/flow.mjs', ...args], input));
  const claude = '.claude', codex = '.agents';
  const bytes = value => Buffer.byteLength(JSON.stringify(value));
  const cases = [
    ['feature', 'F1', 'understand', ['core.knowledge', 'node.glossary']],
    ['bug', 'B1', 'case', []],
    ['devQ', 'Q1', 'inspectContext', []],
    ['project-review', 'R1', 'scope', ['core.codeSnapshot']],
  ];
  const source = id => '验收任务 ' + id + '。';
  const states = new Map();
  for (const [id, node, step, names] of cases) {
    const task = source(id);
    const input = id === 'project-review' ? { task } : { source: { text: task } };
    const state = id === 'devQ'
      ? JSON.parse(run([claude + '/skills/devq/scripts/start.mjs', '--context-only', '-'], task))
      : cli(claude, ['start', '--workflow', id, '--context-only', '--input', '-'], JSON.stringify(input));
    assert.equal(state.status, 'waiting_host', state.reason);
    assert.deepEqual([state.workflowId, state.node, state.step], [id, node, step]);
    assert.deepEqual(state.pending.capabilities.map(c => c.name), names);
    assert.deepEqual(cli(codex, ['context', '--id', state.id]), state);
    const full = cli(codex, ['show', '--id', state.id]);
    assert.deepEqual(state.pending, full.pending);
    for (const field of ['inputs', 'start', 'steps', 'visits', 'transitions', 'receipts', 'outputs']) {
      assert.equal(Object.hasOwn(state, field), false, id + '.' + field);
    }
    const data = JSON.stringify(state);
    for (const [other] of cases) assert.equal(data.includes(source(other)), other === id);
    t.diagnostic(id + ' 当前待办 / 完整状态（UTF-8 JSON 字节） ' + bytes(state) + ' / ' + bytes(full));
    states.set(id, state);
  }

  const feature = states.get('feature');
  const review = cli(codex, ['reply', '--context-only', '--id', feature.id, '--request', feature.pending.id, '--input', '-'],
    JSON.stringify({ points: ['导出订单'], criteria: ['导出成功'], questions: [] }));
  assert.equal(review.step, 'review');
  assert.deepEqual(review.pending.capabilities, []);
  assert.deepEqual(review.pending.data.draft.points, ['导出订单']);
  assert.ok(!JSON.stringify(review).includes(source('feature')));
  assert.ok(!JSON.stringify(review).includes(feature.pending.prompt));
  assert.deepEqual(cli(claude, ['context', '--id', feature.id]), review);
  for (const [id, state] of states) {
    if (id !== 'feature') assert.deepEqual(cli(codex, ['context', '--id', state.id]), state);
  }
  for (const name of ['workflow', 'dev', 'devq', 'project-review']) {
    const body = fs.readFileSync(path.join(root, claude, 'skills', name, 'SKILL.md'));
    assert.deepEqual(fs.readFileSync(path.join(root, codex, 'skills', name, 'SKILL.md')), body);
    t.diagnostic(name + ' 安装入口（字节） ' + body.length);
  }
});
