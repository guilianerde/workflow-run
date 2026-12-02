import { projectPreflight } from './preflight.mjs';
import { devQ } from './devq.mjs';
import { integrationPlan } from './integration-plan.mjs';
import { integrationFailed, integrationResults, publishFeatureDelivery, verifyIntegration } from './integration-verification.mjs';
import { hash } from '../lib/code-snapshot.mjs';
import {
  T, optional, ok, failed, wait, accept, hostTask, queryKnowledge, glossary, rulesService,
  wiki, understand, loadRules, reviewDraft, confirmDocument, publishDocument, recordChange, verification, staleChange,
} from './modules.mjs';

const step = (id, use, from = {}) => ({ id, use, from });
const position = (key, use, from, expose) => ({ key, use, from, expose });
const forward = (from, to) => ({ id: from + '-ready', from, to });
const rework = (from, to, when) => ({ id: from + '-revisit-' + to, from, to, on: 'rework', when });
const inputs = { source: T.source, check: optional(T.command), base: optional(T.text) };
const fromNode = specs => Object.fromEntries(Object.keys(specs).map(key => [key, 'node.' + key]));

const intake = {
  id: 'requirement-intake', goal: '列出需求要点、初版验收标准和待确认项',
  inputs: { source: T.source }, outputs: { draft: T.draft, review: T.review },
  shared: [{ id: 'glossary', use: glossary }],
  steps: [
    { ...step('wiki', wiki, { source: 'node.source' }), order: 10, when: ({ source }) => !source.text?.trim() && !!source.wikiUrl?.trim() },
    { ...step('understand', understand, { source: 'node.source', prd: 'wiki.prd' }), order: 20, uses: ['core.knowledge', 'node.glossary'] },
    { ...step('rules', loadRules), order: 30, uses: ['workflow.reviewRules'] },
    { ...step('review', reviewDraft, { draft: 'understand.draft', rules: 'rules.rules' }), order: 40, after: ['understand'] },
  ],
  accept: ({ draft, review }) => draft.criteria.length && !review.blockers.length ? { pass: true } : { pass: false, reason: '需要初版验收标准，并解决需求初审阻塞项' },
};
const scenarioInputs = { draft: T.draft, progress: optional(T.progress) };
const scenarios = {
  id: 'business-scenarios', goal: '核对业务场景并记录调研依据', inputs: scenarioInputs, outputs: { progress: T.progress },
  steps: [step('investigate', hostTask('scenario.investigate', scenarioInputs, 'progress', T.progress,
    '核对本批场景和现状，返回累计已核对项 checked、真实来源 sources 和剩余场景数 remaining。'), fromNode(scenarioInputs))],
  accept({ progress }, ctx) {
    if (!progress.checked.length || (ctx.inputs.progress && progress.remaining >= ctx.inputs.progress.remaining)) {
      return { pass: false, reason: '本批须有已核对的场景，且剩余数须减少' };
    }
    return { pass: true };
  },
};
function approvedDocument(id, goal, ports) {
  return { id, goal, inputs: ports, outputs: { artifact: T.artifact },
    steps: [
      step('write', hostTask(id + '.draft', ports, 'document', T.document, goal + '，返回含 Markdown 正文 text 的文档。'), fromNode(ports)),
      step('confirm', confirmDocument(id + '.confirm'), { document: 'write.document' }),
      step('publish', publishDocument(id), { document: 'confirm.document' }),
    ], accept,
  };
}
function implement(id, ports) {
  return { id, goal: '完成本轮实现并取得对应代码快照', inputs: ports, outputs: { change: T.change }, steps: [
    step('implement', hostTask(id + '.implement', ports, 'summary', T.text, '执行本轮代码修改，返回实际改动摘要。返工时结合入边上的原因和证据。'), fromNode(ports)),
    step('snapshot', recordChange, { summary: 'implement.summary' }),
  ], accept };
}
function verify(id, isBug) {
  const ports = isBug ? { change: T.change, reproduction: T.reproduction, previous: T.verification } : { change: T.change };
  return { id, goal: '执行检查并把结果绑定到本轮代码', inputs: ports, outputs: { verification: T.verification },
    steps: [step('regression', verification(id + '.check'), fromNode(ports))],
    accept: ({ verification: v }, ctx) => ({ pass: v.result === 'passed' && v.changeDigest === ctx.inputs.change.digest, reason: '检查未通过或版本不匹配' }),
  };
}
const featureRegression = verify('feature-verification', false);
const featureVerification = {
  ...featureRegression, inputs: { ...featureRegression.inputs, integrationPlan: optional(T.artifact) },
  outputs: { ...featureRegression.outputs, integration: optional(integrationResults) },
  steps: [...featureRegression.steps, { ...step('verifyIntegration', verifyIntegration, {
    change: 'node.change', integrationPlan: 'node.integrationPlan', verification: 'regression.verification',
  }), when: ({ integrationPlan }) => !!integrationPlan }],
  accept(outputs, ctx) {
    const regression = featureRegression.accept(outputs, ctx);
    if (!regression.pass) return regression;
    const { integrationPlan, change } = ctx.inputs;
    const report = outputs.integration;
    return { pass: integrationPlan ? report?.plan.path === integrationPlan.path && report.plan.digest === integrationPlan.digest &&
      report.changeDigest === change.digest : !report,
      reason: '需逐项记录本轮联调方案在本版代码上的验证结果' };
  },
};
const auditInputs = { change: T.change, verification: T.verification };
const audit = {
  id: 'code.review', inputs: auditInputs, outputs: { review: T.review }, reply: T.review, idempotent: true,
  run(ctx, data) {
    if (data.verification.changeDigest !== data.change.digest) return failed('验证证据与收到的变更不匹配');
    return staleChange(ctx, data.change) ?? wait('host', '审查本轮真实变更和测试覆盖，返回 blockers 和 notes；记录审查依据和未覆盖项。', data);
  },
  resume: (ctx, data, review) => staleChange(ctx, data.change) ?? ok({ review }),
};
const auditNode = { id: 'code-review', goal: '取得本轮代码的独立审查结论', inputs: auditInputs,
  outputs: { review: T.review }, steps: [step('review', audit, fromNode(auditInputs))], accept };

