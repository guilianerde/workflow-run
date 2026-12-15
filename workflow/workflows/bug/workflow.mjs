import { guidedNode, styleFlow } from '../../shared/style-nodes.mjs';
import { defineWorkflow } from '../../core/api.mjs';
import { T } from '../../shared/modules.mjs';
import { docnexusPreflight } from '../../shared/preflight.mjs';
import { position, forward, rework, inputs, implement, delivery, verificationFailed, repairChosen, changed } from '../../shared/development.mjs';

import { reproduce } from './nodes/bug-reproduction/node.mjs';
import { cause } from './nodes/bug-cause/node.mjs';
import { verifiedFix, styled as styledVerification } from './nodes/bug-verification/node.mjs';

const change = implement('bug-change', { cause: T.cause },
  '依据 pending.data.cause 的根因和证据做消除故障所需的最小代码修改。返工时先核对 rework 的原因和证据。' +
  '返回修复摘要字符串，写明根因依据、实际改动、修复理由及同类风险排查结果。');

export const bug = defineWorkflow({
  id: 'bug', version: 2, entry: 'B1', inputs, hooks: [docnexusPreflight],
  nodes: [
    position('B1', reproduce, { source: 'run.input.source' }),
    position('B2', cause, { reproduction: 'B1.reproduction', verification: 'B1.verification' }),
    position('B3', change, { cause: 'B2.cause' }),
    position('B4', verifiedFix, { change: 'B3.change', reproduction: 'B1.reproduction', previous: 'B1.verification' }),
    position('B5', delivery(), { change: 'B3.change', verification: 'B4.verification' }),
  ],
  transitions: [
    forward('B1', 'B2'), forward('B2', 'B3'), forward('B3', 'B4'), forward('B4', 'B5'),
    rework('B4', 'B3', ctx => changed(ctx) || (verificationFailed(ctx) && ctx.evidence.reproductionId === ctx.inputs.reproduction.id)),
    forward('B5', '$end'), rework('B5', 'B3', ctx => repairChosen(ctx) || changed(ctx)),
  ],
});

export const withStyle = flow => styleFlow(flow, bug, {
  B3: guidedNode(change, 'implement'), B4: styledVerification,
}, ['B4', 'B3']);
