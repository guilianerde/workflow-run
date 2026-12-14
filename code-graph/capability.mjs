import { defineCapability } from '../workflow/core/api.mjs';
import { queryGraph, validGraphQuery } from './scripts/cg.mjs';

export default defineCapability({
  version: 1,
  id: 'code-graph', idempotent: true,
  inputs: { request: { id: 'codegraph-query', version: 1, validate: validGraphQuery } },
  outputs: { result: { id: 'codegraph-evidence', version: 1, validate: value => value?.ok === true } },
  run(ctx, { request }) {
    const result = queryGraph(ctx.root, request);
    if (!result.ok) return { status: 'failed', reason: result.hint || result.error };
    return { status: 'ok', outputs: { result } };
  },
});
