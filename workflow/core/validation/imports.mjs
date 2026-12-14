import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parse } from '../../vendor/acorn/acorn.mjs';
import { ownerOf, packageRoot } from '../registry/ownership.mjs';

const methods = new Set(['run', 'resume', 'recover']);
const declarations = new Set(['ImportDeclaration', 'ExportAllDeclaration', 'ExportNamedDeclaration', 'ImportExpression']);
const member = node => node.computed ? node.property.value : node.property.name;

// 快照和归属检查共用语法树提取规则，不执行被引用的模块，也不求值计算路径。
export function importsOf(source, file) {
  let tree;
  try { tree = parse(source, { ecmaVersion: 'latest', sourceType: 'module' }); }
  catch (error) { throw new Error(file + ' 无法解析模块：' + error.message, { cause: error }); }
  const imports = [];
  const calls = new Set();
  const forwarded = new Set();
  function visit(node, executing = false) {
    if (node.type === 'Property' && methods.has(node.key.name ?? node.key.value)) executing = true;
    if (node.type === 'CallExpression' && node.callee.type === 'MemberExpression' && methods.has(member(node.callee))) {
      calls.add(node.callee.object.name);
    }
    if (node.type === 'ExportDefaultDeclaration' && node.declaration.type === 'Identifier') forwarded.add(node.declaration.name);
    if (node.type === 'ExportSpecifier') forwarded.add(node.local.name);
    if (declarations.has(node.type)) {
      const ref = node.source;
      const specifier = ref?.type === 'TemplateLiteral' && !ref.expressions.length ? ref.quasis[0].value.cooked : ref?.value;
      if (typeof specifier === 'string' && /^(?:\.|\/|file:)/.test(specifier)) {
        const target = fileURLToPath(new URL(specifier, pathToFileURL(file)));
        const names = node.type === 'ImportDeclaration' ? node.specifiers.map(s => s.local.name) : [];
        imports.push({ specifier, target, names, executing, reexport: node.type.startsWith('Export') });
      }
    }
    for (const child of Object.values(node)) {
      if (Array.isArray(child)) {
        for (const item of child) if (item?.type) visit(item, executing);
      } else if (child?.type) visit(child, executing);
    }
  }
  visit(tree);
  for (const item of imports) {
    item.executing ||= item.names.some(name => calls.has(name));
    item.reexport ||= item.names.some(name => forwarded.has(name));
  }
  return imports;
}

function inside(dir, file) {
  const rel = path.relative(dir, file);
  return !path.isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + path.sep);
}

// 入口只对所属组合层公开。子模块可读取上层共享代码，不能访问同级私有文件。
function allows(from, to, target) {
  if (from.directory === to.directory) return true;
  if (target === to.entry) {
    if (to.kind === 'workflows') return from.kind === 'core';
    if (to.kind === 'capabilities' && to.parent.kind === 'core') return !['steps', 'capabilities'].includes(from.kind);
    if (to.shared && inside(to.parent.directory, from.directory)) {
      if (to.kind === 'nodes') return ['core', 'workflows'].includes(from.kind);
      if (to.kind === 'steps') return from.kind === 'nodes';
    }
    return to.parent?.directory === from.directory;
  }
  if (!inside(to.directory, from.directory)) return false;
  const area = path.relative(to.directory, target).split(path.sep)[0];
  return !['internal', 'guides', 'rules'].includes(area);
}

// 每条边都核对文件归属。经辅助文件转接仍保留调用方，进入合法模块入口才切换归属。
export function importChecker(root, workflowId) {
  const graph = new Map();
  const checked = new Set();
  function check(file, caller) {
    const from = ownerOf(root, file);
    caller ??= from;
    const key = caller.directory + '\0' + file;
    if (checked.has(key)) return;
    checked.add(key);
    if (!graph.has(file)) graph.set(file, importsOf(fs.readFileSync(file, 'utf8'), file));
    for (const { target: name, specifier, executing, reexport } of graph.get(file)) {
      const exists = fs.existsSync(name);
      const target = exists ? fs.realpathSync(name) : name;
      if (target !== name && inside(root, name)) throw new Error(file + ' 引用越界文件 ' + specifier);
      const base = inside(root, target) ? root : inside(packageRoot, target) ? packageRoot : null;
      const where = file + ' 引用 ' + specifier;
      if ((caller.kind === 'steps' || executing) && path.basename(target) === 'capability.mjs') {
        throw new Error(where + '：' + caller.id + ' 禁止直接执行能力，请声明 uses 并通过 ctx.call 调用');
      }
      if (!base) continue;
      const [area, id] = path.relative(base, target).split(path.sep);
      if (area === 'core') {
        if (target !== path.join(base, 'core', 'api.mjs') && target !== path.join(base, 'core', 'index.mjs')) {
          throw new Error(where + '：引用核心私有模块，请使用 core/api.mjs 或 core/index.mjs');
        }
        continue;
      }
      const to = ownerOf(base, target);
      if (path.basename(target) === 'standalone.mjs') throw new Error(where + '：standalone.mjs 仅供独立入口发现');
      if (!allows(from, to, target) || !allows(caller, to, target)) {
        const boundary = area === 'workflows' && !inside(path.join(base, area, id), file) ? '跨流程' : '跨模块';
        throw new Error(file + ' ' + boundary + '引用私有模块 ' + specifier + '，请使用所属层级的公开入口或提取至 shared/');
      }
      if (reexport && file === from.entry && to.parent?.directory === from.directory && !to.shared) {
        throw new Error(where + '：入口不能转发下层私有模块，请通过命名端口公开结果');
      }
      if (base !== root || !exists || !/\.m?js$/.test(target)) continue;
      if (workflowId && area === 'workflows' && id !== workflowId) continue;
      if (base === packageRoot && ['lib', 'scripts', 'integrations'].includes(area)) continue;
      check(target, target === to.entry ? to : caller);
    }
  }
  return file => check(file);
}
