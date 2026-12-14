import { contract, defineCapability } from '../../core/api.mjs';
import { ok, T } from '../../shared/modules.mjs';
import { readTemplate, template } from '../../shared/template.mjs';

const name = contract('template-name', value => T.text.validate(value) && /^[\p{L}\p{N}_-][\p{L}\p{N}_.-]*$/u.test(value));

export default defineCapability({
  id: 'template-read', version: 1, idempotent: true,
  inputs: { skill: name, id: name }, outputs: { template },
  run: async ({ root }, { skill, id }) => ok({ template: await readTemplate(root, skill, id) }),
});
