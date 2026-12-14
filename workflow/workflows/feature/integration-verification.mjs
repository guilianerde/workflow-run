import path from 'node:path';
import { staleDocument, readVersion } from '../../shared/evidence.mjs';
import { contract } from '../../core/api.mjs';
import { checklistType } from './shared/integration-checklist.mjs';
import { T, failed, ok, optional, publishDocument, staleChange, wait } from '../../shared/modules.mjs';

const text = T.text.validate;
const observation = r => text(r?.scenarioId) && (r.result === 'pending' ? text(r.reason) :
  ['passed', 'failed'].includes(r.result) && text(r.evidence));
const complete = (scenarios, rows) => Array.isArray(rows) && rows.length === scenarios.length &&
  scenarios.every(s => rows.some(r => r?.scenarioId === s.id && observation(r)));
export const integrationResults = contract('integration-results', r => text(r?.changeDigest) &&
  T.artifact.validate(r.plan) && checklistType.validate(r.plan) && complete(r.plan.scenarios, r.results) &&
  r.results.every(row => row.result !== 'failed'));

function checkSources(ctx, { change, verification, integrationPlan }) {
  const stale = staleChange(ctx, change);
  if (stale) return stale;
  if (verification.result !== 'passed' || verification.changeDigest !== change.digest) return failed('联调验证需要本版代码通过回归检查');
  if (!checklistType.validate(integrationPlan)) return failed('联调方案缺少本轮契约变更和场景清单');
  readVersion(ctx.root, integrationPlan);
}

const ask = (data, problem = '') => wait('host', problem +
  '按 integrationPlan.scenarios 逐项核对本版代码，返回完整数组，每个 scenarioId 恰好一次。' +
  '实测通过或失败用 {scenarioId,result:"passed" 或 "failed",evidence}，写明本次观察或测试记录。' +
  '尚待对方联调用 {scenarioId,result:"pending",reason}，说明对接方还需做什么。通用回归通过不能代替逐项证据。', data);

export const verifyIntegration = {
  id: 'integration.verify', version: 1, inputs: { change: T.change, verification: T.verification, integrationPlan: optional(T.artifact) },
  outputs: { integration: integrationResults }, reply: contract('integration-observations', Array.isArray), idempotent: true,
  run(ctx, data) {
    return checkSources(ctx, data) ?? ask(data);
  },
  resume(ctx, data, rows) {
    const problem = checkSources(ctx, data);
    if (problem) return problem;
    const { change, integrationPlan: plan } = data;
    if (!complete(plan.scenarios, rows)) return ask(data, '场景编号缺失、重复、多余或缺少对应的实测证据／待联调原因。');
    const results = plan.scenarios.map(s => {
      const { scenarioId, result, evidence, reason } = rows.find(row => row.scenarioId === s.id);
      return result === 'pending' ? { scenarioId, result, reason } : { scenarioId, result, evidence };
    });
    const failures = results.filter(r => r.result === 'failed');
    if (failures.length) return { status: 'rework', reason: '联调场景实测失败：' + failures.map(r => r.scenarioId).join('、'),
      evidence: { kind: 'integration-failed', changeDigest: change.digest, planDigest: plan.digest, failures } };
    return ok({ integration: { plan, changeDigest: change.digest, results } });
  },
};

export const integrationFailed = ({ evidence, inputs }) => evidence.kind === 'integration-failed' &&
  evidence.changeDigest === inputs.change.digest && evidence.planDigest === inputs.integrationPlan?.digest &&
  Array.isArray(evidence.failures) && evidence.failures.length > 0 && evidence.failures.every(r =>
    observation(r) && r.result === 'failed' && inputs.integrationPlan?.scenarios?.some(s => s.id === r.scenarioId));

const publish = publishDocument('delivery');
export const publishFeatureDelivery = {
  ...publish, id: 'feature.publish-delivery', version: 2, inputs: { ...publish.inputs, change: T.change, integration: optional(integrationResults) },
  run(ctx, { document, change, integration }) {
    const stale = staleDocument(ctx.root, change) ?? staleChange(ctx, change);
    if (stale) return stale;
    if (!integration) return publish.run(ctx, { document });
    if (integration.changeDigest !== change.digest) return failed('联调结果与本次交付的代码版本不匹配');
    const { plan, results } = integration;
    readVersion(ctx.root, plan);
    const deliveryDir = path.join(ctx.root, 'workflow-run', 'runs', ctx.runId, 'artifacts', ctx.visitId);
    const link = path.relative(deliveryDir, path.resolve(ctx.root, plan.path)).split(path.sep).map(encodeURIComponent).join('/');
    const lines = plan.scenarios.map(s => {
      const row = results.find(r => r.scenarioId === s.id);
      const contracts = plan.changes.filter(c => s.changeIds.includes(c.id)).map(c => c.id + ' ' + c.interface + ' ' + c.change).join('、');
      const result = row.result === 'passed' ? '已验证，' + row.evidence : '待对方联调，' + row.reason;
      return '- ' + s.audience + '（' + s.id + '，' + contracts + '） ' + s.action + ' → ' + s.expected + '。' + result;
    });
    const body = [document.text, '## 联调', '[联调方案](' + link + ')', lines.join('\n')].join('\n\n');
    return publish.run(ctx, { document: { text: body } });
  },
};
