import fs from 'node:fs';
import path from 'node:path';
import { contract } from '../core/api.mjs';
import { hash } from '../lib/code-snapshot.mjs';
import { T } from './modules.mjs';

export const template = contract('document-template', r => T.artifact.validate(r) && T.text.validate(r.text));

// 发布前也要直接读取当前版本，不能复用起草时的子调用结果。
export async function readTemplate(root, skill, id) {
  const { resolveTemplate } = await import('../scripts/resolve.mjs');
  const resolved = resolveTemplate(root, skill, id);
  if (!resolved.ok) throw new Error(resolved.hint ?? resolved.message);
  const file = path.resolve(root, resolved.path);
  if (fs.realpathSync(file) !== path.resolve(fs.realpathSync(root), resolved.path)) {
    throw new Error('模板文件越界 ' + resolved.path);
  }
  const text = fs.readFileSync(file, 'utf8');
  return { path: resolved.path, source: resolved.source, text, digest: hash(text) };
}
