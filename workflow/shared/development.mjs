import { defineStep, defineNode } from '../core/api.mjs';
import { T, ok, failed, accept, wait, optional, publishDocument, recordChange, verification, hostTask, staleChange } from './modules.mjs';
import { changedDocument, risksAccepted, staleDocument } from './evidence.mjs';
import { reviewTask } from './review.mjs';

export const step = (id, use, from = {}) => ({ id, use: defineStep(use), from: use.inputs.incoming ? { ...from, incoming: 'run.incoming' } : from });
export const position = (key, use, from) => ({ key, use: defineNode(use), from });
export const forward = (from, to) => ({ id: from + '-ready', from, to });
export const rework = (from, to, when) => ({ id: from + '-revisit-' + to, from, to, on: 'rework', when });
export const inputs = { source: T.source, check: optional(T.command), base: optional(T.text) };
export const fromNode = specs => Object.fromEntries(Object.keys(specs).map(key => [key, 'node.' + key]));

export function implement(id, ports, prompt) {
  return { id, version: 2, goal: '完成本轮实现并取得对应代码快照', inputs: ports, outputs: { change: T.change }, expose: { change: 'snapshot.change' }, steps: [
    { ...step('implement', hostTask(id + '.implement', ports, 'summary', T.text, prompt), fromNode(ports)), guides: ['core.implementation'] },
    step('snapshot', recordChange, { summary: 'implement.summary', base: 'run.input.base', branch: 'run.start.preflight.branch' }),
  ], accept };
}
export function verify(id, isBug, check = verification(id + '.check')) {
  const ports = isBug ? { change: T.change, reproduction: T.reproduction, previous: T.verification } : { change: T.change };
  return { id, version: 2, goal: '执行检查并把结果绑定到本轮代码', inputs: ports, outputs: { verification: T.verification },
    expose: { verification: 'regression.verification' },
    acceptRework: ctx => changed(ctx) || (verificationFailed(ctx) && (!isBug || ctx.evidence.reproductionId === ctx.inputs.reproduction.id)),
    steps: [step('regression', check, { ...fromNode(ports), check: 'run.input.check' })],
    accept: ({ verification: v }, ctx) => ({ pass: v.result === 'passed' && v.changeDigest === ctx.inputs.change.digest, reason: '检查未通过或版本不匹配' }),
  };
}
export const auditInputs = { change: T.change, verification: T.verification };
export function codeReview(prompt, id = 'feature.review') {
  const task = reviewTask(auditInputs, prompt);
  return { ...task, id,
    run(ctx, data) {
      if (data.verification.changeDigest !== data.change.digest) return failed('验证证据与收到的变更不匹配');
      return staleChange(ctx, data.change) ?? task.run(ctx, data);
    },
    resume: (ctx, data, review) => staleChange(ctx, data.change) ?? task.resume(ctx, data, review),
  };
}
export function delivery(integrationResults, publishFeatureDelivery) {
  const includeReview = !integrationResults;
  const integration = includeReview ? {} : { integration: optional(integrationResults) };
  const decision = {
    id: includeReview ? 'bug.choose' : 'feature.choose', version: 2, inputs: { ...auditInputs, review: T.review, ...integration }, outputs: { document: T.document }, reply: T.decision, idempotent: true,
    run(ctx, data) {
      const summary = includeReview ? '向用户展示本版修复摘要、原用例复验结果和审查记录。' : '向用户展示本轮改动、验证结果和审查记录。';
      const scenarios = data.integration ? '附上 integration.plan.path 的方案链接，逐项展示已验证的场景和仍待对接方完成的事项。' : '';
      return staleDocument(ctx.root, data.change) ?? staleChange(ctx, data.change) ?? wait('user', summary + scenarios +
        '请用户选择交付或继续修复，将决定写入 choice（deliver 或 repair）。交付时在 acceptedRisks 中逐项记录用户明确接受的遗留阻塞风险。', data);
    },
    resume(ctx, { change, review, verification: v }, choice) {
      const stale = staleDocument(ctx.root, change) ?? staleChange(ctx, change);
      if (stale) return stale;
      if (v.changeDigest !== change.digest) return failed('交付所依据的代码与验证不匹配');
      if (choice.choice === 'repair') return { status: 'rework', reason: '用户选择修复', evidence: { changeDigest: change.digest, choice: 'repair' } };
      if (!risksAccepted(review, choice)) return failed('仍有未经用户明确接受的阻塞风险');
      const result = v.method === 'manual' ? v.observed + '（' + v.reference + '）' : JSON.stringify(v.command) + ' → ' + v.exitCode;
      const text = ['# 交付说明', change.summary, ...(change.noChangeReason ? ['用户确认无需改动，' + change.noChangeReason] : []),
        '## 验证', result, ...(v.coverage ?? []).map(row => '- ' + row.criterion + ' — ' + row.evidence),
        '代码版本 ' + change.digest, '## 审查', ...review.notes, ...review.blockers].join('\n\n');
      return ok({ document: { text } });
    },
  };
  const reviewRef = includeReview ? 'review.review' : 'node.review';
  return { id: includeReview ? 'bug-delivery' : 'feature-delivery', version: 3, goal: '取得绑定当前版本的交付决定，生成交付说明',
    expose: { delivery: 'publish.artifact' }, acceptRework: ctx => repairChosen(ctx) || changed(ctx) || (!includeReview && changedDocument(ctx)),
    inputs: includeReview ? auditInputs : decision.inputs, outputs: { delivery: T.artifact }, steps: [
      ...(includeReview ? [step('review', codeReview('对照修复摘要检查实际代码差异，用本轮 verification 核对原复现用例是否恢复，并检查同类调用方的覆盖情况。', 'bug.review'), fromNode(auditInputs))] : []),
      step('choose', decision, { ...fromNode(decision.inputs), review: reviewRef }),
      includeReview ? step('publish', publishDocument('delivery'), { document: 'choose.document' }) :
        step('publish', publishFeatureDelivery, { document: 'choose.document', change: 'node.change', integration: 'node.integration' }),
    ], accept };
}
export const verificationFailed = ({ evidence, inputs }) => T.verification.validate(evidence) && evidence.result === 'failed' && evidence.changeDigest === inputs.change.digest;
export const repairChosen = ({ evidence, inputs }) => evidence.choice === 'repair' && evidence.changeDigest === inputs.change.digest;
export const changed = ({ evidence, inputs }) => evidence.result === 'stale' && evidence.changeDigest === inputs.change.digest && typeof evidence.currentDigest === 'string' && evidence.currentDigest !== inputs.change.digest;
