import { defineGuide, defineRule, defineWorkflow } from '../../core/api.mjs';

import { inputs } from './shared.mjs';
import { inspectNode } from './nodes/target/node.mjs';
import { convertNode } from './nodes/convert/node.mjs';
import { publishNode } from './nodes/publish/node.mjs';

const fromRun = Object.fromEntries(Object.keys(inputs).map(k => [k, 'run.input.' + k]));
export const wiki = defineWorkflow({
  id: 'wiki', version: 2, entry: 'W0', inputs,
  guides: ['inspect', 'publish'].map(id => defineGuide({ id, version: 1, source: 'builtin', file: id + '.md' })),
  rules: [defineRule({ id: 'confirmed', kind: 'check', mandatory: true, version: 1,
    when: ctx => ctx.step === 'publish',
    check: ({ inputs }) => ({ pass: inputs.approved === true, reason: '缺少用户对本版的决定' }),
  })],
  nodes: [
    { key: 'W0', from: fromRun,
      use: inspectNode },
    { key: 'W1', from: { target: 'W0.target' },
      use: convertNode },
    { key: 'W2', from: { target: 'W0.target', html: 'W1.html' },
      use: publishNode },
  ],
  transitions: [{ id: 'ready', from: 'W0', to: 'W1' }, { id: 'validated', from: 'W1', to: 'W2' }, { id: 'done', from: 'W2', to: '$end' }],
});
