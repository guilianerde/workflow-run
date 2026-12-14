import { assertionCheck } from '../../evidence.mjs';
import { defineGuide } from '../../../../core/api.mjs';
import { T, hostTask, verification } from '../../../../shared/modules.mjs';
import { step } from '../../../../shared/development.mjs';

export const reproduce = {
  id: 'bug-reproduction', version: 3, goal: '取得故障现象和可重跑的失败证据', inputs: { source: T.source },
  guides: [defineGuide({ id: 'case', version: 1, source: 'builtin', file: 'case.md' })],
  outputs: { reproduction: T.reproduction, verification: T.verification }, expose: { reproduction: 'case.reproduction', verification: 'identify.verification' },
  steps: [
    { ...step('case', hostTask('bug.describe', { source: T.source }, 'reproduction', T.reproduction,
      '根据缺陷报告整理触发条件、预期和实际现象。优先用能稳定重现故障的失败测试，需人工观察时提供可重复操作的步骤。' +
      '缺少现场信息时向用户核实。返回复现用例对象，id、expected、actual 为字符串，steps 为非空的步骤字符串数组。人工用例填写 method: "manual"。'), { source: 'node.source' }), guides: ['node.case'] },
    step('reproduce', verification('bug.reproduce', { reproduce: true }), { reproduction: 'case.reproduction', check: 'run.input.check', base: 'run.input.base', branch: 'run.start.preflight.branch' }),
    step('identify', assertionCheck(false), { reproduction: 'case.reproduction', verification: 'reproduce.verification',
      base: 'run.input.base', branch: 'run.start.preflight.branch' }),
  ], accept: ({ verification: v }) => ({ pass: v.result === 'failed', reason: '需要观察到失败证据' }),
};
