import { styleVerification } from '../../../../shared/style-nodes.mjs';
import { T, optional, verification, staleChange, wait, ok } from '../../../../shared/modules.mjs';
import { criteriaType, covered, coverageType } from '../../../../shared/evidence.mjs';
import { step, verify } from '../../../../shared/development.mjs';

import { integrationFailed, integrationResults, verifyIntegration } from '../../integration-verification.mjs';
const featureCheck = verification('feature-verification.check');
const featureRegression = verify('feature-verification', false, {
  ...featureCheck,
  async run(ctx, inputs) {
    const result = await featureCheck.run(ctx, inputs);
    if (result.status === 'wait' && inputs.reproduction?.method !== 'manual') {
      result.request.prompt = '请提供覆盖本轮验收条件的回归命令，沿用项目现有测试入口。返回程序及各参数组成的字符串数组，运行器会在项目根目录执行并记录实际结果。';
    }
    return result;
  },
});
const verifyCriteria = {
  id: 'feature.criteria', version: 1, idempotent: true,
  inputs: { change: T.change, criteria: criteriaType, verification: T.verification },
  outputs: { verification: T.verification }, reply: coverageType,
  run(ctx, data) {
    return staleChange(ctx, data.change) ?? wait('host', '按用户确认的 criteria 逐条给出实际观察与证据，返回 [{criterion,result:"passed" 或 "failed" 或 "unverified",evidence}]。语法检查或命令成功不能代替业务验收。', data);
  },
  resume(ctx, data, coverage) {
    const stale = staleChange(ctx, data.change);
    if (stale) return stale;
    const failure = coverage.find(row => row.result === 'failed' && data.criteria.includes(row.criterion));
    if (failure) return { status: 'rework', reason: failure.criterion + ' 未通过',
      evidence: { kind: 'criterion-failed', changeDigest: data.change.digest, failure } };
    if (!covered(data, coverage)) return wait('host', '请逐条补齐检查依据，每条验收条件恰好一次。', { ...data, previous: coverage });
    return ok({ verification: { ...data.verification, coverage } });
  },
};
export const featureVerification = {
  ...featureRegression, version: 3, inputs: { ...featureRegression.inputs, criteria: criteriaType, integrationPlan: optional(T.artifact) },
  outputs: { ...featureRegression.outputs, integration: optional(integrationResults) },
  expose: { verification: 'verifyCriteria.verification', integration: 'verifyIntegration.integration' },
  acceptRework: ctx => featureRegression.acceptRework(ctx) || integrationFailed(ctx) ||
    (ctx.step === 'verifyCriteria' && ctx.evidence.kind === 'criterion-failed' && ctx.evidence.changeDigest === ctx.inputs.change.digest &&
      ctx.inputs.criteria.includes(ctx.evidence.failure?.criterion) && ctx.evidence.failure.result === 'failed'),
  steps: [...featureRegression.steps, { ...step('verifyIntegration', verifyIntegration, {
    change: 'node.change', integrationPlan: 'node.integrationPlan', verification: 'regression.verification',
  }), when: ({ integrationPlan }) => !!integrationPlan },
    { ...step('verifyCriteria', verifyCriteria, { change: 'node.change', criteria: 'node.criteria', verification: 'regression.verification' }),
      after: ['verifyIntegration'] }],
  accept(outputs, ctx) {
    const regression = featureRegression.accept(outputs, ctx);
    if (!regression.pass) return regression;
    const { integrationPlan, change } = ctx.inputs;
    if (!covered(ctx.inputs, outputs.verification.coverage)) return { pass: false, reason: '缺少本轮逐项验收证据' };
    const report = outputs.integration;
    return { pass: integrationPlan ? report?.plan.path === integrationPlan.path && report.plan.digest === integrationPlan.digest &&
      report.changeDigest === change.digest : !report,
      reason: '需逐项记录本轮联调方案在本版代码上的验证结果' };
  },
};

export const styled = styleVerification(featureVerification, 'change');
