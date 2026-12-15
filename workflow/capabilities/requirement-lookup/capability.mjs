import { defineCapability } from '../../core/api.mjs';
import { uniqueRequirement } from '../../lib/requirement-read.mjs';
import { T, ok } from '../../shared/modules.mjs';
import { bindingType } from '../../shared/requirement-binding.mjs';

export default defineCapability({
  id: 'requirement-lookup', version: 1, idempotent: true,
  inputs: { branch: T.text }, outputs: { binding: bindingType },
  run({ root }, { branch }) {
    const { status, req } = uniqueRequirement(root, branch);
    return ok({ binding: req ? { status, branch, name: req.name, dir: req.dir, base: req.meta.base ?? null } : { status } });
  },
});
