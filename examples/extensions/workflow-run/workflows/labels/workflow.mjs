import format from './nodes/format/node.mjs';

export default function labels(api, normalize) {
  const node = format(api, normalize);
  return api.defineWorkflow({
    id: 'labels', entry: 'L1', inputs: node.inputs,
    nodes: [{ key: 'L1', use: node, from: { text: 'run.input.text' } }],
    transitions: [{ id: 'finish', from: 'L1', to: '$end' }],
  });
}
