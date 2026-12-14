import { incoming, contract, defineNode, defineGuide } from '../../../../core/api.mjs';
import { T, optional, accept, ok, wait } from '../../../../shared/modules.mjs';

import { text, taskType, baselineType, step, baseline } from '../../shared.mjs';

const inspectContext = {
  id: 'devq.inspect', version: 2, guides: ['node.inspect'], inputs: { source: T.source, baseline: baselineType, branch: T.text, incoming }, outputs: { context: T.text }, reply: T.text, idempotent: true,
  run(_ctx, { source, baseline, branch, incoming }) {
    return wait('host', '读取原始请求及相关源码，返回含实际文件路径、现状和已有改动的 JSON 字符串。', {
      source, branch, existingPaths: Object.keys(baseline.versions), rework: incoming,
    });
  },
  resume: (_ctx, _inputs, context) => ok({ context }),
};
function draftTask({ check, incoming, ...inputs }, clarifications) {
  return { ...wait('host',
    '返回任务单 {goal,scope,criteria,check}，scope 列出项目相对文件或以 / 结尾的目录，check 为命令参数数组。人工操作用 manual 字符串替代 check。有影响实现的歧义时返回 {question}。',
    { ...inputs, suggestedCheck: check ?? null, rework: incoming, clarifications }),
    checkpoint: { clarifications } };
}
function clarify(question, clarifications) {
  return { ...wait('user', question), checkpoint: { question, clarifications } };
}
const defineTask = {
  id: 'devq.define', version: 1, inputs: { source: T.source, context: T.text, incoming, check: optional(T.command) }, outputs: { task: taskType }, idempotent: true,
  reply: contract('devq-task-reply', r => taskType.validate(r) || text(r?.question) || text(r)),
  run(ctx, inputs) {
    if (inputs.incoming?.evidence?.kind === 'scope' && !inputs.incoming.evidence.userDecision) {
      return clarify(inputs.incoming.reason + '。请明确本轮范围，或选择结束此次运行。', []);
    }
    return draftTask(inputs, []);
  },
  resume(ctx, inputs, reply, { question, clarifications }) {
    if (question) {
      if (!text(reply)) return clarify(question, clarifications);
      return draftTask(inputs, [...clarifications, { question, answer: reply }]);
    }
    if (taskType.validate(reply)) return ok({ task: reply });
    return text(reply?.question) ? clarify(reply.question, clarifications) : draftTask(inputs, clarifications);
  },
};

export const task = defineNode({
  guides: [defineGuide({ id: 'inspect', version: 1, source: 'builtin', file: 'inspect.md' })],
  id: 'quick-task', version: 3, goal: '明确本次目标、范围和验收方法', inputs: { source: T.source }, outputs: { task: taskType },
  expose: { task: 'defineTask.task' },
  steps: [step('inspectContext', inspectContext, { source: 'node.source', baseline, branch: 'run.start.preflight.branch', incoming: 'run.incoming' }),
    step('defineTask', defineTask, { source: 'node.source', context: 'inspectContext.context', check: 'run.input.check', incoming: 'run.incoming' })], accept,
});
