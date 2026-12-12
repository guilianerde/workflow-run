import fs from 'node:fs';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { contract } from '../core/assembly.mjs';
import { codeSnapshot, hash } from '../lib/code-snapshot.mjs';
import { parseBranch } from '../lib/artifact-model.mjs';
import { resolveProfileDir } from '../lib/project.mjs';
import { find } from '../lib/requirement-read.mjs';
import { reviewConfig, scope } from '../lib/review-scope.mjs';
import { assertReviewCoverage, assertReviewFindings } from '../lib/run-gates.mjs';
import { projectPreflight } from './preflight.mjs';
import { T, accept, failed, hostTask, ok, queryKnowledge, wait } from './modules.mjs';

const strings = v => Array.isArray(v) && v.every(T.text.validate);
const selection = contract('review-selection', v => T.text.validate(v?.base) && strings(v.exclude) && ['快审', '标准', '深审'].includes(v.depth));
const basis = contract('review-basis', v => !!v?.snapshot?.digest && v.scope?.ok === true && T.text.validate(v.dir));
const comparison = contract('review-comparison', v => strings(v?.reviewed) && strings(v.uncovered) && T.text.validate(v.summary));
const findings = contract('review-findings', v => {
  if (!Array.isArray(v)) return false;
  try { assertReviewFindings(v); return true; } catch { return false; }
});

// 独立清单检查与开发过程的审查共用审查要求及结果端口。开发流程另行核对验证证据。
export function reviewTask(inputs, prompt) {
  return hostTask('code.review', inputs, 'review', T.review, prompt +
    ' 只报有实际后果的问题，引用文件、行号和触发条件。返回两个字符串数组，blockers 列影响交付的问题，notes 写审查依据、未覆盖和未验证项。');
}

const select = {
  id: 'review.scope', inputs: { task: T.text }, outputs: { basis }, reply: selection, idempotent: true,
  run(ctx, data) {
    const branch = ctx.startup.preflight.branch;
    if (!branch) return failed('请先切换到目标工作分支');
    const installed = path.resolve(resolveProfileDir(ctx.root).dir, '../project-review/skill.json');
    if (!fs.existsSync(installed)) return failed('请先安装 project-review 后重试');
    const req = find(ctx.root, branch);
    if (!req) return failed('请先在目标工作分支确认并绑定需求，再重试范围选择');
    return { ...wait('host', '按 project-review/references/review-method.md 第 1 步核对目标工作分支与基线，范围含工作区。' +
      '返回 base、额外排除的路径模式数组 exclude 和 depth（快审、标准或深审）。不明确时先询问用户。', {
      ...data, branch, requirement: req.name, base: req.meta.base ?? null, exclude: reviewConfig(ctx.root).exclude, rework: ctx.incoming?.reason ?? null,
    }), checkpoint: { dir: req.dir } };
  },
  resume(ctx, { task }, { base, exclude, depth }, checkpoint) {
    const branch = ctx.startup.preflight.branch;
    const req = find(ctx.root, branch);
    if (req?.dir !== checkpoint.dir) return failed('请重新核对分支的需求绑定');
    const range = { base, exclude: [...new Set([...reviewConfig(ctx.root).exclude, ...exclude])] };
    const snapshot = codeSnapshot(ctx.root, { branch, scope: range });
    const files = scope(ctx.root, range);
    if (!files.ok || files.summary.size === '过大') return failed(files.error ?? files.hint);
    const { next, ...reviewScope } = files;
    return ok({ basis: { task, snapshot, scope: reviewScope, depth, dir: req.dir, requirement: req.name } });
  },
};

const reviewKnowledge = {
  ...queryKnowledge, id: 'project-review.knowledge',
  async run({ root }, { query }) {
    const { knowledge } = await import('../scripts/knowledge.mjs');
    const result = knowledge(root, 'project-review', { query });
    return result.ok ? ok({ documents: result }) : failed(result.message ?? result.error);
  },
};
const understand = hostTask('review.understand', { basis }, 'background', T.text,
  '按 project-review/references/review-method.md 第 2 步用 workflow.knowledge 和命名输入 {"query":"改动主题"} 查阅项目约定，核对已有产物，沿实际调用链建立需求对照。返回含依据与未确认项的字符串。');
