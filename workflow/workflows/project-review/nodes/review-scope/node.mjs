import { incoming } from '../../../../core/api.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { codeSnapshot } from '../../../../lib/code-snapshot.mjs';
import { resolveProfileDir } from '../../../../lib/project.mjs';
import { find } from '../../../../lib/requirement-read.mjs';
import { reviewConfig, scope } from '../../../../lib/review-scope.mjs';
import { T, failed, ok, wait } from '../../../../shared/modules.mjs';

import { selection, basis } from '../../contracts.mjs';
import { reviewNode } from '../../node-factory.mjs';

const select = {
  id: 'review.scope', version: 1, inputs: { task: T.text, branch: { contract: T.text, optional: true }, incoming }, outputs: { basis }, reply: selection, idempotent: true,
  run(ctx, { task, branch, incoming }) {
    if (!branch) return failed('请先切换到目标工作分支');
    const installed = path.resolve(resolveProfileDir(ctx.root).dir, '../project-review/skill.json');
    if (!fs.existsSync(installed)) return failed('请先安装 project-review 后重试');
    const req = find(ctx.root, branch);
    if (!req) return failed('请先在目标工作分支确认并绑定需求，再重试范围选择');
    return { ...wait('host', '核对目标工作分支与基线，范围含工作区。' +
      '返回 base、额外排除的路径模式数组 exclude 和 depth（快审、标准或深审）。不明确时先询问用户。', {
      task, branch, requirement: req.name, base: req.meta.base ?? null, exclude: reviewConfig(ctx.root).exclude, rework: incoming?.reason ?? null,
    }), checkpoint: { dir: req.dir } };
  },
  resume(ctx, { task, branch }, { base, exclude, depth }, checkpoint) {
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

export const selectNode = reviewNode('scope', '确定审查范围与深度', select, [], { branch: 'run.start.preflight.branch' });
