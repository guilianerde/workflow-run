import { contract, defineCapability } from '../../../../../../core/api.mjs';
import { T, ok, optional } from '../../../../../../shared/modules.mjs';

const optionalString = contract('optional-meaning', v => v === null || typeof v === 'string');
export default defineCapability({
  id: 'glossary', version: 1, inputs: { term: T.text, glossary: optional(contract('glossary', g => !!g && typeof g === 'object' && !Array.isArray(g))) }, outputs: { meaning: optionalString }, idempotent: true,
  run: (_ctx, { term, glossary = {} }) => ok({ meaning: Object.hasOwn(glossary, term) ? glossary[term] : null }),
});
