import { guidedNode } from '../../../../shared/style-nodes.mjs';
import { incoming, contract, defineNode } from '../../../../core/api.mjs';
import { changedPaths } from '../../../../shared/evidence.mjs';
import { T, optional, accept, failed, ok, wait } from '../../../../shared/modules.mjs';

import { scopeChanged, text, taskType, baselineType, scopeChange, step, baseline } from '../../shared.mjs';

const implement = {
  id: 'devq.implement', version: 1, guides: ['core.implementation'], inputs: { task: taskType, incoming }, outputs: { summary: T.text }, idempotent: true,
  reply: contract('devq-implementation', r => text(r) || text(r?.scopeChange)),
  run: (_ctx, { task, incoming }) => wait('host', '完成任务单范围内的改动与必要测试，返回实际改动摘要字符串。需要扩大范围时返回 {scopeChange: 原因}。', { task, rework: incoming }),
  resume: (_ctx, { task }, reply) => text(reply) ? ok({ summary: reply }) : scopeChange(task, reply.scopeChange),
};
const recordChange = {
  id: 'devq.record-change', version: 3, uses: ['core.codeSnapshot'], inputs: { task: taskType, summary: T.text, baseline: baselineType, base: optional(T.text), branch: T.text }, outputs: { change: T.change }, idempotent: true,
  async run(ctx, { task, summary, baseline, ...scope }) {
    const paths = changedPaths(ctx.root, baseline);
    const { snapshot } = await ctx.call('core.codeSnapshot', scope);
    const change = { ...snapshot, summary, paths };
    const outside = paths.filter(file => !task.scope.some(p => file === p || (p.endsWith('/') && file.startsWith(p))));
    if (outside.length) return scopeChange(task, '本轮改动超出约定范围：' + outside.join('、'), { change, outside });
    if (!paths.length) return failed('还没有相对开工基线的实际改动，请重试 implement。');
    return ok({ change });
  },
};

export const change = defineNode({
  id: 'quick-change', version: 4, goal: '完成范围内的改动并记录快照', inputs: { task: taskType }, outputs: { change: T.change },
  expose: { change: 'recordChange.change' },
  acceptRework: scopeChanged,
  steps: [step('implement', implement, { task: 'node.task', incoming: 'run.incoming' }), step('recordChange', recordChange, { task: 'node.task', summary: 'implement.summary', baseline, base: 'run.input.base', branch: 'run.start.preflight.branch' })], accept,
});

export const styled = guidedNode(change, 'implement');
