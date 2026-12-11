import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { validateModule, validateValues } from '../core/assembly.mjs';
import { hash } from './code-snapshot.mjs';
import { findManifests, resolveProfileDir } from './project.mjs';

const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const text = value => typeof value === 'string' && value.trim().length > 0;

export function installedSkillMetas(base) {
  const metas = [];
  if (!fs.existsSync(base)) return metas;
  for (const entry of fs.readdirSync(base, { withFileTypes: true })) {
    const file = path.join(base, entry.name, 'skill.json');
    if ((!entry.isDirectory() && !entry.isSymbolicLink()) || !fs.existsSync(file)) continue;
    let meta;
    try { meta = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (error) {
      if (fs.existsSync(path.join(base, entry.name, 'capability.mjs'))) throw new Error(`${file} 无法读取能力单元声明`, { cause: error });
      continue;
    }
    if (object(meta) && Object.hasOwn(meta, 'capability') && meta.name !== entry.name) {
      throw new Error(`${file} 的能力单元名称必须与目录名一致`);
    }
    if (meta?.name) metas.push({ templates: [], ...meta });
  }
  return metas;
}

function unitFile(dir, relativePath) {
  if (!text(relativePath) || path.isAbsolute(relativePath) || path.win32.isAbsolute(relativePath)) return false;
  try {
    const file = fs.realpathSync(path.resolve(dir, relativePath));
    const rel = path.relative(fs.realpathSync(dir), file);
    return rel !== '..' && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel) && fs.statSync(file).isFile();
  } catch { return false; }
}

async function importFile(file) {
  const digest = hash(fs.readFileSync(file));
  const url = pathToFileURL(file);
  url.searchParams.set('version', digest);
  return { module: await import(url), digest };
}

async function readUnit(base, meta) {
  const dir = path.join(base, meta.name);
  const file = path.join(dir, 'capability.mjs');
  if (meta.capability?.module !== 'capability.mjs' || !unitFile(dir, 'capability.mjs')) {
    throw new Error(`${meta.name}.capability.module 必须指向单元内的 capability.mjs`);
  }
  const { module } = await importFile(file);
  if (Object.hasOwn(module, 'standalone') || Object.hasOwn(meta.capability, 'standalone')) {
    throw new Error(`${meta.name} 使用旧 standalone 声明，请将独立入口迁移到 standalone.mjs`);
  }
  const use = module.default;
  validateModule(use, meta.name);
  if (!text(use.id)) throw new Error(`${meta.name} 需要非空的模块 id`);
  const entry = path.join(dir, 'standalone.mjs');
  if (!fs.lstatSync(entry, { throwIfNoEntry: false })) return { use };
  if (!unitFile(dir, 'standalone.mjs')) throw new Error(`${meta.name}.standalone.mjs 必须是单元内的文件`);
  const { module: declaration } = await importFile(entry);
  const spec = declaration.default;
  if (!object(spec) || Object.keys(declaration).length !== 1 || Object.keys(spec).some(k => !['intent', 'guide'].includes(k))) {
    throw new Error(`${meta.name}.standalone.mjs 必须仅默认导出 { intent, guide }`);
  }
  if (!Object.hasOwn(spec, 'intent') || !text(spec.intent)) throw new Error(`${meta.name}.standalone.intent 必须是非空字符串`);
  if (!Object.hasOwn(spec, 'guide') || !unitFile(dir, spec.guide)) throw new Error(`${meta.name}.standalone.guide 必须指向单元内存在的文件`);
  return { use, intent: spec.intent, guide: path.resolve(dir, spec.guide) };
}

export async function discoverCapabilities(root, base, metas = installedSkillMetas(base)) {
  if (fs.existsSync(path.join(root, 'workflow-run/capabilities.json'))) {
    throw new Error('请将 workflow-run/capabilities.json 中需要公开的单元移入 workflow-run/assembly.mjs 的 export const standalone 数组，再移走旧配置');
  }
  const units = new Map();
  const moduleIds = new Set();
  for (const meta of metas) {
    if (!Object.hasOwn(meta, 'capability')) {
      if (['capability.mjs', 'standalone.mjs'].some(name => fs.existsSync(path.join(base, meta.name, name)))) {
        throw new Error(`${meta.name}/skill.json 缺少 capability.module 声明`);
      }
      continue;
    }
    const unit = await readUnit(base, meta);
    if (units.has(meta.name) || moduleIds.has(unit.use.id)) throw new Error(`能力标识重复：${meta.name} / ${unit.use.id}`);
    units.set(meta.name, unit);
    moduleIds.add(unit.use.id);
  }
  return units;
}

// 项目装配在运行时加载。首次安装时它引用的项目内模块可能尚未落盘。
export async function projectCapabilities(root, { base = path.dirname(resolveProfileDir(root).dir), assembly } = {}) {
  const units = await discoverCapabilities(root, base);
  const file = path.resolve(root, assembly ?? 'workflow-run/assembly.mjs');
  const loaded = assembly !== undefined || fs.existsSync(file) ? await importFile(file) : null;
  const declaration = loaded?.module;
  const ids = declaration && Object.hasOwn(declaration, 'standalone') ? declaration.standalone : [];
  if (!Array.isArray(ids)) throw new Error(`${file} 的 standalone 必须是能力单元名称数组`);
  const published = new Map();
  for (const id of ids) {
    if (!units.has(id)) throw new Error(`${file} 发布了未安装的能力单元 ${id}`);
    if (!units.get(id).guide) throw new Error(`${id} 缺少 standalone.mjs，只能挂载`);
    if (published.has(id)) throw new Error(`${file} 的 standalone 重复发布 ${id}`);
    published.set(id, units.get(id));
  }
  return { units, published, declaration, digest: loaded?.digest };
}

export async function publishedTools(root, { id, activeBase, inputs } = {}) {
  const installs = findManifests(root);
  const install = installs.find(item => activeBase && fs.realpathSync(item.base) === activeBase);
  const base = install?.base ?? path.dirname(resolveProfileDir(root).dir);
  const { published } = await projectCapabilities(root, { base });
  const relative = file => path.relative(root, file).split(path.sep).join('/');
  const entry = relative(path.join(base, 'workflow', 'SKILL.md'));
  const describe = ([name, unit]) => ({ id: name, intent: unit.intent, entry, guide: relative(unit.guide) });
  if (id === undefined) {
    if (inputs !== undefined) throw new Error('调用独立工具需要指定单元名');
    return [...published].map(describe).sort((a, b) => a.id.localeCompare(b.id));
  }
  const unit = published.get(id);
  if (!unit) throw new Error(`当前项目没有公开的独立工具 ${id}`);
  if (inputs === undefined) return { ...describe([id, unit]), instructions: fs.readFileSync(unit.guide, 'utf8') };
  validateValues(unit.use.inputs, inputs, id);
  const result = await unit.use.run({ root }, inputs);
  if (result?.status !== 'ok') throw new Error(result?.reason || `${id} 独立调用需要返回 ok 和命名输出`);
  validateValues(unit.use.outputs, result.outputs, id);
  return result.outputs;
}
