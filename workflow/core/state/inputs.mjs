import { validateValues } from '../contracts/index.mjs';
import { assemblyDigest } from '../registry/identity.mjs';

// 修订以运行入口为单位。先核对全组来源，再在同一写锁内更新全部别名。
export function reviseInputs(state, workflow, visit, changes) {
  if (!visit.key) throw new Error('启动检查使用固定入口，请重新启动');
  const edits = new Map();
  for (const [key, value] of Object.entries(changes)) {
    const ref = visit.bindings[key]?.ref;
    if (!ref?.startsWith('run.input.')) throw new Error(`输入 ${key} 由上游节点提供，请修订其生产者`);
    if (edits.has(ref) && assemblyDigest(value) !== assemblyDigest(edits.get(ref))) throw new Error(ref + ' 同源修订冲突');
    edits.set(ref, value);
  }
  const consumed = origins => Object.values(origins ?? {}).some(source => edits.has(source?.ref));
  for (const [ref, value] of edits) {
    const key = ref.slice('run.input.'.length);
    if (Object.hasOwn(state.inputs, key) && assemblyDigest(value) === assemblyDigest(state.inputs[key])) edits.delete(ref);
  }
  for (const prior of [state.start, ...state.visits.slice(0, -1)]) {
    if (consumed(prior.bindings) || Object.values(prior.steps).some(op => consumed(op.bindings))) {
      throw new Error(`入口已被 ${prior.key ?? 'run.start'} 使用，请按流程返工或重新启动`);
    }
  }
  for (const [ref, value] of edits) {
    const key = ref.slice('run.input.'.length);
    state.inputs[key] = value;
    state.inputVersions[key] = (state.inputVersions[key] ?? 0) + 1;
    for (const [name, origin] of Object.entries(visit.bindings)) {
      if (origin?.ref !== ref) continue;
      visit.bindings[name] = { ref, version: state.inputVersions[key] };
      visit.inputs[name] = value;
    }
  }
  validateValues(workflow.flow.inputs, state.inputs, state.workflowId);
  validateValues(workflow.locations.get(visit.key).definition.inputs, visit.inputs, visit.key);
  return edits;
}
