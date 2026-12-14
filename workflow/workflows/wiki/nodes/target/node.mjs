import { pageMatches } from '../../../../shared/wiki-page.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { defineNode, defineStep } from '../../../../core/api.mjs';
import { hash } from '../../../../lib/code-snapshot.mjs';
import { parseBranch } from '../../../../lib/artifact-model.mjs';
import { requirements } from '../../../../lib/requirement-read.mjs';
import { accept, failed, ok, wait } from '../../../../shared/modules.mjs';

import { inputs, page, target, wikiDir, adapter, site, checkTarget } from '../../shared.mjs';

function checkedPage(source, result) {
  if (!page.validate(result) || !pageMatches(source.site, source.pageId, result, result.url)) {
    return failed('Wiki 回执与目标页面不符');
  }
  const { id, version, title, url } = result;
  return ok({ target: { ...source, page: { id: String(id), version, title, url } } });
}

const inspect = defineStep({
  id: 'wiki.inspect', version: 2, inputs, outputs: { target }, reply: page, idempotent: true,
  async run({ root }, data) {
    const base = site(root);
    const file = fs.realpathSync(path.resolve(root, data.mdPath));
    const md = fs.readFileSync(file, 'utf8');
    const wiki = await adapter();
    const recorded = wiki.readTarget(md);
    const pageId = wiki.parsePageId(data.pageId ?? recorded?.pageId);
    const source = { file, digest: hash(md), site: base, pageId, channel: data.channel ?? 'rest',
      recordedPageId: recorded?.pageId ?? null, title: data.title ?? null };
    if (source.channel === 'mcp') return { ...wait('host', '通过 Wiki MCP 查看目标页，提交 {id,title,url,version}。', { pageId, site: base }), checkpoint: source };
    return checkedPage(source, await wiki.getInfo(wiki.loadWikiConfig(wikiDir(root)), pageId));
  },
  resume: (_ctx, _inputs, reply, source) => checkedPage(source, reply),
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

export const inspectNode = defineNode({ id: 'target', version: 3, goal: '核对站点、源文件和目标页版本', inputs, outputs: inspect.outputs, accept,
  expose: { target: 'inspect.target' },
  steps: [{ id: 'inspect', use: inspect, guides: ['workflow.inspect'], from: Object.fromEntries(Object.keys(inputs).map(k => [k, 'node.' + k])) },
    { id: 'link', use: link, from: { target: 'inspect.target' } }] });
