import { queryGraph, validGraphQuery } from './scripts/cg.mjs';

export const standalone = {
  supported: true,
  visibleToAgent: true,
  intent: '查代码影响面、调用方、MQ、定时任务和表引用',
  guide: './references/standalone.md',
};

export default {
  id: 'codegraph.query', idempotent: true,
  inputs: { request: { id: 'codegraph-query', version: 1, validate: validGraphQuery } },
  outputs: { result: { id: 'codegraph-evidence', version: 1, validate: value => value?.ok === true } },
  run(ctx, { request }) {
    const result = queryGraph(ctx.root, request);
    if (!result.ok) return { status: 'failed', reason: result.hint || result.error };
    return { status: 'ok', outputs: { result } };
  },
};
