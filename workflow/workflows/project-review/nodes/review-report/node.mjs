import { reviewEvidence, matchesEvidence } from '../../evidence.mjs';
import { defineNode } from '../../../../core/api.mjs';
import { archiveVersion } from '../../../../shared/archive.mjs';
import { codeSnapshot } from '../../../../lib/code-snapshot.mjs';
import { parseBranch } from '../../../../lib/artifact-model.mjs';
import { T, accept, failed, ok, wait } from '../../../../shared/modules.mjs';

import { basis, comparison, findings } from '../../contracts.mjs';
import { fromNode } from '../../node-factory.mjs';

function archive(ctx, { basis, comparison, findings, document: { text } }) {
  const { snapshot, dir, depth } = basis;
  const { branch, scope, digest } = snapshot;
  return archiveVersion(ctx, { kind: 'review', branch, dir, text, scope, summary: basis.task,
    check(pending) {
      if (codeSnapshot(ctx.root, snapshot).digest === digest) return;
      if (pending) return failed('收尾期间代码变化，请先核对或中止原收尾 ' + pending.run_id);
      return { status: 'rework', reason: '代码或基线已变化，重新审查', evidence: { stale: digest } };
    },
    prepare(api, id) {
      const { packet } = api.reviews.prepare({ branch, id, depth });
      if (packet.snapshot.digest !== digest) return failed('审查快照已变化，请重新核对范围');
      const { reviewed, uncovered } = comparison;
      return { packet, result: { run_id: id, code: digest, inputs: packet.inputs, coverage: { reviewed, uncovered },
        findings: findings.filter(f => f.verification !== 'excluded'), exclusions: findings.filter(f => f.verification === 'excluded') } };
    },
  });
}

const draft = {
  id: 'review.draft', version: 2, inputs: { basis, background: T.text, comparison, review: T.review, impact: T.text, findings },
  outputs: { document: T.document }, reply: T.document, idempotent: true,
  run: (_ctx, data) => wait('host', '按本步指引与报告模板起草，' +
    '以 findings 的复核结果为准，列明未覆盖文件。将 requiredEvidence 原样附在正文末尾，完成自检后返回 {text}。', { ...data, requiredEvidence: reviewEvidence(data) }),
  async resume({ root }, data, document) {
    const { basis } = data;
    if (!matchesEvidence(document.text, data)) return failed('报告必须保留本轮复核状态和未覆盖证据，请重试 draft');
    if (parseBranch(document.text) !== basis.snapshot.branch) return failed('草稿元信息的分支必须与运行分支一致');
    const { createSkillDocumentPolicy } = await import('../../../../integrations/skill-document-policy.mjs');
    const lint = createSkillDocumentPolicy(root).validate({ kind: 'review', text: document.text });
    return lint.ok ? ok({ document }) : failed('草稿自检失败：' + lint.errors.join('、'));
  },
};
const publish = {
  id: 'review.publish', version: 2, writes: true, inputs: { basis, comparison, findings, document: T.document },
  outputs: { report: T.artifact }, idempotent: true, run: archive,
};

export const reportNode = defineNode({ id: 'review-report', version: 3, goal: '发布正式审查报告', inputs: draft.inputs, outputs: publish.outputs, accept,
  expose: { report: 'publish.report' },
  acceptRework: ({ inputs, evidence }) => evidence.stale === inputs.basis.snapshot.digest,
  steps: [
    { id: 'draft', use: draft, guides: ['workflow.report'], from: fromNode(draft.inputs) },
    { id: 'publish', use: publish, from: { basis: 'node.basis', comparison: 'node.comparison', findings: 'node.findings', document: 'draft.document' } },
  ] });