const compare = {
  ...hostTask('review.compare', { basis, background: T.text }, 'comparison', comparison,
    '按 project-review/references/diff-strategy.md 及 review-method.md 第 3 步精读 scope.batches。返回差异摘要 summary，' +
    '把 scope.review 每个路径恰好登记一次到 reviewed 或 uncovered 数组。'),
  resume(_ctx, { basis }, comparison) {
    assertReviewCoverage(basis.scope, comparison);
    return ok({ comparison });
  },
};
const checklist = reviewTask({ basis, background: T.text, comparison },
  '按 project-review/references/review-method.md 第 4 步，使用 review-scope.mjs rules 对已读文件逐项检查，沿用相同基线和排除项。');
const impact = hostTask('review.impact', { basis, comparison, review: T.review }, 'impact', T.text,
  '按 project-review/references/review-method.md 第 5 步核对入口、调用方、测试、表和配置。只使用本步获准的查询，无法核实的明确标注。返回影响面和依据字符串。');
const verify = hostTask('review.verify', { basis, review: T.review, impact: T.text }, 'findings', findings,
  '按 project-review/references/verification.md 用 locate.mjs 定位并复核，严重问题按用户选择处理，未复核标 pending。' +
  '返回数组（零发现为 []），每项含唯一 id、severity（CRITICAL/HIGH/MEDIUM/LOW）、verification（confirmed/pending）、' +
  'scope（in_scope/outside）、file、正整数 line 与 summary。');

// 图运行持有 R1–R7 的进度。仅在发布时接入需求归档，复用正式报告的模板、快照与版本检查。
async function archive(ctx, { basis, comparison, findings, document: { text } }) {
  const { root, runId, visitId } = ctx;
  const { snapshot, dir, depth } = basis;
  const { branch } = snapshot;
  const req = find(root, branch);
  if (req?.dir !== dir) return failed('审查需求绑定已变化，请核对原需求后重试');
  const draftDigest = hash(text);
  const pending = req.meta.pending_finalization;
  if (pending && (pending.run.context?.flowId !== runId || pending.run.context.reviewVisit !== visitId || pending.run.context.draftDigest !== draftDigest)) {
    return failed('有其他产物正在收尾，先核对运行 ' + pending.run_id);
  }
  const current = codeSnapshot(root, snapshot);
  if (pending && current.digest !== snapshot.digest) return failed('收尾期间代码变化，请先核对或中止原收尾 ' + pending.run_id);
  if (current.digest !== snapshot.digest) return { status: 'rework', reason: '代码或基线已变化，重新审查', evidence: { stale: snapshot.digest } };
  const { createWorkflow } = await import('../core/index.mjs');
  const { createSkillDocumentPolicy } = await import('../integrations/skill-document-policy.mjs');
  const documentPolicy = createSkillDocumentPolicy(root);
  const api = createWorkflow({ root, documentPolicy });
  const runs = Object.values(req.meta.runs ?? {});
  let run = runs.findLast(r => r.kind === 'review' && r.branch === branch && r.context?.flowId === runId &&
    (r.status !== 'completed' || r.context.reviewVisit === visitId));
  if (!run) {
    const steps = Object.fromEntries(nodes.slice(0, -1).map(({ key }) => [key, { status: 'completed' }]));
    ({ run } = api.runs.start({ branch, kind: 'review', dir, input: {
      stage: 'R7', steps, scope: snapshot.scope, context: { flowId: runId, summary: ctx.runInputs.task },
    } }));
  }
  if (run.context?.flowId !== runId || run.status === 'cancelled') return failed('存在其他审查或已取消的归档记录，请先核对原运行 ' + run.id);
  const id = run.id;
  if (pending) {
    ({ run } = api.artifacts.resume({ branch, id, expectedRevision: pending.run.revision, operationId: pending.id }));
  } else if (run.context.reviewVisit !== visitId) {
    if (!isDeepStrictEqual(run.scope, snapshot.scope)) {
      ({ run } = api.runs.save({ branch, id, expectedRevision: run.revision, input: { stage: 'R7', scope: snapshot.scope } }));
    }
    const { packet } = api.reviews.prepare({ branch, id, depth });
    if (packet.snapshot.digest !== snapshot.digest) return failed('审查快照已变化，请重新核对范围');
    const { reviewed, uncovered } = comparison;
    const result = { run_id: id, code: snapshot.digest, inputs: packet.inputs, findings, coverage: { reviewed, uncovered } };
    ({ run } = api.artifacts.finalize({ branch, id, expectedRevision: run.revision, kind: 'review', text, packet, result,
      input: { steps: { R7: { status: 'completed' } }, context: { reviewVisit: visitId, draftDigest } } }));
  }
  if (run.context.draftDigest !== draftDigest) return failed('本轮已归档的报告与草稿不同，请核对归档版本');
  if (run.status !== 'completed') api.runs.complete({ branch, id, expectedRevision: run.revision });
  const report = run.artifacts.review;
  return ok({ report: { path: report.path, digest: report.hash, previous: report.previous, version: report.version } });
}

