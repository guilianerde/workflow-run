import { defineNode, defineStep, incoming } from '../../../../core/api.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { resolveProfileDir } from '../../../../lib/project.mjs';
import { uniqueRequirement } from '../../../../lib/requirement-read.mjs';
import { reviewConfig, scope } from '../../../../lib/review-scope.mjs';
import { T, accept, failed, ok, optional, wait } from '../../../../shared/modules.mjs';

import { selection, basis } from '../../contracts.mjs';
import { bindingProblem, bindingType } from '../../../../shared/requirement-binding.mjs';

// 仅自动步骤可查询启动分支，宿主选择范围时不能换分支查询。
const lookup = defineStep({
  id: 'review.lookup', version: 1, inputs: { branch: optional(T.text) }, outputs: { binding: bindingType },
  uses: ['core.requirementLookup'], idempotent: true,
  async run(ctx, { branch }) {
    if (!branch) return failed('请先切换到目标工作分支');
    const installed = path.resolve(resolveProfileDir(ctx.root).dir, '../project-review/skill.json');
    if (!fs.existsSync(installed)) return failed('请先安装 project-review 后重试');
    const { binding } = await ctx.call('core.requirementLookup', { branch });
    return bindingProblem(binding, branch) ?? ok({ binding });
  },
});

const select = defineStep({
  id: 'review.scope', version: 3, inputs: { task: T.text, binding: bindingType, incoming },
  outputs: { basis }, reply: selection, idempotent: true, uses: ['core.codeSnapshot'],
  run(ctx, { task, binding, incoming }) {
    return wait('host', '核对目标工作分支与基线，范围含工作区。' +
      '返回 base、额外排除的路径模式数组 exclude 和 depth（快审、标准或深审）。不明确时先询问用户。', {
      task, branch: binding.branch, requirement: binding.name, base: binding.base, exclude: reviewConfig(ctx.root).exclude, rework: incoming?.reason ?? null,
    });
  },
  async resume(ctx, { task, binding }, { base, exclude, depth }) {
    const { branch } = binding;
    const { req } = uniqueRequirement(ctx.root, branch);
    if (!req || req.dir !== binding.dir || req.name !== binding.name || (req.meta.base ?? null) !== binding.base) return failed('请重新核对分支的需求绑定');
    const range = { base, exclude: [...new Set([...reviewConfig(ctx.root).exclude, ...exclude])] };
    const { snapshot } = await ctx.call('core.codeSnapshot', { branch, ...range });
    const files = scope(ctx.root, range);
    if (!files.ok || files.summary.size === '过大') return failed(files.error ?? files.hint);
    const { next, ...reviewScope } = files;
    return ok({ basis: { task, snapshot, scope: reviewScope, depth, dir: req.dir, requirement: req.name } });
  },
});

export const selectNode = defineNode({
  id: 'review-scope', version: 4, goal: '确定审查范围与深度', inputs: { task: T.text }, outputs: { basis }, accept,
  expose: { basis: 'scope.basis' },
  steps: [
    { id: 'lookup', use: lookup, from: { branch: 'run.start.preflight.branch' } },
    { id: 'scope', use: select, guides: ['workflow.scope'], from: { task: 'node.task', binding: 'lookup.binding', incoming: 'run.incoming' } },
  ],
});
