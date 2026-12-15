import { styleVerification } from '../../../../shared/style-nodes.mjs';
import { contract, defineNode } from '../../../../core/api.mjs';
import { T, accept, failed, ok, staleChange, runCommandCheck, wait } from '../../../../shared/modules.mjs';

import { needsRepair, text, taskType, coverageType, covered, repair, criteriaInputs, fromNode, step } from '../../shared.mjs';

const observation = r => !!r && ['passed', 'failed'].includes(r.result) && text(r.observed) && text(r.reference);
const diagnosis = r => !!r && ['environment', 'implementation'].includes(r.cause) && text(r.reason);
function diagnose(check) {
  return { ...wait('host', '核对实际失败输出，返回 {cause: "environment" 或 "implementation", reason: 依据}。', check),
    checkpoint: { check } };
}
const runChecks = {
  id: 'devq.checks', version: 2, inputs: { task: taskType, change: T.change }, outputs: { verification: T.verification }, idempotent: true,
  reply: contract('devq-check-reply', r => observation(r) || diagnosis(r)),
  async run(ctx, { task, change }) {
    if (task.manual) return staleChange(ctx, change) ?? {
      ...wait('user', task.manual + '。请提交 result (passed/failed)、实际 observed 和依据 reference。', { changeDigest: change.digest }),
      checkpoint: { manual: true },
    };
    const result = await runCommandCheck(ctx, { change }, task.check);
    return result.status === 'rework' && result.evidence.result === 'failed' ? diagnose(result.evidence) : result;
  },
  resume(ctx, { task, change }, reply, checkpoint) {
    const stale = staleChange(ctx, change);
    if (stale) return stale;
    if (checkpoint.manual) {
      if (!observation(reply)) return this.run(ctx, { task, change });
      const check = { method: 'manual', changeDigest: change.digest, result: reply.result, observed: reply.observed, reference: reply.reference };
      return check.result === 'passed' ? ok({ verification: check }) : diagnose(check);
    }
    if (!diagnosis(reply)) return diagnose(checkpoint.check);
    return reply.cause === 'environment' ? failed(reply.reason) : repair(change, reply.reason, { check: checkpoint.check });
  },
};
const verifyCriteria = {
  id: 'devq.criteria', version: 1, inputs: criteriaInputs, outputs: { coverage: coverageType }, reply: coverageType, idempotent: true,
  run(ctx, data) {
    return staleChange(ctx, data.change) ?? wait('host',
      '逐项核验 criteria，返回 [{criterion, result: "passed"|"failed"|"unverified", evidence: 本次观察或记录引用}]。', data);
  },
  resume(ctx, data, rows) {
    const stale = staleChange(ctx, data.change);
    if (stale) return stale;
    const missed = rows.find(r => r.result === 'failed' && data.task.criteria.includes(r.criterion));
    if (missed) return repair(data.change, missed.criterion, { finding: missed });
    if (!covered(data.task, rows)) return wait('host', '逐项补齐本轮证据后重新提交完整数组，每项验收条件恰好对应一条通过记录。', { ...data, previous: rows });
    return ok({ coverage: rows });
  },
};
export const verify = defineNode({
  id: 'quick-verification', version: 3, goal: '用本版代码的实际结果逐项验收', inputs: runChecks.inputs, outputs: { verification: T.verification, coverage: coverageType },
  expose: { verification: 'runChecks.verification', coverage: 'verifyCriteria.coverage' },
  acceptRework: needsRepair,
  steps: [step('runChecks', runChecks), step('verifyCriteria', verifyCriteria, { ...fromNode(runChecks.inputs), verification: 'runChecks.verification' })],
  accept: ({ verification: v, coverage }, { inputs }) => ({ pass: v.result === 'passed' && v.changeDigest === inputs.change.digest && covered(inputs.task, coverage) }),
});

export const styled = styleVerification(verify, 'change');
