import fs from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { validateLayout } from '../core/validation/layout.mjs';
import { importFile, snapshotLoader } from '../core/registry/snapshot.mjs';
import * as api from '../core/api.mjs';
import { defineStandalone, validateModule, validateValues } from '../core/contracts/index.mjs';
import { projectUnitsAt, registerUnit } from '../core/registry/capabilities.mjs';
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

function register(units, base, meta, loadProjectFile) {
  const dir = path.join(base, meta.name);
  registerUnit(units, meta.name, async () => {
    const file = path.join(dir, 'capability.mjs');
    if (['SKILL.md', 'SKILL.md.tpl'].some(name => fs.existsSync(path.join(dir, name)))) {
      throw new Error(meta.name + ' 能力单元不能混装宿主入口');
    }
    if (meta.capability?.module !== 'capability.mjs' || !unitFile(dir, 'capability.mjs')) {
      throw new Error(`${meta.name}.capability.module 必须指向单元内的 capability.mjs`);
    }
    return { file, ...await standalone(dir, meta) };
  }, async file => {
    const { module, digest } = await (loadProjectFile ?? importFile)(file);
    if (Object.hasOwn(module, 'standalone') || Object.hasOwn(meta.capability, 'standalone')) {
      throw new Error(`${meta.name} 使用旧 standalone 声明，请将独立入口迁移到 standalone.mjs`);
    }
    const use = typeof module.default === 'function' ? module.default(api) : module.default;
    validateModule(use, meta.name);
    if (!text(use.id)) throw new Error(`${meta.name} 需要非空的模块 id`);
    const implementation = { ...use, config: { sourceDigest: digest, declared: use.config ?? null } };
    if (loadProjectFile && use.id !== meta.name) throw new Error(meta.name + ' 目录与能力模块 ID 不一致');
    return implementation;
  });
}

async function standalone(dir, meta) {
  const entry = path.join(dir, 'standalone.mjs');
  const exists = () => fs.lstatSync(entry, { throwIfNoEntry: false });
  const stale = () => { throw new Error(meta.name + ' 能力指引已变化，请加载原装配'); };
  if (!exists()) return { guideDigest: () => exists() ? stale() : null };
  if (!unitFile(dir, 'standalone.mjs')) throw new Error(`${meta.name}.standalone.mjs 必须是单元内的文件`);
  const source = fs.readFileSync(entry, 'utf8');
  const { module: declaration } = await importFile(entry);
  const spec = declaration.default;
  if (!object(spec) || Object.keys(declaration).length !== 1 || Object.keys(spec).some(k => !['intent', 'guide'].includes(k))) {
    throw new Error(`${meta.name}.standalone.mjs 必须仅默认导出 { intent, guide }`);
  }
  if (!Object.hasOwn(spec, 'intent') || !text(spec.intent)) throw new Error(`${meta.name}.standalone.intent 必须是非空字符串`);
  if (!Object.hasOwn(spec, 'guide') || !unitFile(dir, spec.guide)) throw new Error(`${meta.name}.standalone.guide 必须指向单元内存在的文件`);
  defineStandalone(spec);
  const guide = path.resolve(dir, spec.guide);
  const relative = path.relative(dir, guide).split(path.sep).join('/');
  // 长驻运行器不能把旧声明与新文件混用。重新装配后仅比较有效用途、路径和正文。
  function guideDigest() {
    if (!unitFile(dir, 'standalone.mjs') || fs.readFileSync(entry, 'utf8') !== source || !unitFile(dir, spec.guide)) stale();
    return [spec.intent, relative, createHash('sha256').update(fs.readFileSync(guide)).digest('hex')];
  }
  return { intent: spec.intent, guide, guideDigest };
}

export async function discoverCapabilities(root, base, metas = installedSkillMetas(base), { lazy = false, supplied } = {}) {
  if (fs.existsSync(path.join(root, 'workflow-run/capabilities.json'))) {
    throw new Error('请将 workflow-run/capabilities.json 中需要公开的单元移入 workflow-run/assembly.mjs 的 export const standalone 数组，再移走旧配置');
  }
  const units = new Map(supplied);
  for (const meta of metas) {
    if (!Object.hasOwn(meta, 'capability')) {
      if (['capability.mjs', 'standalone.mjs'].some(name => fs.existsSync(path.join(base, meta.name, name)))) {
        throw new Error(`${meta.name}/skill.json 缺少 capability.module 声明`);
      }
      continue;
    }
    if (!supplied?.has(meta.name)) register(units, base, meta);
  }
  if (!lazy) for (const unit of units.values()) await unit.load();
  return units;
}

// 项目装配在运行时加载。首次安装时它引用的项目内模块可能尚未落盘。
export async function projectCapabilities(root, { base, assembly, units: supplied, lazy = false, workflowId } = {}) {
  const home = path.resolve(root, 'workflow-run');
  validateLayout(home, undefined, { workflowId, assembly });
  base ??= path.dirname(resolveProfileDir(root).dir);
  const units = await discoverCapabilities(root, base, undefined, { lazy, supplied });
  const local = projectUnitsAt(root);
  const file = path.resolve(root, assembly ?? 'workflow-run/assembly.mjs');
  const hasAssembly = assembly !== undefined || fs.existsSync(file);
  const entries = local.map(meta => path.join(home, 'capabilities', meta.name, 'capability.mjs'));
  if (hasAssembly) entries.push(file);
  const load = local.length ? snapshotLoader(home, entries, workflowId) : entry => importFile(entry, { workflowId });
  for (const meta of local) {
    register(units, path.join(home, 'capabilities'), meta, load);
    if (!lazy) await units.get(meta.name).load();
  }
  const loaded = hasAssembly ? await load(file) : null;
  const declaration = loaded?.module;
  if (declaration && Object.keys(declaration).some(key => !['default', 'standalone'].includes(key))) {
    throw new Error(file + ' 只能导出 default 和 standalone');
  }
  const ids = declaration && Object.hasOwn(declaration, 'standalone') ? declaration.standalone : [];
  if (!Array.isArray(ids)) throw new Error(`${file} 的 standalone 必须是能力单元名称数组`);
  const published = new Map();
  for (const id of ids) {
    if (!units.has(id)) throw new Error(`${file} 发布了未安装的能力单元 ${id}`);
    await units.get(id).describe();
    if (!units.get(id).guide) throw new Error(`${id} 缺少 standalone.mjs，只能挂载`);
    if (published.has(id)) throw new Error(`${file} 的 standalone 重复发布 ${id}`);
    published.set(id, units.get(id));
  }
  return { units, published, declaration, fingerprint: loaded?.fingerprint };
}

export async function publishedTools(root, { id, activeBase, inputs } = {}) {
  const installs = findManifests(root);
  const install = installs.find(item => activeBase && fs.realpathSync(item.base) === activeBase);
  const base = install?.base ?? path.dirname(resolveProfileDir(root).dir);
  const { published } = await projectCapabilities(root, { base, lazy: true });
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
  await unit.load();
  validateValues(unit.use.inputs, inputs, id);
  const result = await unit.use.run({ root }, inputs);
  if (result?.status !== 'ok') throw new Error(result?.reason || `${id} 独立调用需要返回 ok 和命名输出`);
  validateValues(unit.use.outputs, result.outputs, id);
  return result.outputs;
}
