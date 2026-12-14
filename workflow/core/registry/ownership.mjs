import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkId, fail } from '../contracts/index.mjs';

export const packageRoot = path.resolve(fileURLToPath(new URL('../../', import.meta.url)));
export const entrypoints = Object.freeze({ workflows: 'workflow.mjs', nodes: 'node.mjs', steps: 'step.mjs', capabilities: 'capability.mjs' });
const builtin = JSON.parse(fs.readFileSync(path.join(packageRoot, 'builtin-ids.json'), 'utf8'));

// 记录只在核心内部产生。目录决定父模块，挂载名和位置不参与资源路径解析。
export function ownerOf(root, file) {
  const origin = root === packageRoot ? 'builtin' : 'project';
  let owner = { directory: root, kind: 'core', id: 'core', origin, entry: path.join(root, 'assembly.mjs') };
  const parts = path.relative(root, file).split(path.sep);
  for (let i = 0; i < parts.length - 2; i++) {
    const kind = parts[i];
    if (!Object.hasOwn(entrypoints, kind)) continue;
    const id = parts[++i];
    const directory = path.join(root, ...parts.slice(0, i + 1));
    owner = { kind, id, origin, directory, entry: path.join(directory, entrypoints[kind]), parent: owner,
      shared: parts[i - 2] === 'shared' };
  }
  return owner;
}

export function checkProjectDirectory(kind, id, folder) {
  const ids = kind === 'nodes' ? builtin.nodes : builtin.modules;
  if (ids.includes(id)) fail(folder, '项目目录不能覆盖内置模块的私有资源，特异化请使用新 ID');
}

export function nodeOwners(root, workflows) {
  const project = path.resolve(root, 'workflow-run');
  const owners = new Map();
  for (const flow of workflows) {
    if (!Array.isArray(flow.nodes)) continue;
    for (const position of flow.nodes) {
      const use = position?.use;
      if (!use) continue;
      checkId(use.id, flow.id + '.nodes');
      const base = builtin.nodes.includes(use.id) ? packageRoot : project;
      for (const prefix of ['shared', path.join('workflows', flow.id)]) {
        const relative = path.join(prefix, 'nodes', use.id);
        const local = path.join(project, relative);
        if (base === packageRoot && fs.existsSync(local)) checkProjectDirectory('nodes', use.id, local);
        const directory = path.join(base, relative);
        if (!fs.existsSync(directory)) continue;
        const old = owners.get(use.id);
        if (old && old.directory !== directory) fail(use.id, '节点资源目录重复，请统一放入 shared/nodes/' + use.id);
        const owner = ownerOf(base, path.join(directory, 'node.mjs'));
        owners.set(use.id, Object.freeze({ ...owner, version: use.version, base, relative }));
      }
    }
  }
  return owners;
}
