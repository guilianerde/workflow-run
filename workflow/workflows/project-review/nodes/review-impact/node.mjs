import { T, hostTask } from '../../../../shared/modules.mjs';

import { basis, comparison } from '../../contracts.mjs';
import { reviewNode } from '../../node-factory.mjs';

const impact = hostTask('review.impact', { basis, comparison, review: T.review }, 'impact', T.text,
  '核对入口、调用方、测试、表和配置。只使用本步获准的查询，无法核实的明确标注。返回影响面和依据字符串。');

export const impactNode = reviewNode('impact', '分析影响范围', impact);
