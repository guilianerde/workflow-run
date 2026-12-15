import { WorkflowError, WORKFLOW_ERROR_CODES } from '../core/errors.mjs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { importFile } from '../core/registry/snapshot.mjs';
import { projectCapabilities } from '../lib/capability-units.mjs';
import { checkId } from '../core/contracts/index.mjs';
import { compileAssembly } from '../core/assembly/index.mjs';
import { createRunner } from '../core/runtime/runner.mjs';
import { definitions } from '../core/registry/identity.mjs';
import { validateLayout } from '../core/validation/layout.mjs';
import { builtinCore, builtinEntries } from '../assembly.mjs';
import { checkReservedIds, indexOf } from './builtin-index.mjs';
import { projectUnits } from './query-units.mjs';

export function normalizeRoot(root) {
  if (typeof root !== 'string' || !root.trim() || !path.isAbsolute(root)) {
    throw new WorkflowError(
      WORKFLOW_ERROR_CODES.PROJECT_ROOT_INVALID,
      'root 必须是明确的绝对项目路径',
    );
  }
  return path.resolve(root);
}

export function loadRunner(root, options = {}) {
  const { assembly, workflowId, validateAll } = typeof options === 'string' ? { assembly: options } : options;
  return loadProject(root, { assembly, workflowId, validateAll });
}

// SDK 的文件入口和 CLI 使用相同的加载器。同步 SDK 直接使用调用方提供的声明。
async function loadBuiltins(selected, variants) {
  const ids = selected ? [selected].filter(id => Object.hasOwn(builtinEntries, id)) : Object.keys(builtinEntries);
  const workflows = await Promise.all(ids.map(async id => {
    const file = fileURLToPath(new URL(`../workflows/${id}/workflow.mjs`, import.meta.url));
    const { module } = await importFile(file);
    if (module.withStyle) variants.set(id, module.withStyle);
    const flow = module[builtinEntries[id]];
    if (flow?.id !== id) throw new Error(id + ' 目录与流程 ID 不一致');
    return flow;
  }));
  return { ...builtinCore, workflows };
}

export async function loadProject(root, { assembly, base, units: supplied, validateAll = false, workflowId } = {}) {
  const projectRoot = normalizeRoot(root);
  const home = path.join(projectRoot, 'workflow-run');
  const selected = validateAll ? undefined : workflowId;
  if (selected !== undefined) checkId(selected, 'workflowId');
  validateLayout(undefined, undefined, { workflowId: selected });
  const { units, declaration, fingerprint } = await projectCapabilities(projectRoot, { assembly, base, units: supplied, lazy: !validateAll, workflowId: selected });
  const assemble = declaration?.default;
  if (declaration && assemble === undefined && !Object.hasOwn(declaration, 'standalone')) {
    throw new Error('装配模块须默认导出核心定义、装配函数或具名导出 standalone');
  }
  const variants = new Map();
  let core = await loadBuiltins(selected, variants);
  const initial = selected && assemble ? indexOf(core, variants) : null;
  const registry = definitions();
  if (assemble !== undefined) {
    const { api, integrations } = projectUnits(units, projectRoot, core, registry, selected, variants);
    const definition = typeof assemble === 'function' ? await assemble(core, api, integrations) : assemble;
    if (!definition?.workflows) throw new Error('装配模块须提供工作流定义');
    core = definition;
  }
  registry.check(core);
  const { catalog } = registry;
  for (const [id, unit] of units) {
    if (validateAll || catalog.capabilities.has(id) || catalog.steps.has(id)) {
      registry.registrations.registerCapability((await unit.load()).use);
    }
  }
  if (initial) checkReservedIds(initial, catalog);
  if (selected) {
    core = { ...core, workflows: core.workflows.filter(flow => flow.id === selected) };
    if (!core.workflows.length) throw new Error('未知流程 ' + selected + '，请用 flow definitions 查看可用流程');
  }
  validateLayout(home, core.workflows, { registrationOnly: true, catalog, workflowId: selected });
  if (validateAll) {
    for (const flow of catalog.workflows.values()) {
      if (!core.workflows.some(f => f.id === flow.id)) compileAssembly({ ...core, workflows: [flow] }, { root: projectRoot });
    }
  }
  const guides = new Map(), capabilityDigests = new Map();
  for (const { use, guide, intent, guideDigest } of units.values()) {
    if (use && guideDigest) capabilityDigests.set(use.id, guideDigest);
    if (use && guide) guides.set(use.id, { intent, guide: path.relative(projectRoot, guide).split(path.sep).join('/') });
  }
  return createRunner({ root: projectRoot, core, guides, digest: fingerprint }, capabilityDigests);
}
