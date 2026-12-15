import { pageMatches } from '../../../../shared/wiki-page.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { contract, defineNode, defineStep } from '../../../../core/api.mjs';
import { hash } from '../../../../lib/code-snapshot.mjs';
import { T, accept, failed, ok, optional, wait } from '../../../../shared/modules.mjs';

import { flag, page, target, receipt, wikiDir, adapter, checkTarget } from '../../shared.mjs';

const confirm = defineStep({
  id: 'wiki.confirm', version: 1, inputs: { target, html: T.artifact }, outputs: { approved: flag }, reply: T.confirmation, idempotent: true,
  run: (_ctx, data) => wait('user', '展示源文档、目标标题、URL、当前版本、拟用标题和覆盖范围。若原记录指向其他页面，明确指出差异。由用户确认覆盖，提交 {confirmed:true/false}。', data),
  resume: (_ctx, _data, reply) => ok({ approved: reply.confirmed }),
});
function validReceipt(target, value) {
  return page.validate(value) && value.version === target.page.version + 1 &&
    value.title === (target.title ?? target.page.title) &&
    pageMatches(target.site, target.pageId, value, target.channel === 'rest' ? value.url : target.page.url);
}
// 已发起上传后，即使回执字段缺失，也只能请求重新读取。
const readback = contract('wiki-readback', value => !!value && typeof value === 'object' && !Array.isArray(value));
function checkedReceipt(target, value) {
  if (!validReceipt(target, value)) return wait('host',
    '只读核对原页面及正文，禁止重新上传。提交原页面 ID、已确认标题、下一版本和含页面编号的 URL。无法核实时停止。',
    { readOnly: true, target });
  return ok({ receipt: { id: String(value.id), version: value.version, title: value.title, url: value.url } });
}
const publish = defineStep({
  id: 'wiki.publish', version: 3, writes: true, inputs: { ...confirm.inputs, approved: flag }, outputs: { receipt }, reply: readback,
  async run({ root }, { target, html }) {
    checkTarget(root, target);
    const content = fs.readFileSync(path.resolve(root, html.path), 'utf8');
    if (hash(content) !== html.digest) return failed('已确认的 XHTML 有变化，请重新转换并确认');
    if (target.channel === 'mcp') return wait('host', '按已确认的页面和版本发布 XHTML，再读回页面，提交 {id,title,url,version}。', { target, html });
    const wiki = await adapter();
    const config = wiki.loadWikiConfig(wikiDir(root));
    if (config.base_url !== target.site) return failed('Wiki 站点已变化，请重新确认目标');
    const result = await wiki.put(config, target.pageId, content,
      { expectVersion: target.page.version, title: target.title });
    return checkedReceipt(target, result);
  },
  resume: (_ctx, { target }, reply) => checkedReceipt(target, reply),
});
const record = defineStep({
  id: 'wiki.record', version: 3, writes: true, inputs: { target, receipt: optional(receipt), approved: flag }, outputs: { receipt }, reply: readback, idempotent: true,
  async run({ root, operationId }, { target, receipt, approved }) {
    if (!approved) return ok({ receipt: { declined: true } });
    if (!validReceipt(target, receipt)) return checkedReceipt(target, receipt);
    const wiki = await adapter();
    const md = fs.readFileSync(target.file, 'utf8');
    const prior = wiki.readTarget(md);
    if (prior?.pageId === receipt.id && prior.version === receipt.version && prior.url === receipt.url) return ok({ receipt });
    checkTarget(root, target);
    const tmp = target.file + '.' + operationId + '.tmp';
    fs.writeFileSync(tmp, wiki.writeTarget(md, { ...receipt, pageId: receipt.id }));
    fs.renameSync(tmp, target.file);
    return ok({ receipt });
  },
  resume(ctx, data, reply) {
    const result = checkedReceipt(data.target, reply);
    return result.status === 'ok' ? this.run(ctx, { ...data, receipt: result.outputs.receipt }) : result;
  },
});

const publication = { target: 'node.target', html: 'node.html' };
export const publishNode = defineNode({ id: 'publish', version: 4, goal: '确认后发布并核验版本', inputs: confirm.inputs, outputs: record.outputs, accept,
  expose: { receipt: 'record.receipt' },
  steps: [
    { id: 'confirm', use: confirm, from: publication },
    { id: 'publish', use: publish, when: ({ approved }) => approved, guides: ['workflow.publish'], from: { ...publication, approved: 'confirm.approved' } },
    { id: 'record', use: record, from: { target: 'node.target', approved: 'confirm.approved', receipt: 'publish.receipt' } },
  ] });
