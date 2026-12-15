import { defineCapability } from '../../core/api.mjs';
import { ok } from '../../shared/modules.mjs';
import { page, pageId, readPage } from '../../shared/wiki-read.mjs';

export default defineCapability({
  id: 'wiki-page-info', version: 1, idempotent: true,
  inputs: { pageId }, outputs: { page },
  run: async ({ root }, { pageId }) => ok({ page: await readPage(root, pageId, false) }),
});
