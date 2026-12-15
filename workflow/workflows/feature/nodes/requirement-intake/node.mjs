import { wikiConnection } from '../../../../shared/wiki-read.mjs';
import { pageMatches, resolvePageId } from '../../../../shared/wiki-page.mjs';
import glossary from './capabilities/glossary/capability.mjs';
import { defineGuide } from '../../../../core/api.mjs';
import { T, ok, wait, failed, accept, hostTask, optional } from '../../../../shared/modules.mjs';
import { step } from '../../../../shared/development.mjs';
import { hash } from '../../../../lib/code-snapshot.mjs';

const loadRules = {
  id: 'review.load', version: 1, inputs: {}, outputs: { rules: T.rules }, idempotent: true,
  run: async ctx => ok(await ctx.call('workflow.reviewRules', {})),
  resume: (_ctx, _inputs, child) => child.error ? failed(child.error) : ok(child.outputs),
};

const wiki = {
  id: 'wiki.read-prd', version: 3, inputs: { source: T.source }, outputs: { prd: optional(T.prd), hostUrl: optional(T.text) },
  uses: ['core.wikiPageRead'], idempotent: true,
  async run(ctx, { source }) {
    const connection = wikiConnection(ctx.root);
    const pageId = resolvePageId(source.wikiUrl, connection?.site);
    if (!connection?.rest) return ok({ hostUrl: source.wikiUrl });
    const { page } = await ctx.call('core.wikiPageRead', { pageId });
    if (!pageMatches(connection.site, pageId, page, page.url)) return failed('Wiki 回执与目标页面不符');
    return ok({ prd: { text: page.text, source: source.wikiUrl, version: String(page.version) } });
  },
};
// 宿主回退只接收原请求的回复，不继承 REST 读取权限。
const wikiHost = {
  id: 'wiki.host-prd', version: 1, inputs: { url: optional(T.text) },
  outputs: { prd: T.prd }, reply: T.prd, idempotent: true,
  run: (_ctx, { url }) => wait('host', '读取 url 指向的需求页，保留原文和页面版本。返回对象，text 为正文，source 为收到的原链接，version 为版本字符串。', { url }),
  resume: (_ctx, { url }, prd) => prd.source === url ? ok({ prd }) : failed('Wiki 回执来源与请求不一致'),
};
const understand = {
  id: 'requirement.understand', version: 2, inputs: { source: T.source, prd: optional(T.prd), hostPrd: optional(T.prd) }, outputs: { draft: T.draft }, reply: T.draft, idempotent: true,
  prompt: '根据本版 prd 正文和待办中已有的查询结果，提取用户目标与范围。返回三个字符串数组。points 写需求要点，' +
    'criteria 至少列一项可观察的验收结果，questions 只列仍需决定的业务问题，已明确时填空数组。',
  async run(ctx, { source, prd, hostPrd }) {
    const data = { prd: prd ?? hostPrd ?? { text: source.text, source: 'input', version: hash(source.text) } };
    if (source.knowledgeQuery) data.knowledge = await ctx.call('core.knowledge', { query: source.knowledgeQuery }, { checkpoint: data });
    if (source.term) data.term = await ctx.call('node.glossary', { term: source.term, ...(source.glossary && { glossary: source.glossary }) }, { checkpoint: data });
    return wait('host', this.prompt, data);
  },
  async resume(ctx, { source }, reply, checkpoint) {
    if (!reply.operationId) return ok({ draft: reply });
    if (reply.error) return failed(reply.error);
    const data = { ...checkpoint, ...reply.outputs };
    if (reply.outputs.documents && source.term) data.term = await ctx.call('node.glossary', { term: source.term, ...(source.glossary && { glossary: source.glossary }) }, { checkpoint: data });
    return wait('host', this.prompt, data);
  },
};
const reviewDraft = hostTask('requirement.review', { draft: T.draft, rules: T.rules }, 'review', T.review,
  '按待办中 rules.rules 逐条核对 draft，检查验收条件能否验证、事实是否有依据、哪些边界仍待决定。' +
  '返回两个字符串数组，blockers 记录妨碍继续调研的问题，notes 写明依据和其余待核对项。');

export const intake = {
  id: 'requirement-intake', version: 4, goal: '列出需求要点、初版验收标准和待确认项',
  inputs: { source: T.source }, outputs: { draft: T.draft, review: T.review },
  guides: [defineGuide({ id: 'intake', version: 1, source: 'builtin', file: 'intake.md' })],
  shared: [{ id: 'glossary', use: glossary }],
  expose: { draft: 'understand.draft', review: 'review.review' },
  steps: [
    { ...step('wiki', wiki, { source: 'node.source' }), order: 10, when: ({ source }) => !source.text?.trim() && !!source.wikiUrl?.trim() },
    { ...step('wikiHost', wikiHost, { url: 'wiki.hostUrl' }), order: 15, when: ({ url }) => !!url },
    { ...step('understand', understand, { source: 'node.source', prd: 'wiki.prd', hostPrd: 'wikiHost.prd' }), order: 20, guides: ['node.intake'], uses: ['core.knowledge', 'node.glossary'] },
    { ...step('rules', loadRules), order: 30, uses: ['workflow.reviewRules'] },
    { ...step('review', reviewDraft, { draft: 'understand.draft', rules: 'rules.rules' }), order: 40, after: ['understand'] },
  ],
  accept: ({ draft, review }) => draft.criteria.length && !review.blockers.length ? { pass: true } : { pass: false, reason: '需要初版验收标准，并解决需求初审阻塞项' },
};
