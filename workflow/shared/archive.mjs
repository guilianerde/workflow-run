import { isDeepStrictEqual } from 'node:util';
import { hash } from '../lib/code-snapshot.mjs';
import { uniqueRequirement } from '../lib/requirement-read.mjs';
import { failed, ok } from './modules.mjs';

// 图运行管理业务进度。正式归档用同一轮次、草稿摘要和操作号恢复，不能接管其他运行。
export async function archiveVersion({ root, runId, visitId }, {
  kind, branch, dir, text, check, scope, summary, context, prepare,
}) {
  const { req } = uniqueRequirement(root, branch);
  if (req?.dir !== dir) return failed('需求绑定已变化，请核对原需求后重试');
  const visitKey = kind === 'review' ? 'reviewVisit' : 'visitId';
  const draftDigest = hash(text);
  const pending = req.meta.pending_finalization;
  if (pending && (pending.kind !== kind || pending.run.context?.flowId !== runId ||
    pending.run.context[visitKey] !== visitId || pending.run.context.draftDigest !== draftDigest)) {
    return failed('有其他产物正在收尾，先核对运行 ' + pending.run_id);
  }
  const problem = await check(pending);
  if (problem) return problem;
  const { createWorkflow } = await import('../core/index.mjs');
  const { createSkillDocumentPolicy } = await import('../integrations/skill-document-policy.mjs');
  const api = createWorkflow({ root, documentPolicy: createSkillDocumentPolicy(root) });
  let run = Object.values(req.meta.runs ?? {}).findLast(r => r.branch === branch && r.kind === kind &&
    r.context?.flowId === runId && (r.status !== 'completed' || r.context[visitKey] === visitId));
  if (!run) {
    ({ run } = api.artifacts.begin({ branch, kind, dir, flowId: runId, ...(scope && { scope, summary }) }));
  }
  if (run.context?.flowId !== runId || run.status === 'cancelled') return failed('请先核对原归档运行 ' + run.id);
  const id = run.id;
  if (pending) {
    ({ run } = api.artifacts.resume({ branch, id, expectedRevision: pending.run.revision, operationId: pending.id }));
  } else if (run.context[visitKey] !== visitId) {
    if (scope && !isDeepStrictEqual(run.scope, scope)) {
      ({ run } = api.runs.save({ branch, id, expectedRevision: run.revision, input: { scope } }));
    }
    const evidence = prepare?.(api, id);
    if (evidence?.status === 'failed') return evidence;
    ({ run } = api.artifacts.finalize({ branch, id, expectedRevision: run.revision, kind, text, ...evidence,
      input: { context: { ...context, [visitKey]: visitId, draftDigest } } }));
  }
  if (run.context.draftDigest !== draftDigest) return failed('已归档草稿与本轮不一致');
  if (run.status !== 'completed') api.runs.complete({ branch, id, expectedRevision: run.revision });
  const artifact = run.artifacts[kind];
  return ok({ [kind === 'review' ? 'report' : 'artifact']: {
    path: artifact.path, digest: artifact.hash, version: artifact.version, previous: artifact.previous,
  } });
}
