import { styleFlow } from '../../shared/style-nodes.mjs';
import { defineWorkflow, defineGuide } from '../../core/api.mjs';
import { docnexusPreflight } from '../../shared/preflight.mjs';
import { knowledgeFor } from '../../capabilities/knowledge/capability.mjs';
import { T } from '../../shared/modules.mjs';

import { selectNode } from './nodes/review-scope/node.mjs';
import { understandNode, styled as styledUnderstand } from './nodes/review-understand/node.mjs';
import { compareNode, styled as styledCompare } from './nodes/review-compare/node.mjs';
import { checklistNode } from './nodes/review-review/node.mjs';
import { impactNode } from './nodes/review-impact/node.mjs';
import { verifyNode } from './nodes/review-verify/node.mjs';
import { reportNode } from './nodes/review-report/node.mjs';

const nodes = [
  { key: 'R1', use: selectNode, from: { task: 'run.input.task' } },
  { key: 'R2', use: understandNode, from: { basis: 'R1.basis' } },
  { key: 'R3', use: compareNode, from: { basis: 'R1.basis', background: 'R2.background' } },
  { key: 'R4', use: checklistNode, from: { basis: 'R1.basis', background: 'R2.background', comparison: 'R3.comparison' } },
  { key: 'R5', use: impactNode, from: { basis: 'R1.basis', comparison: 'R3.comparison', review: 'R4.review' } },
  { key: 'R6', use: verifyNode, from: { basis: 'R1.basis', review: 'R4.review', impact: 'R5.impact' } },
  { key: 'R7', from: { basis: 'R1.basis', background: 'R2.background', comparison: 'R3.comparison',
    review: 'R4.review', impact: 'R5.impact', findings: 'R6.findings' },
    use: reportNode },
];
export const projectReview = defineWorkflow({
  id: 'project-review', version: 2, entry: 'R1', inputs: { task: T.text }, hooks: [docnexusPreflight], nodes,
  guides: ['scope', 'understand', 'compare', 'review', 'impact', 'verify', 'report'].map(id =>
    defineGuide({ id, version: 1, source: 'builtin', file: id + '.md' })),
  shared: [{ id: 'knowledge', use: knowledgeFor('project-review') }],
  transitions: [
    ...nodes.map(({ key }, i) => ({ id: key + '-ready', from: key, to: nodes[i + 1]?.key ?? '$end' })),
    { id: 'review-changed', from: 'R7', to: 'R1', on: 'rework', when: ({ inputs, evidence }) => evidence.stale === inputs.basis.snapshot.digest },
  ],
});

export const withStyle = flow => styleFlow(flow, projectReview, { R2: styledUnderstand, R3: styledCompare });
