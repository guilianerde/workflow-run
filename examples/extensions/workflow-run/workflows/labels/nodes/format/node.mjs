import convert from './steps/convert/step.mjs';

export default function format(api, normalize) {
  const step = convert(api, normalize);
  return api.defineNode({
    id: 'format', version: 1, goal: '生成大写标签', inputs: step.inputs, outputs: step.outputs,
    expose: { text: 'apply.text' },
    shared: [{ id: 'normalize', use: normalize }],
    steps: [{ id: 'apply', use: step, from: { text: 'node.text' }, uses: ['node.normalize'] }],
    accept: ({ text }) => ({ pass: text === text.trim().toUpperCase() }),
  });
}
