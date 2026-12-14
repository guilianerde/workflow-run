import { T, accept, hostTask } from '../../../../shared/modules.mjs';
import { step } from '../../../../shared/development.mjs';

export const cause = { id: 'bug-cause', version: 2, goal: '定位根因、影响范围及证据', inputs: { reproduction: T.reproduction, verification: T.verification },
  outputs: { cause: T.cause }, expose: { cause: 'diagnose.cause' },
  steps: [step('diagnose', hostTask('bug.diagnose', { reproduction: T.reproduction, verification: T.verification }, 'cause', T.cause,
    '对照 pending.data.reproduction 的预期与实际表现，从 pending.data.verification 的失败证据沿调用链找到第一个出错点。' +
    '核对其他调用方是否受同一根因影响。优先使用待办中已有的证据，需要补充查询时只调用 pending.capabilities 列出的能力。' +
    '返回含三个字符串字段的 JSON 对象。cause 说明该处为何导致故障，evidence 给出可核对的代码位置、日志或观测记录，scope 写明受影响的调用方和同类排查结果。'),
    { reproduction: 'node.reproduction', verification: 'node.verification' })], accept };
