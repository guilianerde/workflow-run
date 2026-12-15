import { guidedNode } from '../../../../shared/style-nodes.mjs';
import { T, hostTask } from '../../../../shared/modules.mjs';

import { basis } from '../../contracts.mjs';
import { reviewNode } from '../../node-factory.mjs';

const understand = hostTask('review.understand', { basis }, 'background', T.text,
  '用 workflow.knowledge 和命名输入 {"query":"改动主题"} 查阅项目约定，核对已有产物，沿实际调用链建立需求对照。返回含依据与未确认项的字符串。');

export const understandNode = reviewNode('understand', '建立需求与代码对照', understand, ['workflow.knowledge']);

export const styled = guidedNode(understandNode, 'understand');
