import { styleFlow } from '../../shared/style-nodes.mjs';
import { defineWorkflow, defineHook } from '../../core/api.mjs';
import { captureBaseline } from '../../shared/evidence.mjs';
import { T, ok, optional, snapshot } from '../../shared/modules.mjs';

import { text, baselineType, scopeChanged, needsRepair } from './shared.mjs';
import { task } from './nodes/quick-task/node.mjs';
import { change, styled as styledChange } from './nodes/quick-change/node.mjs';
import { verify, styled as styledVerification } from './nodes/quick-verification/node.mjs';
import { deliver } from './nodes/quick-delivery/node.mjs';

const preflight = {
  id: 'devq.workspace', version: 2, inputs: { base: optional(T.text) }, outputs: { branch: T.text, baseline: baselineType }, idempotent: true,
  run(ctx, input) {
    const { branch, head } = snapshot(ctx, input);
    return ok({ branch, baseline: captureBaseline(ctx.root, head) });
  },
};
const taskRef = { task: 'Q1.task' };
const changeRef = { ...taskRef, change: 'Q2.change' };
const reviewRef = { ...changeRef, verification: 'Q3.verification', coverage: 'Q3.coverage' };
export const devQ = defineWorkflow({
  id: 'devQ', version: 2, entry: 'Q1', inputs: { source: T.source, check: optional(T.command), base: optional(T.text) },
  hooks: [defineHook({ id: 'preflight', on: 'run.start', use: preflight, from: { base: 'run.input.base' } })],
  nodes: [
    { key: 'Q1', from: { source: 'run.input.source' }, use: task },
    { key: 'Q2', from: taskRef, use: change },
    { key: 'Q3', from: changeRef, use: verify },
    { key: 'Q4', from: reviewRef, use: deliver },
  ],
  transitions: [
    { id: 'task-ready', from: 'Q1', to: 'Q2' }, { id: 'change-ready', from: 'Q2', to: 'Q3' },
    { id: 'verified', from: 'Q3', to: 'Q4' }, { id: 'delivered', from: 'Q4', to: '$end' },
    { id: 'change-scope', from: 'Q2', to: 'Q1', on: 'rework', when: scopeChanged },
    { id: 'check-repair', from: 'Q3', to: 'Q2', on: 'rework', when: needsRepair },
    { id: 'delivery-repair', from: 'Q4', to: 'Q2', on: 'rework', when: needsRepair },
    { id: 'delivery-scope', from: 'Q4', to: 'Q1', on: 'rework', when: scopeChanged },
  ],
});

export const withStyle = flow => styleFlow(flow, devQ, { Q2: styledChange, Q3: styledVerification }, ['Q3', 'Q2']);
