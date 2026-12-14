import fs from 'node:fs';
import path from 'node:path';
import { packageRoot as home, entrypoints, checkProjectDirectory } from '../registry/ownership.mjs';
import { importChecker } from './imports.mjs';

function modules(base, area, visit, only) {
  const dir = path.join(base, area);
  if (!fs.existsSync(dir)) return;
  for (const item of fs.readdirSync(dir, { withFileTypes: true })) {
    if (item.name.startsWith('.') || (only && item.name !== only)) continue;
    const folder = path.join(dir, item.name);
    const entry = entrypoints[area];
    if (!item.isDirectory() || !fs.lstatSync(path.join(folder, entry), { throwIfNoEntry: false })?.isFile()) {
      throw new Error(folder + ' 缺少 ' + entry);
    }
    visit(folder, item.name);
  }
}

export function validateLayout(root = home, definitions, { registrationOnly = false, catalog, workflowId, assembly } = {}) {
  if (!fs.existsSync(root)) return [];
  root = fs.realpathSync(root);
  const ids = [];
  const privateDirs = new Map();
  function claim(kind, id, folder) {
    if (root !== home) checkProjectDirectory(kind, id, folder);
    const key = (kind === 'nodes' ? '节点 ' : '模块 ') + id;
    if (privateDirs.has(key) && privateDirs.get(key) !== folder) {
      throw new Error(folder + ' ' + key + ' 资源归属重复，已属于 ' + privateDirs.get(key));
    }
    privateDirs.set(key, folder);
  }
  // 单独注册、尚未挂载的定义仍可保留。别处的挂载不能替本目录登记。
  function localCapabilities(base, definition) {
    modules(base, 'capabilities', (folder, id) => {
      claim('capabilities', id, folder);
      const uses = scope => scope?.shared?.some(s => s.use.id === id);
      if (!definitions || uses(definition)) return;
      if (!catalog?.capabilities.has(id) || [...catalog.nodes.values(), ...catalog.workflows.values()].some(uses)) {
        throw new Error(folder + ' 能力目录未注册或归属不符');
      }
    });
  }
  modules(root, 'workflows', (flow, name) => {
    ids.push(name);
    const registered = catalog?.workflows.get(name) ?? definitions?.find(f => f.id === name);
    if (definitions && !registered) throw new Error(name + ' 流程目录未注册');
    localCapabilities(flow, registered);
    nodes(flow, registered?.nodes);
  }, workflowId);
  function nodes(base, positions) {
    modules(base, 'nodes', (folder, id) => {
      claim('nodes', id, folder);
      const uses = positions?.filter(p => p.use.id === id).map(p => p.use);
      if (uses && !uses.length && catalog?.nodes.has(id)) uses.push(catalog.nodes.get(id));
      if (workflowId && definitions && !uses?.length && base === path.join(root, 'shared')) return;
      if (definitions && !uses?.length) throw new Error(folder + ' 未注册节点目录 ' + id);
      localCapabilities(folder, uses?.[0]);
      modules(folder, 'steps', (step, stepId) => {
        claim('steps', stepId, step);
        const hasStep = node => node.steps?.some(s => s.use.id === stepId);
        if (!definitions || uses?.some(hasStep)) return;
        if (!catalog?.steps.has(stepId) || [...catalog.nodes.values()].some(hasStep)) {
          throw new Error(step + ' 步骤目录未注册或归属不符');
        }
      });
    });
  }
  nodes(path.join(root, 'shared'), definitions?.flatMap(flow => flow.nodes));
  if (registrationOnly) return ids;
  modules(root, 'capabilities', (dir, id) => claim('capabilities', id, dir));
  modules(path.join(root, 'shared'), 'steps', (dir, id) => claim('steps', id, dir));
  checkSources(root, workflowId, assembly);
  return ids;
}

export function checkSources(root, workflowId, custom) {
  if (!fs.existsSync(root)) return;
  root = fs.realpathSync(root);
  const check = importChecker(root, workflowId);
  const assembly = path.join(root, 'assembly.mjs');
  if (fs.existsSync(assembly)) {
    if (fs.realpathSync(assembly) !== assembly) throw new Error('插件文件越界 ' + assembly);
    check(assembly);
  }
  if (custom) check(fs.realpathSync(path.resolve(root, '..', custom)));
  for (const area of ['workflows', 'capabilities', 'shared', 'rules', 'guides']) {
    const base = area === 'workflows' && workflowId ? path.join(root, area, workflowId) : path.join(root, area);
    if (!fs.existsSync(base)) continue;
    if (fs.realpathSync(base) !== base) throw new Error('插件目录越界 ' + base);
    for (const name of fs.readdirSync(base, { recursive: true })) {
      const file = path.join(base, name);
      if (fs.realpathSync(file) !== file) throw new Error('插件文件越界 ' + file);
      if (!fs.statSync(file).isFile()) continue;
      const standalone = area === 'capabilities' && name.split(path.sep).length === 2;
      if (['skill.json', 'SKILL.md', 'SKILL.md.tpl'].includes(path.basename(file)) ||
          (!standalone && path.basename(file) === 'standalone.mjs')) throw new Error('内部资源不能注册宿主入口 ' + file);
      if (/\.m?js$/.test(file)) check(file);
    }
  }
}