function delivery(includeReview) {
  const integration = includeReview ? {} : { integration: optional(integrationResults) };
  const decision = {
    id: 'delivery.choose', inputs: { ...auditInputs, review: T.review, ...integration }, outputs: { document: T.document }, reply: T.decision, idempotent: true,
    run: (ctx, data) => staleChange(ctx, data.change) ?? wait('user', '选择 deliver 或 repair。交付时在 acceptedRisks 中逐项明确接受遗留阻塞风险。', data),
    resume(ctx, { change, review, verification: v }, choice) {
      const stale = staleChange(ctx, change);
      if (stale) return stale;
      if (v.changeDigest !== change.digest) return failed('交付所依据的代码与验证不匹配');
      if (choice.choice === 'repair') return { status: 'rework', reason: '用户选择修复', evidence: { changeDigest: change.digest, choice: 'repair' } };
      if (review.blockers.some(risk => !choice.acceptedRisks?.includes(risk))) return failed('仍有未经用户明确接受的阻塞风险');
      const result = v.method === 'manual' ? v.observed + '（' + v.reference + '）' : JSON.stringify(v.command) + ' → ' + v.exitCode;
      const text = ['# 交付说明', change.summary, '## 验证', result,
        '代码版本 ' + change.digest, '## 审查', ...review.notes, ...review.blockers].join('\n\n');
      return ok({ document: { text } });
    },
  };
  const reviewRef = includeReview ? 'review.review' : 'node.review';
  return { id: includeReview ? 'bug-delivery' : 'feature-delivery', goal: '取得绑定当前版本的交付决定，生成交付说明',
    inputs: includeReview ? auditInputs : decision.inputs, outputs: { delivery: T.artifact }, steps: [
      ...(includeReview ? [step('review', audit, fromNode(auditInputs))] : []),
      step('choose', decision, { ...fromNode(decision.inputs), review: reviewRef }),
      includeReview ? step('publish', publishDocument('delivery'), { document: 'choose.document' }) :
        step('publish', publishFeatureDelivery, { document: 'choose.document', change: 'node.change', integration: 'node.integration' }),
    ], accept };
}
const draftChanged = ({ evidence, steps }) => evidence.confirmed === false && !!steps.write?.document && hash(steps.write.document.text) === evidence.digest;
const verificationFailed = ({ evidence, inputs }) => T.verification.validate(evidence) && evidence.result === 'failed' && evidence.changeDigest === inputs.change.digest;
const repairChosen = ({ evidence, inputs }) => evidence.choice === 'repair' && evidence.changeDigest === inputs.change.digest;
const changed = ({ evidence, inputs }) => evidence.result === 'stale' && evidence.changeDigest === inputs.change.digest && typeof evidence.currentDigest === 'string' && evidence.currentDigest !== inputs.change.digest;

