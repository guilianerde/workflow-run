// 在项目装配函数收到的流程副本上添加一个条件步骤。注册共享能力是独立的操作。
export function addQueryStep(flow, { node, consumer, input, name, tool, request = tool.inputs.request, matches = () => true }) {
  const position = flow.nodes.find(p => p.key === node);
  const definition = position?.use;
  const target = definition?.steps.find(s => s.id === consumer);
  if (!target) throw new Error(`未知的查询消费步骤 ${flow.id}.${node}.${consumer}`);
  if (Object.hasOwn(flow.inputs, input) || Object.hasOwn(definition.outputs, input) || Object.hasOwn(target.use.inputs, input)) {
    throw new Error(`查询端口重名 ${flow.id}.${node}.${input}`);
  }
  const optionalRequest = { contract: request, optional: true };
  const optionalResult = { contract: tool.outputs.result, optional: true };
  flow.inputs = { ...flow.inputs, [input]: optionalRequest };
  position.from = { ...position.from, [input]: 'run.input.' + input };
  definition.inputs = { ...definition.inputs, [input]: optionalRequest };

  definition.steps.push({
    id: input, from: { request: 'node.' + input }, uses: [name],
    when: ({ request }) => request !== undefined,
    use: {
      id: 'query.' + input, idempotent: true, inputs: { request: optionalRequest }, outputs: tool.outputs,
      async run(ctx, { request }) { return { status: 'ok', outputs: await ctx.call(name, { request }) }; },
    },
  });
  const ref = input + '.result';
  target.use = { ...target.use, inputs: { ...target.use.inputs, [input]: optionalResult } };
  target.from = { ...target.from, [input]: ref };
  definition.outputs = { ...definition.outputs, [input]: optionalResult };
  position.expose = { ...position.expose, [input]: ref };
  const accept = definition.accept;
  definition.accept = (outputs, ctx) => {
    if (ctx.inputs[input] !== undefined && (!Object.hasOwn(outputs, input) || !matches(ctx.inputs[input], outputs[input]))) {
      return { pass: false, reason: `缺少本轮与 ${input} 请求匹配的查询证据` };
    }
    return accept(outputs, ctx);
  };
}
