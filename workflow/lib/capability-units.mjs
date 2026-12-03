import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { validateModule } from '../core/assembly.mjs';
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

function guideInside(dir, guide) {
  if (!text(guide) || path.isAbsolute(guide) || path.win32.isAbsolute(guide)) return false;
  try {
    const file = fs.realpathSync(path.resolve(dir, guide));
    const rel = path.relative(fs.realpathSync(dir), file);
    return rel !== '..' && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel) && fs.statSync(file).isFile();
  } catch { return false; }
}

function standaloneDeclaration(dir, meta, unitModule) {
  const field = meta.name + '.standalone';
  const fromModule = Object.hasOwn(unitModule, 'standalone');
  const value = fromModule ? unitModule.standalone : meta.capability.standalone;
  if (!object(value)) throw new Error(`${field} 必须显式声明为对象`);
  // 旧版的 SKILL.md 随入口开关发布，隐藏后仍须允许挂载同一模块。
  if (!fromModule && !Object.hasOwn(value, 'supported') && typeof value.visibleToAgent === 'boolean' && text(value.intent)) {
    return { supported: true, visibleToAgent: value.visibleToAgent, intent: value.intent, guide: 'SKILL.md' };
  }
  if (!Object.hasOwn(value, 'supported') || typeof value.supported !== 'boolean') throw new Error(`${field}.supported 必须是布尔值`);
  if (!value.supported) {
    const extra = Object.keys(value).find(key => key !== 'supported');
    if (extra !== undefined) throw new Error(`${field} 仅供挂载，不能声明 ${field}.${extra}`);
    return { supported: false };
  }
  if (!Object.hasOwn(value, 'visibleToAgent') || typeof value.visibleToAgent !== 'boolean') throw new Error(`${field}.visibleToAgent 必须是布尔值`);
  if (!Object.hasOwn(value, 'intent') || !text(value.intent)) throw new Error(`${field}.intent 必须是非空字符串`);
  if (!Object.hasOwn(value, 'guide') || !guideInside(dir, value.guide)) throw new Error(`${field}.guide 必须指向单元内存在的文件`);
  return { supported: true, visibleToAgent: value.visibleToAgent, intent: value.intent, guide: value.guide };
}

// 安装时校验完整包目录。装配时，项目配置也可能包含此宿主未选装的单元。
export async function capabilityRegistry(root, base, metas = installedSkillMetas(base), { completeCatalog = false } = {}) {
  const units = new Map();
  for (const meta of metas) {
    if (!Object.hasOwn(meta, 'capability')) continue;
    const dir = path.join(base, meta.name);
    const file = path.join(dir, 'capability.mjs');
    if (meta.capability?.module !== 'capability.mjs' || !fs.statSync(file, { throwIfNoEntry: false })?.isFile()) {
      throw new Error(`${meta.name}.capability.module 必须指向单元内的 capability.mjs`);
    }
    const url = pathToFileURL(file);
    url.searchParams.set('version', hash(fs.readFileSync(file)));
    const unitModule = await import(url);
    const standalone = standaloneDeclaration(dir, meta, unitModule);
    validateModule(unitModule.default, meta.name + '.capability.module');
    units.set(meta.name, { use: unitModule.default, standalone, visible: standalone.supported && standalone.visibleToAgent });
  }
  const file = path.join(root, 'workflow-run', 'capabilities.json');
  if (!fs.existsSync(file)) return units;
  const overrides = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (!object(overrides)) throw new Error(`${file} 需要能力单元名称与覆盖声明`);
  for (const [id, override] of Object.entries(overrides)) {
    const unit = units.get(id);
    if (!unit && completeCatalog) throw new Error(`${file} 未知能力单元 ${id}`);
    if (!object(override) || Object.keys(override).length !== 1 || !object(override.standalone) ||
        Object.keys(override.standalone).length !== 1 || typeof override.standalone.visibleToAgent !== 'boolean') {
      throw new Error(`${file} 中 ${id} 需要布尔值 standalone.visibleToAgent`);
    }
    if (!unit) continue;
    if (!unit.standalone.supported && override.standalone.visibleToAgent) {
      throw new Error(`${file} 不能开启 ${id}.standalone.visibleToAgent，该单元声明了 supported: false`);
    }
    unit.visible = override.standalone.visibleToAgent;
  }
  return units;
}

export async function publishedTools(root, { id, activeBase } = {}) {
  const installs = findManifests(root);
  const install = installs.find(item => activeBase && fs.realpathSync(item.base) === activeBase) ?? installs[0];
  const base = install?.base ?? path.dirname(resolveProfileDir(root).dir);
  const units = await capabilityRegistry(root, base);
  const relative = file => path.relative(root, file).split(path.sep).join('/');
  const tools = [];
  for (const [name, { standalone, visible }] of units) {
    if (!visible || install?.m.skills[name]?.standalone?.visibleToAgent === false) continue;
    const guide = path.join(base, name, standalone.guide);
    if (!fs.existsSync(guide)) continue; // 已收起的旧版独立入口。
    const skill = path.join(base, name, 'SKILL.md');
    tools.push({ id: name, intent: standalone.intent, entry: relative(fs.existsSync(skill) ? skill : guide), guide: relative(guide) });
  }
  if (id === undefined) return tools.sort((a, b) => a.id.localeCompare(b.id));
  const tool = tools.find(item => item.id === id);
  if (!tool) throw new Error(`当前项目没有公开的独立工具 ${id}`);
  return { ...tool, instructions: fs.readFileSync(path.resolve(root, tool.guide), 'utf8') };
}
