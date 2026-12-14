import { contract, defineCapability } from '../../core/api.mjs';
import { documentSources } from '../../integrations/document-sources.mjs';
import { T, ok } from '../../shared/modules.mjs';

export default defineCapability({
  id: 'document-sources', version: 1, idempotent: true, inputs: { branch: T.text },
  outputs: { sources: contract('document-sources', s => !!s?.artifacts && Array.isArray(s.missing)) },
  run: ({ root, runId }, { branch }) => ok({ sources: documentSources(root, branch, runId) }),
});
