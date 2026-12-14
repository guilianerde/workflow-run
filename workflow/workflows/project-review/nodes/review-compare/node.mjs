import { assertReviewCoverage } from '../../../../lib/run-gates.mjs';
import { T, hostTask, ok } from '../../../../shared/modules.mjs';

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
