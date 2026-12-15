import fs from 'node:fs';
import path from 'node:path';
import { contract } from '../core/api.mjs';
import { resolveProfileDir } from '../lib/project.mjs';
import { T } from './modules.mjs';
import { wikiSite } from './wiki-page.mjs';

const text = T.text.validate;
export const pageId = contract('wiki-page-id', value => typeof value === 'string' && /^\d+$/.test(value));
export const page = contract('wiki-page', v => /^\d+$/.test(v?.id) && Number.isSafeInteger(v.version) && v.version > 0 && text(v.url) && text(v.title));
export const wikiDir = root => path.resolve(resolveProfileDir(root).dir, '../md-to-wiki');
export const adapter = () => import('../../md-to-wiki/scripts/upload.mjs');

export function wikiConnection(root) {
  const file = path.join(wikiDir(root), 'wiki-config.json');
  if (!fs.existsSync(file)) return null;
  let config;
  try { config = JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch { throw new Error('请检查 Wiki 配置文件及 JSON 格式'); }
  if (config?.enabled !== true || !text(config.wiki?.base_url)) return null;
  return { site: wikiSite(config.wiki.base_url), rest: text(config.wiki.api_token) };
}

export async function readPage(root, id, body) {
  const wiki = await adapter();
  const config = wiki.loadWikiConfig(wikiDir(root));
  const result = body ? await wiki.getPage(config, id, { text: true }) : await wiki.getInfo(config, id);
  const { title, version, url } = result;
  return { id, title, version, url, ...(body && { text: result.text }) };
}
