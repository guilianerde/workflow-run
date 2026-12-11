import { addQueryStep } from '../flows/query-step.mjs';

export function projectUnits(units) {
  return { addQueryStep, async loadCapability(id) {
    if (typeof id !== 'string' || !/^[a-z][a-z0-9-]*$/.test(id)) throw new Error('能力单元名称无效');
    if (!units.has(id)) throw new Error(`未安装能力单元 ${id}`);
    return units.get(id).use;
  } };
}
