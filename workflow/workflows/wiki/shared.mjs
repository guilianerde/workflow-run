import fs from 'node:fs';
import path from 'node:path';
import { contract } from '../../core/api.mjs';
import { hash } from '../../lib/code-snapshot.mjs';
import { resolveProfileDir } from '../../lib/project.mjs';
import { T, optional } from '../../shared/modules.mjs';

export const text = T.text.validate;
export const flag = contract('boolean', v => typeof v === 'boolean');
const channel = contract('wiki-channel', v => ['rest', 'mcp'].includes(v));
export const inputs = { mdPath: T.text, pageId: optional(T.text), title: optional(T.text), banner: optional(T.text),
  noBanner: optional(flag), channel: optional(channel) };
export const page = contract('wiki-page', v => /^\d+$/.test(v?.id) && Number.isSafeInteger(v.version) && v.version > 0 && text(v.url) && text(v.title));
export const target = contract('wiki-target', v => page.validate(v?.page) && text(v.digest) && text(v.file) && channel.validate(v.channel));
export const receipt = contract('wiki-receipt', v => v?.declined === true || page.validate(v));
export const wikiDir = root => path.resolve(resolveProfileDir(root).dir, '../md-to-wiki');
export const adapter = () => import('../../../md-to-wiki/scripts/upload.mjs');

export function site(root) {
  const file = path.join(wikiDir(root), 'wiki-config.json');
  let config;
  try { config = JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch { throw new Error('请检查 Wiki 配置文件及 JSON 格式'); }
  if (config?.enabled !== true || !text(config.wiki?.base_url)) throw new Error('请先配置并启用 Wiki 连接');
  const url = new URL(config.wiki.base_url);
  if (url.username || url.password || url.search || url.hash || !['http:', 'https:'].includes(url.protocol)) throw new Error('Wiki 地址必须是无凭据的 HTTP(S) 地址');
  return url.href.replace(/\/$/, '');
}
export function checkTarget(root, target) {
  if (target.site !== site(root)) throw new Error('Wiki 站点已变化，请重新确认目标');
  if (hash(fs.readFileSync(target.file)) !== target.digest) throw new Error('源文档已变化，请重新转换并确认');
}
