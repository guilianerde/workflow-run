import { freezeDefinition, port, validateValues } from '../contracts/index.mjs';
import { randomUUID } from 'node:crypto';
import { assemblyDigest, visibleServices } from '../assembly/index.mjs';

export class Suspended extends Error {}
export class LostClaim extends Error {}
export class Uncertain extends Error {}

export function readonly(value) {
  return freezeDefinition(structuredClone(value));
}

export function jsonValue(value) {
  const serialized = JSON.stringify(value, (_key, item) => {
    if (item === undefined || typeof item === 'function' || typeof item === 'symbol' ||
        (typeof item === 'number' && !Number.isFinite(item))) throw new Error('运行数据必须可以无损保存为 JSON');
    return item;
  });
  return JSON.parse(serialized);
}

export function operation(name, module, inputs) {
  return {
    id: randomUUID(), name, module: module.id, ...(module.writes && { writes: true }), inputs: jsonValue(inputs), status: 'ready',
    time: new Date().toISOString(), children: [],
  };
}

// 一个持久化操作对应一次逻辑调用。子调用沿用所属步骤的存储与所有权检查。
export async function execute(op, module, services, runtime, isShared = false) {
  const { state, save, signal, root, visit, workflow } = runtime;
  if (op.status === 'ok') return op.outputs;
  if (op.status === 'failed') throw new Error(op.reason);
  if (op.status === 'rework') return;
  if (op.status === 'uncertain') throw new Uncertain(op.reason);
  let childIndex = 0;
  let serial = Promise.resolve();
  let suspended = false;
  let unresolved;
  const checkpointChild = async (name, args, options) => {
    if (unresolved) throw unresolved;
    if (suspended) throw new Suspended();
    if (signal.aborted) throw new LostClaim('运行已取消');
    const service = services[name];
    if (!Object.hasOwn(services, name)) throw new Error(`共享能力在当前作用域不可见：${name}`);
    validateValues(service.inputs, args, name);
    const index = childIndex++;
    let child = op.children[index];
    if (child) {
      if (child.name !== name || assemblyDigest(child.inputs) !== assemblyDigest(args)) throw new Error('恢复时子调用与原调用不一致');
    } else {
      child = operation(name, service, args);
      op.children.push(child);
    }
    op.child = { id: child.id, checkpoint: jsonValue(options?.checkpoint ?? null) };
    save();
    try {
      const outputs = await execute(child, service, visibleServices(services, name), runtime, true);
      delete op.child;
      save();
      return readonly(outputs);
    } catch (error) {
      if (error instanceof Suspended) {
        if (typeof module.resume !== 'function') {
          state.pending = null;
          state.status = 'running';
          throw new Error(`${op.name} 需要 resume 以续接共享调用 ${name}`);
        }
        suspended = true;
        op.status = 'child';
        save();
      } else if (error instanceof Uncertain && module.resume) {
        unresolved = error;
        op.status = 'child';
        save();
      } else if (error instanceof Uncertain) {
        unresolved = error;
      } else if (!(error instanceof LostClaim) && !(error instanceof Uncertain)) {
        delete op.child;
        save();
      }
      throw error;
    }
  };
  const capabilities = readonly(Object.entries(services).map(([name, service]) => ({
    name, module: service.id, inputs: Object.keys(service.inputs), outputs: Object.keys(service.outputs),
    ...runtime.guides.get(service.id),
  })));
  const context = Object.freeze({
    capabilities, guides: readonly(op.policy?.guides ?? []), rules: readonly(op.policy?.rules ?? []),
    root, workflowId: workflow.flow.id, runId: state.id, node: visit.key, visitId: visit.id,
    operationId: op.id, signal,
    call(name, args, options) {
      const call = serial.then(() => checkpointChild(name, args, options));
      serial = call.catch(() => {});
      return call;
    },
  });
  try {
    if (op.status === 'child' || (op.status === 'running' && op.child && state.pending)) {
      if (op.status !== 'child') { op.status = 'child'; save(); }
      const child = op.children.find(c => c.id === op.child.id);
      const name = child.name;
      let reply;
      try {
        const outputs = await execute(child, services[name], visibleServices(services, name), runtime, true);
        reply = { operationId: child.id, outputs };
      } catch (e) {
        if (e instanceof Suspended || e instanceof LostClaim || e instanceof Uncertain) throw e;
        reply = { operationId: child.id, error: e.message };
      }
      op.continuation = { reply, checkpoint: op.child.checkpoint, childIndex: op.children.length };
      delete op.child;
      op.status = 'ready';
      save();
    }
    if (op.status === 'waiting') {
      // 宿主查询属于这份待办，不占用模块自身 ctx.call 的重放序号。
      if (op.activeHostCall) {
        const child = op.hostCalls.find(item => item.id === op.activeHostCall);
        try {
          await execute(child, services[child.name], visibleServices(services, child.name), runtime, true);
        } catch (error) {
          if (child.status !== 'failed' || error instanceof LostClaim) throw error;
        }
        delete op.activeHostCall;
        state.pending = op.request;
        state.status = 'waiting_host';
        save();
        throw new Suspended();
      }
      if (!Object.hasOwn(op, 'answer')) throw new Suspended();
      op.continuation = { reply: op.answer, checkpoint: op.checkpoint, childIndex: op.children.length };
      delete op.answer;
      state.pending = null; state.status = 'running'; op.status = 'ready';
      save();
    }
    const interrupted = op.status === 'running';
    if (interrupted && !module.recover && !module.idempotent) {
      op.status = 'uncertain';
      op.reason = `操作 ${op.id} 中断且外部结果待核对`;
      save();
      throw new Uncertain(op.reason);
    }
    const continuation = op.continuation;
    childIndex = continuation?.childIndex ?? 0;
    (op.invocations ??= []).push({ method: interrupted && module.recover ? 'recover' : continuation ? 'resume' : 'run', at: new Date().toISOString() });
    op.status = 'running'; save();
    const args = readonly(op.inputs);
    let result;
    if (interrupted && module.recover) {
      try { result = await module.recover(context, args, readonly(continuation ?? null)); }
      catch (error) {
        if (error instanceof LostClaim || error instanceof Suspended) throw error;
        op.status = 'uncertain'; op.reason = `核对操作 ${op.id} 失败：${error.message}`; save();
        throw new Uncertain(op.reason);
      }
    }
    else if (continuation) result = await module.resume(context, args, readonly(continuation.reply), readonly(continuation.checkpoint));
    else result = await module.run(context, args);
    await serial;
    if (suspended) throw new Suspended();
    if (unresolved) throw unresolved;
    if (result?.status === 'wait') {
      const { request } = result;
      if (!module.reply) throw new Error(op.name + ' 等待宿主或用户时需要 reply 契约');
      if (!module.resume || !['user', 'host'].includes(request?.recipient) || !request.prompt) throw new Error(`${op.name} 返回无效待办`);
      op.status = 'waiting'; op.checkpoint = jsonValue(result.checkpoint ?? null);
      op.request = { ...jsonValue(request), id: randomUUID(), operationId: op.id, visitId: visit.id, capabilities, guides: context.guides, rules: context.rules, contract: port(module.reply).id };
      (op.requestIds ??= []).push(op.request.id);
      state.pending = op.request; state.status = `waiting_${request.recipient}`;
      save();
      throw new Suspended();
    }
    if (result?.status === 'rework') {
      if (isShared || !visit.key || typeof result.reason !== 'string' || !result.reason.trim() || !result.evidence) throw new Error('仅节点步骤可携带原因和本轮证据提出返工');
      op.status = 'rework'; op.control = jsonValue(result); save();
      return;
    }
    if (result?.status === 'failed' && typeof result.reason === 'string' && result.reason.trim()) op.businessFailure = true;
    if (result?.status !== 'ok') throw new Error(result?.reason || `${op.name} 返回无效执行结果`);
    const outputs = jsonValue(result.outputs);
    validateValues(module.outputs, outputs, op.name);
    op.outputs = outputs; op.status = 'ok'; op.finished = new Date().toISOString(); save();
    return outputs;
  } catch (error) {
    if (error instanceof Suspended || error instanceof LostClaim || error instanceof Uncertain) throw error;
    if (op.writes && !op.businessFailure && op.status === 'running' && !module.idempotent) {
      op.status = 'uncertain';
      op.reason = `操作 ${op.id} 外部写入待核对：${error.message}`;
      save();
      throw new Uncertain(op.reason);
    }
    op.status = 'failed'; op.reason = error.message || String(error); save();
    throw error;
  }
}
