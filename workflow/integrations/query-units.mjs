import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { resolveProfileDir } from '../lib/project.mjs';
import { addQueryStep } from '../flows/query-step.mjs';

export function projectUnits(root) {
  return { addQueryStep, async loadCapability(id) {
    if (typeof id !== 'string' || !/^[a-z][a-z0-9-]*$/.test(id)) throw new Error('能力单元名称无效');
    const base = path.dirname(resolveProfileDir(root).dir);
    const dir = path.join(base, id);
    const file = path.join(dir, 'skill.json');
    if (!fs.existsSync(file)) throw new Error(`未安装能力单元 ${id}（${base}）`);
    const meta = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (meta.name !== id || meta.capability?.module !== 'capability.mjs') throw new Error(`${id} 缺少能力单元声明`);
    return (await import(pathToFileURL(path.join(dir, meta.capability.module)))).default;
  } };
}
