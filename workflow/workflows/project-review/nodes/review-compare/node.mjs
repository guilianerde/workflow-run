import { defineNode, defineStep } from '../../../../core/api.mjs';
import { currentStyle, inspectStyle } from '../../../../shared/style-nodes.mjs';
import { styleReport } from '../../../../shared/style-report.mjs';
import { assertReviewCoverage } from '../../../../lib/run-gates.mjs';
import { T, failed, hostTask, ok } from '../../../../shared/modules.mjs';

import { basis, comparison } from '../../contracts.mjs';
import { reviewNode } from '../../node-factory.mjs';

const compare = {
  ...hostTask('review.compare', { basis, background: T.text }, 'comparison', comparison,
    '按分批策略精读 scope.batches。返回差异摘要 summary，' +
    '把 scope.review 每个路径恰好登记一次到 reviewed 或 uncovered 数组。'),
  resume(_ctx, { basis }, comparison) {
    assertReviewCoverage(basis.scope, comparison);
    return ok({ comparison });
  },
};

export const compareNode = reviewNode('compare', '分批精读差异', compare);

// 审查只记录发现，保留原范围、逐项复核和报告验收。
const style = defineStep({
  id: 'style.review', version: 1, uses: ['core.codeStyleCheck'], idempotent: true,
  inputs: { basis }, outputs: { report: styleReport },
  run: (ctx, { basis }) => inspectStyle(ctx, basis.snapshot, 'review', basis.scope.review.map(file => file.path)),
});
const read = defineStep({
  ...hostTask('review.compare-with-style', { basis, background: T.text, style: styleReport }, 'comparison', comparison,
    compare.prompt + ' 核对 style 中的程序检查结果，保留需要复核的风格问题。'),
  resume(ctx, data, reply) {
    if (!currentStyle(ctx.root, data.style, data.basis.snapshot.digest)) return failed('审查期间规范发生变化，请重新核对版本');
    const result = compare.resume(ctx, data, reply);
    return ok({ comparison: { ...result.outputs.comparison, style: data.style } });
  },
});
export const styled = defineNode({
  ...compareNode, id: 'review-compare-with-style',
  steps: [
    { id: 'styleCheck', use: style, from: { basis: 'node.basis' } },
    { ...compareNode.steps[0], use: read, from: { ...compareNode.steps[0].from, style: 'styleCheck.report' } },
  ],
  accept: ({ comparison }, { inputs }) => ({ pass: comparison.style?.changeDigest === inputs.basis.snapshot.digest }),
});
