import fs from 'node:fs';
import path from 'node:path';
import { capabilityRegistry } from '../lib/capability-units.mjs';
import { resolveProfileDir } from '../lib/project.mjs';
import { addQueryStep } from '../flows/query-step.mjs';

export async function projectUnits(root) {
  const base = path.dirname(resolveProfileDir(root).dir);
  const units = await capabilityRegistry(root, base);
  return { addQueryStep, async loadCapability(id) {
    if (typeof id !== 'string' || !/^[a-z][a-z0-9-]*$/.test(id)) throw new Error('能力单元名称无效');
    if (!units.has(id)) {
      if (fs.existsSync(path.join(base, id, 'skill.json'))) throw new Error(`${id} 缺少能力单元声明`);
      throw new Error(`未安装能力单元 ${id}（${base}）`);
    }
    return units.get(id).use;
  } };
}
