import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { packageRoot, checkProjectDirectory } from '../registry/ownership.mjs';
import { importsOf } from '../validation/imports.mjs';
import { checkId, defineGuide, defineRule, fail, references, owns, stepFiles } from '../contracts/index.mjs';

function guideReader(base, parts, name, version) {
  const file = path.join(base, ...parts);
  const checked = () => {
    if (!fs.statSync(file, { throwIfNoEntry: false })?.isFile()) fail(name, '指引文件不存在 ' + file);
    if (fs.realpathSync(file) !== path.join(fs.realpathSync(base), ...parts)) fail(name, '指引文件越界 ' + file);
    return file;
  };
  checked();
  return {
    name, version,
    digest: () => createHash('sha256').update(fs.readFileSync(checked())).digest('hex'),
    read() {
      const text = fs.readFileSync(checked(), 'utf8').trim();
      if (!text) fail(name, '指引为空');
      return text;
    },
  };
}

// 只有节点入口实际引用的独立步骤才带私有指引。内联步骤不按同名目录推断资源。
function stepGuide(owner, step) {
  if (!owner || step.on) return;
  const folder = path.join(owner.directory, 'steps', step.use.id);
  if (!fs.existsSync(path.join(folder, 'guide.md'))) return;
  if (owner.origin === 'project') checkProjectDirectory('steps', step.use.id, folder);
  const entry = path.join(folder, 'step.mjs');
  if (!fs.existsSync(entry) || !fs.existsSync(owner.entry)) return;
  if (stepFiles.has(step.use) && stepFiles.get(step.use) !== fs.realpathSync(entry)) return;
  const pending = new Set([owner.entry]);
  for (const file of pending) {
    for (const { target } of importsOf(fs.readFileSync(file, 'utf8'), file)) {
      if (target === entry) return guideReader(owner.base, [owner.relative, 'steps', step.use.id, 'guide.md'], 'step.' + step.use.id, step.use.version);
      if (target.startsWith(owner.directory + path.sep) && /\.m?js$/.test(target) && fs.existsSync(target)) pending.add(target);
    }
  }
}

export function resources(level, scope, root, parts, parent = { guides: {}, rules: {} }, owner) {
  const project = path.resolve(root, 'workflow-run');
  const out = { owner, guides: { ...parent.guides }, rules: { ...parent.rules } };
  for (const kind of ['guides', 'rules']) {
    for (const entry of level[kind] ?? []) {
      const name = scope + '.' + entry?.id;
      checkId(entry?.id, name);
      if (owns(out[kind], name)) fail(name, '重复标识');
      if (kind === 'rules') out.rules[name] = { ...defineRule(entry), name };
      else {
        defineGuide(entry);
        const origin = entry.source ?? 'project';
        if (scope === 'node' && origin !== (owner?.origin ?? 'project')) fail(name, '私有指引来源与节点归属不一致');
        const base = origin === 'builtin' ? packageRoot : project;
        out.guides[name] = guideReader(base, [...(owner ? [owner.relative] : parts), 'guides', entry.file], name, entry.version);
      }
    }
  }
  return out;
}
export function resolveResources(step, available, where) {
  function select(key) {
    return references(step, key, where).map(name => {
      if (!owns(available[key], name)) fail(where, '未注册的 ' + key + ' ' + name);
      return available[key][name];
    });
  }
  const rules = Object.values(available.rules).filter(rule => rule.mandatory);
  const guides = select('guides');
  const own = stepGuide(available.owner, step);
  if (own) guides.push(own);
  return { guides, rules: [...new Set([...rules, ...select('rules')])] };
}
