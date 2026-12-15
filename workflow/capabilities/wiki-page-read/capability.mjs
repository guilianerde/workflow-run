import { contract, defineCapability } from '../../core/api.mjs';
import { T, ok } from '../../shared/modules.mjs';
import { page, pageId, readPage } from '../../shared/wiki-read.mjs';

export default defineCapability({
  id: 'wiki-page-read', version: 1, idempotent: true,
  inputs: { pageId }, outputs: { page: contract('wiki-page-body', p => page.validate(p) && T.text.validate(p.text)) },
  run: async ({ root }, { pageId }) => ok({ page: await readPage(root, pageId, true) }),
});
