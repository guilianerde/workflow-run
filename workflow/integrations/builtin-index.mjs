import fs from 'node:fs';
import { definitions } from '../core/registry/identity.mjs';

export const indexFile = new URL('../builtin-ids.json', import.meta.url);

export function indexOf(core) {
  const registry = definitions();
  registry.check(core);
  const { nodes, steps, capabilities } = registry.catalog;
  return { nodes: [...nodes.keys()].sort(), modules: [...new Set([...steps.keys(), ...capabilities.keys()])].sort() };
}

export function verifyIndex(core) {
  const actual = JSON.parse(fs.readFileSync(indexFile, 'utf8'));
  if (JSON.stringify(actual) !== JSON.stringify(indexOf(core))) {
    throw new Error('内置模块 ID 索引与装配不符，请运行 npm run build:workflow-index');
  }
}

// 已加载的声明由注册表比较完整定义。未选中的内置 ID 仍被保留，无需执行其他流程。
export function checkReservedIds(initial, catalog) {
  const index = JSON.parse(fs.readFileSync(indexFile, 'utf8'));
  for (const [kind, entries] of [['nodes', catalog.nodes], ['modules', catalog.steps], ['modules', catalog.capabilities]]) {
    for (const id of entries.keys()) {
      if (index[kind].includes(id) && !initial[kind].includes(id)) {
        throw new Error(`${kind === 'nodes' ? '节点' : '模块'} ${id} 与内置定义冲突，特异化请使用新 ID`);
      }
    }
  }
}
