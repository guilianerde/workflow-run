import fs from 'node:fs';
import path from 'node:path';
import * as Module from 'node:module';
import { pathToFileURL } from 'node:url';
import { resolve } from './snapshot-hook.mjs';
import { importsOf } from '../validation/imports.mjs';
import { assemblyDigest } from './identity.mjs';

let installed = false;
function installLoader() {
  if (installed) return;
  if (Module.registerHooks) Module.registerHooks({ resolve });
  else Module.register('./snapshot-hook.mjs', import.meta.url);
  installed = true;
}

// 同一项目的装配和能力入口共用 ESM 缓存键。只扫描字面量依赖，实际导入仍按需进行。
export function snapshotLoader(directory, entries, workflowId) {
  const root = fs.realpathSync(directory);
  // --assembly 可以位于项目模块目录外，两个入口仍需解析到同一个共享模块 URL。
  const paths = entries.map(entry => fs.realpathSync(entry));
  const roots = new Set([root]);
  for (const file of paths) if (!file.startsWith(root + path.sep)) roots.add(path.dirname(file));
  const bases = [...roots].map(dir => dir + path.sep);
  const files = new Map();
  function visit(name) {
    if (files.has(name)) return;
    const source = fs.readFileSync(name, 'utf8');
    const entry = { digest: assemblyDigest(source), imports: [] };
    files.set(name, entry);
    for (const { target: child } of importsOf(source, name)) {
      if (!bases.some(base => child.startsWith(base)) || !/\.m?js$/.test(child)) continue;
      const [area, id] = path.relative(root, child).split(path.sep);
      if (workflowId && area === 'workflows' && id !== workflowId) continue;
      if (!fs.existsSync(child)) continue;
      entry.imports.push(child);
      visit(child);
    }
  }
  for (const entry of paths) visit(entry);
  const snapshot = assemblyDigest(Object.fromEntries([...files].map(([name, item]) => [name, item.digest])));

  // 恢复摘要只取当前入口的依赖，不把其他能力、其他流程和入口注释带入当前运行。
  function fingerprint(file, id) {
    const sources = {};
    const seen = new Set();
    function collect(name) {
      if (seen.has(name)) return;
      seen.add(name);
      const [area, workflow] = path.relative(root, name).split(path.sep);
      if (id && area === 'workflows' && workflow !== id) return;
      const relative = path.relative(path.dirname(file), name).split(path.sep).join('/');
      const item = files.get(name);
      if (!id || name !== file) sources[relative] = item.digest;
      for (const child of item.imports) collect(child);
    }
    collect(file);
    return Object.keys(sources).length ? assemblyDigest(sources) : undefined;
  }
  return async file => {
    file = fs.realpathSync(file);
    const url = pathToFileURL(file);
    installLoader();
    for (const base of bases) url.searchParams.append('workflowRoot', pathToFileURL(base).href);
    url.searchParams.set('workflowSnapshot', snapshot);
    return { module: await import(url), digest: fingerprint(file), fingerprint: id => fingerprint(file, id) };
  };
}

export async function importFile(file, { workflowId } = {}) {
  file = fs.realpathSync(file);
  return snapshotLoader(path.dirname(file), [file], workflowId)(file);
}
