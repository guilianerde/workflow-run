import path from 'node:path';
import { validateLayout } from './layout.mjs';
import { builtins } from '../../assembly.mjs';
import { compileAssembly } from '../assembly/index.mjs';
import { verifyIndex } from '../../integrations/builtin-index.mjs';
import { loadProject } from '../../integrations/project.mjs';
import { findManifests } from '../../lib/project.mjs';

export function validatePackage() {
  validateLayout();
  compileAssembly(builtins);
  verifyIndex(builtins);
  const ids = validateLayout(undefined, builtins.workflows, { registrationOnly: true });
  const expected = builtins.workflows.map(flow => flow.id).sort();
  if (ids.sort().join(',') !== expected.join(',')) throw new Error('内置流程目录与注册标识不一致');
}

export async function validateProject(root, units) {
  validatePackage();
  // 安装可能正从独立副本合并配置。按每个安装目录验证候选，无需提前选定个人画像。
  const bases = units ? findManifests(root).map(m => m.base) : [undefined];
  if (!bases.length) bases.push(path.join(root, '.agents/skills'));
  let runner;
  for (const base of bases) runner = await loadProject(root, { base, units, validateAll: true });
  return { ok: true, protocol: 3, workflows: runner.definitions().map(flow => flow.id) };
}
