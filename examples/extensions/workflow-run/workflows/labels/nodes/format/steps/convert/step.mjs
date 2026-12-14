export default function convert({ defineStep }, normalize) {
  return defineStep({
    id: 'convert', version: 1, inputs: normalize.inputs, outputs: normalize.outputs, idempotent: true,
    async run(ctx, inputs) {
      return { status: 'ok', outputs: await ctx.call('node.normalize', inputs) };
    },
  });
}