export const feature = {
  id: 'feature', entry: 'F1', inputs, hooks: [projectPreflight(['docnexus'])], shared: [{ id: 'reviewRules', use: rulesService }],
  nodes: [
    position('F1', intake, { source: 'run.input.source' }, { draft: 'understand.draft', review: 'review.review' }),
    position('F2', scenarios, { draft: 'F1.draft' }, { progress: 'investigate.progress' }),
    position('F3', approvedDocument('requirement', '确定需求基线与验收标准', { draft: T.draft, progress: T.progress }),
      { draft: 'F1.draft', progress: 'F2.progress' }, { artifact: 'publish.artifact' }),
    position('F4', approvedDocument('plan', '制定并确认实施与验证方案', { requirement: T.artifact }),
      { requirement: 'F3.artifact' }, { artifact: 'publish.artifact' }),
    position('F4A', integrationPlan, { plan: 'F4.artifact', requirement: 'F3.artifact' },
      { impact: 'assessImpact.impact', outcome: 'savePlan.outcome', artifact: 'savePlan.artifact' }),
    position('F5', implement('feature-change', { plan: T.artifact, integrationPlan: optional(T.artifact) }),
      { plan: 'F4.artifact', integrationPlan: 'F4A.artifact' }, { change: 'snapshot.change' }),
    position('F6', featureVerification, { change: 'F5.change', integrationPlan: 'F4A.artifact' },
      { verification: 'regression.verification', integration: 'verifyIntegration.integration' }),
    position('F7', auditNode, { change: 'F5.change', verification: 'F6.verification' }, { review: 'review.review' }),
    position('F8', delivery(false), { change: 'F5.change', verification: 'F6.verification', review: 'F7.review', integration: 'F6.integration' },
      { delivery: 'publish.artifact' }),
  ],
  transitions: [
    forward('F1', 'F2'),
    { id: 'more-scenarios', from: 'F2', to: 'F2', when: ({ outputs }) => outputs.progress.remaining > 0, bind: { progress: 'F2.progress' } },
    { id: 'scenarios-complete', from: 'F2', to: 'F3', when: ({ outputs }) => outputs.progress.remaining === 0 },
    forward('F3', 'F4'), rework('F3', 'F2', draftChanged), forward('F4', 'F4A'), rework('F4', 'F4', draftChanged),
    forward('F4A', 'F5'), rework('F4A', 'F4', ({ evidence, inputs }) => evidence.kind === 'contract-conflict' &&
      evidence.plan?.digest === inputs.plan.digest && T.text.validate(evidence.detail)),
    forward('F5', 'F6'), forward('F6', 'F7'), rework('F6', 'F5', ctx => verificationFailed(ctx) || changed(ctx) || integrationFailed(ctx)), forward('F7', 'F8'),
    rework('F7', 'F5', changed), forward('F8', '$end'), rework('F8', 'F5', ctx => repairChosen(ctx) || changed(ctx)),
  ],
};

const reproduce = {
  id: 'bug-reproduction', goal: '取得故障现象和可重跑的失败证据', inputs: { source: T.source },
  outputs: { reproduction: T.reproduction, verification: T.verification }, steps: [
    step('case', hostTask('bug.describe', { source: T.source }, 'reproduction', T.reproduction,
      '记录复现用例 id、预期 expected、实际 actual 和可复现步骤 steps。需要人工观测的用例填写 method: manual。'), { source: 'node.source' }),
    step('reproduce', verification('bug.reproduce', { reproduce: true }), { reproduction: 'case.reproduction' }),
  ], accept: ({ verification: v }) => ({ pass: v.result === 'failed', reason: '需要观察到失败证据' }),
};
const cause = { id: 'bug-cause', goal: '定位根因、影响范围及证据', inputs: { reproduction: T.reproduction, verification: T.verification },
  outputs: { cause: T.cause }, steps: [step('diagnose', hostTask('bug.diagnose', { reproduction: T.reproduction, verification: T.verification }, 'cause', T.cause,
    '定位原问题并核对同类风险，返回 cause、evidence、scope。'), { reproduction: 'node.reproduction', verification: 'node.verification' })], accept };
export const bug = {
  id: 'bug', entry: 'B1', inputs, hooks: [projectPreflight(['docnexus'])],
  nodes: [
    position('B1', reproduce, { source: 'run.input.source' }, { reproduction: 'case.reproduction', verification: 'reproduce.verification' }),
    position('B2', cause, { reproduction: 'B1.reproduction', verification: 'B1.verification' }, { cause: 'diagnose.cause' }),
    position('B3', implement('bug-change', { cause: T.cause }), { cause: 'B2.cause' }, { change: 'snapshot.change' }),
    position('B4', verify('bug-verification', true), { change: 'B3.change', reproduction: 'B1.reproduction', previous: 'B1.verification' }, { verification: 'regression.verification' }),
    position('B5', delivery(true), { change: 'B3.change', verification: 'B4.verification' }, { delivery: 'publish.artifact' }),
  ],
  transitions: [
    forward('B1', 'B2'), forward('B2', 'B3'), forward('B3', 'B4'), forward('B4', 'B5'),
    rework('B4', 'B3', ctx => changed(ctx) || (verificationFailed(ctx) && ctx.evidence.reproductionId === ctx.inputs.reproduction.id)),
    forward('B5', '$end'), rework('B5', 'B3', ctx => repairChosen(ctx) || changed(ctx)),
  ],
};
const hook = id => ({ id, inputs: {}, outputs: {}, idempotent: true, run: () => ok({}) });
export const builtins = {
  version: 1, workflows: [feature, bug, devQ], shared: [{ id: 'knowledge', use: queryKnowledge }],
  hooks: [
    { id: 'entryLog', on: 'node.enter', order: 0, use: hook('node.log-entry') },
  ],
};