const draft = {
  id: 'review.draft', inputs: { basis, background: T.text, comparison, review: T.review, impact: T.text, findings },
  outputs: { document: T.document }, reply: T.document, idempotent: true,
  run: (_ctx, data) => wait('host', '按 project-review/references/reporting.md 的「独立正式报告」与报告模板起草，' +
    '以 findings 的复核结果为准，列明未覆盖文件。完成事实自检后返回含 Markdown 正文 text 的对象，由运行器归档。', data),
  async resume({ root }, { basis }, document) {
    if (parseBranch(document.text) !== basis.snapshot.branch) return failed('草稿元信息的分支必须与运行分支一致');
    const { createSkillDocumentPolicy } = await import('../integrations/skill-document-policy.mjs');
    const lint = createSkillDocumentPolicy(root).validate({ kind: 'review', text: document.text });
    return lint.ok ? ok({ document }) : failed('草稿自检失败：' + lint.errors.join('、'));
  },
};
const publish = {
  id: 'review.publish', inputs: { basis, comparison, findings, document: T.document },
  outputs: { report: T.artifact }, idempotent: true, run: archive,
};

const fromNode = ports => Object.fromEntries(Object.keys(ports).map(k => [k, 'node.' + k]));
function position(key, goal, use, from, uses = []) {
  const id = use.id.split('.')[1];
  return { key, from, expose: Object.fromEntries(Object.keys(use.outputs).map(k => [k, id + '.' + k])),
    use: { id: 'review-' + id, goal, inputs: use.inputs, outputs: use.outputs, accept,
      steps: [{ id, use, uses, from: fromNode(use.inputs) }] } };
}
const nodes = [
  position('R1', '确定审查范围与深度', select, { task: 'run.input.task' }),
  position('R2', '建立需求与代码对照', understand, { basis: 'R1.basis' }, ['workflow.knowledge']),
  position('R3', '分批精读差异', compare, { basis: 'R1.basis', background: 'R2.background' }),
  position('R4', '逐项检查代码', checklist, { basis: 'R1.basis', background: 'R2.background', comparison: 'R3.comparison' }),
  position('R5', '分析影响范围', impact, { basis: 'R1.basis', comparison: 'R3.comparison', review: 'R4.review' }),
  position('R6', '复核发现', verify, { basis: 'R1.basis', review: 'R4.review', impact: 'R5.impact' }),
  { key: 'R7', from: { basis: 'R1.basis', background: 'R2.background', comparison: 'R3.comparison',
    review: 'R4.review', impact: 'R5.impact', findings: 'R6.findings' }, expose: { report: 'publish.report' },
    use: { id: 'review-report', goal: '发布正式审查报告', inputs: draft.inputs, outputs: publish.outputs, accept,
      steps: [
        { id: 'draft', use: draft, from: fromNode(draft.inputs) },
        { id: 'publish', use: publish, from: { basis: 'node.basis', comparison: 'node.comparison', findings: 'node.findings', document: 'draft.document' } },
      ] } },
];
export const projectReview = {
  id: 'project-review', entry: 'R1', inputs: { task: T.text }, hooks: [projectPreflight(['docnexus'])], nodes,
  shared: [{ id: 'knowledge', use: reviewKnowledge }],
  transitions: [
    ...nodes.map(({ key }, i) => ({ id: key + '-ready', from: key, to: nodes[i + 1]?.key ?? '$end' })),
    { id: 'review-changed', from: 'R7', to: 'R1', on: 'rework', when: ({ inputs, evidence }) => evidence.stale === inputs.basis.snapshot.digest },
  ],
};
