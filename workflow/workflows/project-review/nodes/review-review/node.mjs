import { candidates } from '../../evidence.mjs';
import { reviewTask } from '../../../../shared/review.mjs';
import { T } from '../../../../shared/modules.mjs';

import { basis, comparison } from '../../contracts.mjs';
import { reviewNode } from '../../node-factory.mjs';

const task = reviewTask({ basis, background: T.text, comparison },
  '使用 review-scope.mjs rules 对已读文件逐项检查，沿用相同基线和排除项。');

const checklist = { ...task, version: 2,
  resume(_ctx, _inputs, review) {
    return { status: 'ok', outputs: { review: { ...review, candidates: candidates(review.blockers) } } };
  },
};

export const checklistNode = reviewNode('review', '逐项检查代码', checklist);
