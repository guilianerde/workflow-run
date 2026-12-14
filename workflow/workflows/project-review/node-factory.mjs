import { defineNode, defineStep } from '../../core/api.mjs';
import { accept } from '../../shared/modules.mjs';

export const fromNode = ports => Object.fromEntries(Object.keys(ports).map(k => [k, 'node.' + k]));
export function reviewNode(id, goal, use, uses = [], bindings = {}) {
  const inputs = Object.fromEntries(Object.entries(use.inputs).filter(([name]) => !Object.hasOwn(bindings, name) && name !== 'incoming'));
  return defineNode({ id: 'review-' + id, version: ['scope','review','verify'].includes(id) ? 3 : 2, goal, inputs, outputs: use.outputs, accept,
    expose: Object.fromEntries(Object.keys(use.outputs).map(name => [name, id + '.' + name])),
    steps: [{ id, use: defineStep(use), uses, guides: ['workflow.' + id], from: { ...fromNode(inputs), ...bindings, ...(use.inputs.incoming && { incoming: 'run.incoming' }) } }],
  });
}
