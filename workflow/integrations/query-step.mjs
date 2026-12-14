import { defineNode, defineStep, defineWorkflow } from '../core/api.mjs';

// 查询改变节点的端口、消费步骤和验收条件，必须以新节点替换原位置。
export function withQueryNode(flow, { node, nodeId, version, consumer, input, name, tool, shared = [],
  request = tool.inputs.request, matches = () => true }) {
  const position = flow.nodes.find(p => p.key === node);
  const base = position?.use;
  const target = base?.steps.find(s => s.id === consumer);
  if (!target) throw new Error(`未知的查询消费步骤 ${flow.id}.${node}.${consumer}`);
  if (!nodeId || nodeId === base.id) throw new Error('查询节点需要新的 nodeId');
  if (Object.hasOwn(flow.inputs, input) || Object.hasOwn(base.outputs, input) || Object.hasOwn(target.use.inputs, input)) {
    throw new Error(`查询端口重名 ${flow.id}.${node}.${input}`);
  }
  const optionalRequest = { contract: request, optional: true };
  const optionalResult = { contract: tool.outputs.result, optional: true };
  const ref = input + '.result';
  const query = {
    id: input, from: { request: 'node.' + input }, uses: [name],
    when: ({ request }) => request !== undefined,
    use: defineStep({
      id: nodeId + '.' + input, version: 1, idempotent: true, inputs: { request: optionalRequest }, outputs: tool.outputs,
      async run(ctx, { request }) { return { status: 'ok', outputs: await ctx.call(name, { request }) }; },
    }),
  };
  const consume = { ...target, from: { ...target.from, [input]: ref },
    use: defineStep({ ...target.use, id: nodeId + '.' + consumer, inputs: { ...target.use.inputs, [input]: optionalResult } }) };
  const use = defineNode({
    ...base, id: nodeId, version, shared: [...(base.shared ?? []), ...shared],
    config: { base: base.id, version: base.version, config: base.config ?? null, matches: matches.toString() },
    inputs: { ...base.inputs, [input]: optionalRequest }, outputs: { ...base.outputs, [input]: optionalResult },
    expose: { ...base.expose, [input]: ref },
    steps: [...base.steps.map(step => step === target ? consume : step), query],
    accept(outputs, ctx) {
      if (ctx.inputs[input] !== undefined && (!Object.hasOwn(outputs, input) || !matches(ctx.inputs[input], outputs[input]))) {
        return { pass: false, reason: `缺少本轮与 ${input} 请求匹配的查询证据` };
      }
      return base.accept(outputs, ctx);
    },
  });
  const replacement = { ...position, use, from: { ...position.from, [input]: 'run.input.' + input } };
  return defineWorkflow({ ...flow, inputs: { ...flow.inputs, [input]: optionalRequest },
    nodes: flow.nodes.map(p => p === position ? replacement : p) });
}
