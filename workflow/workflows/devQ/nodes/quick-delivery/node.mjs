import { risksAccepted } from '../../../../shared/evidence.mjs';
import { contract, defineNode } from '../../../../core/api.mjs';
import { T, accept, ok, staleChange, wait } from '../../../../shared/modules.mjs';

import { needsRepair, scopeChanged, text, taskType, coverageType, covered, scopeChange, repair, criteriaInputs, fromNode, step } from '../../shared.mjs';

const reviewInputs = { ...criteriaInputs, coverage: coverageType };
const reviewChange = {
  id: 'devq.review', version: 1, inputs: reviewInputs, outputs: { review: T.review }, reply: T.review, idempotent: true,
  run: (ctx, data) => staleChange(ctx, data.change) ?? wait('host', '对照任务单、实际变更与逐项验证证据审查，返回 {blockers: [], notes: []}。', data),
  resume: (ctx, { change }, review) => staleChange(ctx, change) ?? ok({ review }),
};
const decisionType = contract('devq-decision', r => T.decision.validate(r) && (r.choice === 'deliver' || text(r.reason)) ||
  (r?.choice === 'rescope' && text(r.reason)));
const deliveryType = contract('devq-delivery', d => d?.choice === 'deliver' && taskType.validate(d.task) && T.change.validate(d.change) &&
  T.verification.validate(d.verification) && d.change.digest === d.verification.changeDigest && coverageType.validate(d.coverage) &&
  covered(d.task, d.coverage) && T.review.validate(d.review));
const confirmDelivery = {
  id: 'devq.delivery', version: 2, inputs: { ...reviewInputs, review: T.review }, outputs: { delivery: deliveryType }, reply: decisionType, idempotent: true,
  run: (ctx, data) => staleChange(ctx, data.change) ?? wait('user', '查看改动、验证和遗留项。选择 deliver 交付，或以 repair / rescope 并附 reason 返工。交付时请逐项确认接受的阻塞风险 acceptedRisks。', data),
  resume(ctx, data, decision) {
    const stale = staleChange(ctx, data.change);
    if (stale) return stale;
    if (decision.choice === 'rescope') return scopeChange(data.task, decision.reason, { userDecision: true, change: data.change });
    if (decision.choice === 'repair') return repair(data.change, decision.reason, { review: data.review });
    const risks = decision.acceptedRisks ?? [];
    if (!risksAccepted(data.review, decision)) return wait('user', '请逐项确认剩余阻塞风险，或选择返工。', data);
    return ok({ delivery: { ...data, choice: 'deliver', acceptedRisks: risks } });
  },
};

export const deliver = defineNode({
  id: 'quick-delivery', version: 3, goal: '审查本轮改动并取得交付决定', inputs: reviewInputs, outputs: { delivery: deliveryType },
  expose: { delivery: 'confirmDelivery.delivery' },
  acceptRework: ctx => needsRepair(ctx) || scopeChanged(ctx),
  steps: [step('reviewChange', reviewChange), step('confirmDelivery', confirmDelivery, { ...fromNode(reviewInputs), review: 'reviewChange.review' })], accept,
});
