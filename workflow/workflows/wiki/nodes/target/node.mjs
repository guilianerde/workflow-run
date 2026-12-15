import { pageMatches } from '../../../../shared/wiki-page.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { contract, defineNode, defineStep } from '../../../../core/api.mjs';
import { hash } from '../../../../lib/code-snapshot.mjs';
import { parseBranch } from '../../../../lib/artifact-model.mjs';
import { requirements } from '../../../../lib/requirement-read.mjs';
import { accept, failed, ok, optional, wait } from '../../../../shared/modules.mjs';

import { inputs, page, pageSource, target, adapter, site, checkTarget } from '../../shared.mjs';

function checkedPage(source, result) {
  if (!page.validate(result) || !pageMatches(source.site, source.pageId, result, source.channel === 'rest' ? result.url : null)) {
    return failed('Wiki 回执与目标页面不符');
  }
  const { id, version, title, url } = result;
  return ok({ target: { ...source, page: { id: String(id), version, title, url } } });
}

const inspect = defineStep({
  id: 'wiki.inspect', version: 3, inputs, outputs: { source: pageSource, page: optional(page) },
  uses: ['core.wikiPageInfo'], idempotent: true,
  async run(ctx, data) {
    const { root } = ctx;
    const base = site(root);
    const file = fs.realpathSync(path.resolve(root, data.mdPath));
    const md = fs.readFileSync(file, 'utf8');
    const wiki = await adapter();
    const recorded = wiki.readTarget(md);
    const pageId = wiki.parsePageId(data.pageId ?? recorded?.pageId, base);
    if (!data.pageId && recorded?.url && !pageMatches(base, pageId, { id: pageId, url: recorded.url }, recorded.url)) {
      return failed('Wiki 发布记录与目标站点或页面不符，请明确指定目标');
    }
    const source = { file, digest: hash(md), site: base, pageId, channel: data.channel ?? 'rest',
      recordedPageId: recorded?.pageId ?? null, title: data.title ?? null };
    if (source.channel === 'mcp') return ok({ source });
    const { page } = await ctx.call('core.wikiPageInfo', { pageId });
    return ok({ source, page });
  },
});
const identify = defineStep({
  id: 'wiki.identify', version: 1, inputs: inspect.outputs, outputs: { target }, idempotent: true,
  reply: contract('wiki-page-info-reply', value => page.validate(value) &&
    Object.keys(value).every(key => ['id', 'version', 'title', 'url'].includes(key))),
  run(_ctx, { source, page }) {
    if (source.channel === 'rest') return checkedPage(source, page);
    return wait('host', '通过 Wiki MCP 查看目标页，提交 {id,title,url,version}，链接需含页面编号。', { pageId: source.pageId, site: source.site });
  },
  resume: (_ctx, { source }, reply) => checkedPage(source, reply),
});
const link = defineStep({
  id: 'wiki.link', version: 1, inputs: { target }, outputs: {}, writes: true, idempotent: true,
  async run({ root, runId }, { target }) {
    const req = requirements(root).find(item => fs.realpathSync(item.abs) === path.dirname(target.file));
    if (!req) return ok({});
    checkTarget(root, target);
    const branch = parseBranch(fs.readFileSync(target.file, 'utf8')) ?? (req.branches.length === 1 ? req.branches[0] : null);
    if (!branch || !req.branches.includes(branch)) return failed('请先核对源文档的归属分支');
    const { createWorkflow } = await import('../../../../core/index.mjs');
    createWorkflow({ root }).requirements.linkRun({ id: runId, name: req.name, branch });
    return ok({});
  },
});

export const inspectNode = defineNode({ id: 'target', version: 4, goal: '核对站点、源文件和目标页版本', inputs, outputs: identify.outputs, accept,
  expose: { target: 'identify.target' },
  steps: [{ id: 'inspect', use: inspect, from: Object.fromEntries(Object.keys(inputs).map(k => [k, 'node.' + k])) },
    { id: 'identify', use: identify, guides: ['workflow.inspect'], from: { source: 'inspect.source', page: 'inspect.page' } },
    { id: 'link', use: link, from: { target: 'identify.target' } }] });
