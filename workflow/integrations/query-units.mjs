import { withQueryNode } from './query-step.mjs';
import { withCodeStyle } from './code-style.mjs';
import { withStandards } from './standards.mjs';
import * as definitions from '../core/api.mjs';
import { editAssembly } from '../core/assembly/edit.mjs';

export function projectUnits(units, root, core, registry, workflowId, variants) {
  const api = {
    workflowId, ...definitions, ...editAssembly(core, registry),
    async loadCapability(id) {
      if (typeof id !== 'string' || !/^[a-z][a-z0-9-]*$/.test(id)) throw new Error('能力单元名称无效');
      if (!units.has(id)) throw new Error(`未安装能力单元 ${id}`);
      const { use } = await units.get(id).load();
      return registry.registrations.registerCapability(use);
    },
  };
  const integrations = { withQueryNode, withStandards: definition => withStandards(root, definition, workflowId),
    withCodeStyle: (definition, options) => withCodeStyle(root, definition, workflowId, variants, options) };
  return { api, integrations };
}
