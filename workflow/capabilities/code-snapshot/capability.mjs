import { contract, defineCapability } from '../../core/api.mjs';
import { ok, optional, snapshot, T } from '../../shared/modules.mjs';

const text = T.text.validate;
const base = contract('snapshot-base', value => text(value) && !value.startsWith('-'));
const exclude = contract('snapshot-exclusions', value => Array.isArray(value) && value.every(text));
const result = contract('workspace-snapshot', value => text(value?.branch) && text(value.base) &&
  text(value.head) && text(value.base_commit) && text(value.merge_base) && Number.isSafeInteger(value.files) &&
  text(value.digest) && value.scope?.base === value.base);

export default defineCapability({
  id: 'code-snapshot', version: 1, idempotent: true,
  inputs: { branch: optional(T.text), base: optional(base), exclude: optional(exclude) },
  outputs: { snapshot: result },
  run: (ctx, inputs) => ok({ snapshot: snapshot(ctx, inputs) }),
});
