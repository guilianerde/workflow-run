import fs from 'node:fs';
import { contract } from '../../core/api.mjs';
import { hash } from '../../lib/code-snapshot.mjs';
import { page, wikiConnection } from '../../shared/wiki-read.mjs';
import { T, optional } from '../../shared/modules.mjs';

export { page, wikiDir, adapter } from '../../shared/wiki-read.mjs';
export const text = T.text.validate;
export const flag = contract('boolean', v => typeof v === 'boolean');
const channel = contract('wiki-channel', v => ['rest', 'mcp'].includes(v));
export const inputs = { mdPath: T.text, pageId: optional(T.text), title: optional(T.text), banner: optional(T.text),
  noBanner: optional(flag), channel: optional(channel) };
export const pageSource = contract('wiki-page-source', v => text(v?.site) && text(v.pageId) && text(v.digest) && text(v.file) && channel.validate(v.channel));
export const target = contract('wiki-target', v => page.validate(v?.page) && text(v.digest) && text(v.file) && channel.validate(v.channel));
export const receipt = contract('wiki-receipt', v => v?.declined === true || page.validate(v));

export function site(root) {
  const connection = wikiConnection(root);
  if (!connection) throw new Error('请先配置并启用 Wiki 连接');
  return connection.site;
}
export function checkTarget(root, target) {
  if (target.site !== site(root)) throw new Error('Wiki 站点已变化，请重新确认目标');
  if (hash(fs.readFileSync(target.file)) !== target.digest) throw new Error('源文档已变化，请重新转换并确认');
}
