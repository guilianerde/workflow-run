import fs from 'node:fs';
import path from 'node:path';
import { definitions } from './identity.mjs';
import { checkId } from '../contracts/index.mjs';

// 目录只提供候选。列独立目录只读声明，普通请求按调用需要导入执行模块。
export function registerUnit(units, id, describe, read) {
  checkId(id, 'capability');
  if (!/^[a-z][a-z0-9-]*$/.test(id)) throw new Error('能力单元名称无效 ' + id);
  if (units.has(id)) throw new Error('能力标识重复：' + id);
  let metadata, loading;
  const unit = {
    describe() {
      return metadata ??= describe().then(info => Object.assign(unit, info));
    },
    load() {
      return loading ??= unit.describe().then(async ({ file }) => {
        const use = await read(file);
        for (const prior of units.values()) {
          if (prior.use?.id === use.id) throw new Error('能力标识重复：' + use.id);
        }
        unit.use = definitions().registrations.registerCapability(use);
        return unit;
      });
    },
  };
  units.set(id, unit);
}

export function projectUnitsAt(root) {
  const dir = path.join(root, 'workflow-run', 'capabilities');
  if (!fs.existsSync(dir)) return [];
  if (fs.lstatSync(dir).isSymbolicLink()) throw new Error('能力目录越界 ' + dir);
  return fs.readdirSync(dir, { withFileTypes: true }).filter(e => !e.name.startsWith('.')).map(entry => {
    if (!entry.isDirectory()) throw new Error('能力必须使用独立目录 ' + entry.name);
    return { name: entry.name, capability: { module: 'capability.mjs' } };
  });
}
