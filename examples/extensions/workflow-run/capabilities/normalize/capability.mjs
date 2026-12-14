export default function normalize({ contract, defineCapability }) {
  const text = contract('label-text', value => typeof value === 'string' && !!value.trim());
  return defineCapability({
    id: 'normalize', version: 1, inputs: { text }, outputs: { text }, idempotent: true,
    run: (_ctx, { text }) => ({ status: 'ok', outputs: { text: text.trim().toUpperCase() } }),
  });
}
