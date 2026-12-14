import { contract, defineCapability } from '../../core/api.mjs';
import { T, ok, failed } from '../../shared/modules.mjs';

const documents = contract('docnexus-result', v => !!v && Array.isArray(v.categories));
export function knowledgeFor(skill) {
  return defineCapability({
    id: skill === 'dev' ? 'knowledge' : skill + '.knowledge', version: 1, config: { skill },
    inputs: { query: T.text }, outputs: { documents }, idempotent: true,
    async run({ root }, { query }) {
      const { knowledge } = await import('../../scripts/knowledge.mjs');
      const result = knowledge(root, skill, { query });
      return result.ok ? ok({ documents: result }) : failed(result.message ?? result.error);
    },
  });
}
export default knowledgeFor('dev');
