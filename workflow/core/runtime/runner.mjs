import { reviseInputs } from '../state/inputs.mjs';
import { enforce, validateEvidence } from './policy.mjs';
import { port, validateValues } from '../contracts/index.mjs';
import os from 'node:os';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { active, assertRevision, runStore, terminal, timestamp, validId } from '../state/store.mjs';
import { assemblyDigest, compileAssembly, selectTransition, visibleServices } from '../assembly/index.mjs';
import { execute, jsonValue, LostClaim, operation, readonly, Suspended, Uncertain } from './operations.mjs';

const leaseMs = 60_000;
function live(owner) {
  if (!owner) return false;
  if (owner.host !== os.hostname()) return owner.until > Date.now();
  try { process.kill(owner.pid, 0); return true; } catch (e) { return e.code !== 'ESRCH'; }
}
function resolve(ref, state, visit, steps, pathIds = state.path) {
  const [first, second, third, fourth] = ref.split('.');
  if (first === 'run' && second === 'input' && third !== undefined) return { value: state.inputs[third], origin: { ref, version: state.inputVersions[third] ?? 0 } };
  if (ref === 'run.incoming') return { value: visit.incoming ?? null, origin: { ref, visitId: visit.id } };
  if (first === 'node' && visit) return { value: visit.inputs[second], origin: visit.bindings[second] ?? null };
  if (first === 'run' && second === 'start' && fourth !== undefined) {
    const op = state.start.steps[third];
    return { value: op?.outputs?.[fourth], origin: { ref, operationId: op?.id ?? null } };
  }
  if (steps) {
    const op = Object.hasOwn(steps, first) ? steps[first] : null;
    return { value: op?.outputs?.[second], origin: { ref, operationId: op?.id ?? null } };
  }
  const producer = pathIds.map(id => state.visits.find(v => v.id === id)).findLast(v => v.key === first);
  return { value: producer?.outputs?.[second], origin: { ref, visitId: producer?.id ?? null } };
}
function bindings(refs, read) {
  const values = {}, origins = {};
  for (const [key, ref] of Object.entries(refs ?? {})) {
    const { value, origin } = read(ref, key);
    if (value !== undefined) values[key] = value;
    if (origin) origins[key] = origin;
  }
  return { values: jsonValue(values), origins };
}
function enter(state, workflow, target, edge = null, control = null) {
  const location = workflow.locations.get(target);
  const source = state.visits.at(-1);
  const previous = state.path.findIndex(id => state.visits.find(v => v.id === id).key === target);
  const lineage = previous < 0 ? state.path : state.path.slice(0, previous);
  const refs = { ...location.position.from, ...edge?.bind };
  const { values: inputs, origins } = bindings(refs, (ref, key) => {
    const paths = Object.hasOwn(edge?.bind ?? {}, key) ? state.path : lineage;
    return resolve(ref, state, null, null, paths);
  });
  for (const [name, ref] of Object.entries(refs)) {
    if (!Object.hasOwn(inputs, name) && !location.definition.inputs[name].optional) throw new Error(`${target}: 端口 ${name} 缺少来源 ${ref}`);
  }
  validateValues(location.definition.inputs, inputs, target);
  const id = randomUUID();
  const incoming = edge && { edge: edge.id, fromVisitId: source.id, toVisitId: id, at: timestamp(), ...(control && { reason: control.reason, evidence: control.evidence }) };
  if (incoming) state.transitions.push(incoming);
  if (control && previous >= 0) {
    const affected = new Set([state.path[previous]]);
    for (const priorId of state.path.slice(previous)) {
      const prior = state.visits.find(v => v.id === priorId);
      if (affected.has(priorId) || Object.values(prior.bindings).some(binding => affected.has(binding.visitId))) {
        prior.supersededBy = id;
        affected.add(priorId);
      }
    }
  }
  state.path = [...lineage];
  state.visits.push({ id, key: target, inputs, bindings: origins, incoming, steps: {}, order: [], attempts: [], entered: timestamp() });
}

function walkOperations(ops, fn) {
  for (const op of ops) {
    if (fn(op)) return op;
    const child = walkOperations(op.children ?? [], fn) ?? walkOperations(op.hostCalls ?? [], fn);
    if (child) return child;
  }
}
function findOperation(state, workflow, operationId) {
  const visit = state.visits.at(-1) ?? state.start;
  const location = workflow.locations.get(visit.key);
  for (const mount of location?.plan ?? workflow.start) {
    const op = visit.steps[mount.id];
    if (!op) continue;
    const found = walkOperations([op], o => o.id === operationId);
    if (found === op) return { found, module: mount.use, services: mount.services };
    if (found) return { found, module: mount.services[found.name], services: visibleServices(mount.services, found.name) };
  }
  throw new Error('操作与当前节点轮次不匹配');
}

function hostCallResult(child) {
  return { operationId: child.id, name: child.name, requestId: child.requestId, status: child.status,
    ...(child.status === 'ok' ? { outputs: child.outputs } : child.reason && { reason: child.reason }) };
}

export function createRunner({ root, core, guides = new Map(), digest }, capabilityDigests) {
  const { edit, status, list, fileOf, cancel } = runStore(root);
  const flows = compileAssembly(core, { root, digest }, capabilityDigests);
  function originalWorkflow(state) {
    const workflow = flows.get(state.workflowId);
    if (!workflow || workflow.digest !== state.assembly) throw new Error('原运行的装配版本不可用，请加载原装配');
    return workflow;
  }

  // 排队期间不持有文件锁。轮到本调用时，在同一写锁内重新核对待办与版本。
  async function acquireRun(id, claim, waitForWorker) {
    if (!waitForWorker) return edit(id, claim);
    for (;;) {
      if (!live(status(id).worker)) {
        try { return edit(id, claim); }
        catch (error) {
          if (error.code !== 'RUN_BUSY' && error.code !== 'META_BUSY') throw error;
        }
      }
      await delay(30);
    }
  }

  async function drive(id, prepare, expectedRevision, waitForWorker = false) {
    const token = randomUUID();
    const workflow = originalWorkflow(status(id));
    const state = await acquireRun(id, s => {
      if (waitForWorker) originalWorkflow(s);
      if (terminal(s.status) && !prepare) return s;
      if (live(s.worker)) throw Object.assign(new Error('运行正在其他调用中执行'), { code: 'RUN_BUSY' });
      assertRevision(s, expectedRevision);
      if (prepare) prepare(s, workflow);
      if (s.status !== 'running') return s;
      s.worker = { host: os.hostname(), pid: process.pid, token, until: Date.now() + leaseMs };
      s.revision++;
      return s;
    }, waitForWorker);
    if (state.worker?.token !== token) return state;
    const controller = new AbortController();
    active.set(fileOf(id), controller);
    const save = (release = false) => {
      const next = edit(id, current => {
        if (current.worker?.token !== token || current.revision !== state.revision) throw new LostClaim('运行已由其他调用更新');
        const writing = { ...state, revision: state.revision + 1, updated: timestamp() };
        if (release) delete writing.worker;
        else writing.worker = { ...state.worker, until: Date.now() + leaseMs };
        return writing;
      }, 1000);
      state.revision = next.revision; state.updated = next.updated;
      if (!release) state.worker = next.worker;
      return next;
    };
    // 别的进程可在模块等待 I/O 时取消。长操作续租，恢复者仍须核对原 operationId。
    const monitor = setInterval(() => {
      try {
        if (status(id).worker?.token !== token) controller.abort();
        else if (state.worker.until - Date.now() < leaseMs / 2) save();
      } catch (error) { if (error instanceof LostClaim) controller.abort(); }
    }, 500);
    monitor.unref();
    let released;
    try {
      // 长且合法的循环分段交还宿主，下一次 continue 从已提交的轮次继续。
      for (let n = 0; n < 64 && state.status === 'running'; n++) {
        const visit = state.visits.at(-1) ?? state.start;
        const location = workflow.locations.get(visit.key);
        const ctx = { root, state, save, signal: controller.signal, visit, workflow, guides };
        let control = null, sourceStep;
        for (const mount of location?.plan ?? workflow.start) {
          const { values: inputs, origins } = bindings(mount.from, ref => resolve(ref, state, visit, visit.steps));
          let op = Object.hasOwn(visit.steps, mount.id) ? visit.steps[mount.id] : null;
          if (op && (assemblyDigest(op.inputs) !== assemblyDigest(inputs) || assemblyDigest(op.bindings) !== assemblyDigest(origins))) {
            if (walkOperations([op], o => o.status === 'uncertain')) throw new Uncertain('先核对此操作的外部结果：' + op.id);
            visit.attempts.push(op); delete visit.steps[mount.id]; op = null;
          }
          if (!op) {
            const label = `${visit.key ?? 'run.start'}.${mount.id}`;
            for (const [key, ref] of Object.entries(mount.from ?? {})) {
              if (!Object.hasOwn(inputs, key) && !mount.use.inputs[key].optional) throw new Error(`${label}: 端口 ${key} 缺少来源 ${ref}`);
            }
            validateValues(mount.use.inputs, inputs, label);
            op = operation(mount.id, mount.use, inputs);
            op.bindings = origins;
            if (mount.when) {
              const allowed = mount.when(readonly(inputs), readonly({ runId: id, workflowId: state.workflowId, node: visit.key, visitId: visit.id }));
              if (typeof allowed !== 'boolean') throw new Error(`${mount.id}.when 必须返回布尔值`);
              if (!allowed) { op.status = 'skipped'; op.reason = 'when=false'; }
            }
            visit.steps[mount.id] = op;
            visit.order.push({ step: mount.id, operationId: op.id });
            save();
          }
          if (op.status === 'skipped' || op.ignored) continue;
          await enforce(op, mount, ctx);
          if (op.ignored) continue;
          try { await execute(op, mount.use, mount.services, ctx); }
          catch (e) {
            if (mount.onError !== 'continue' || !op.businessFailure) throw e;
            op.ignored = true;
          }
          if (op.status === 'rework') {
            if (!location || mount.on) throw new Error('钩子不能提出返工');
            control = op.control;
            sourceStep = mount.id;
            break;
          }
        }
        if (!location) {
          enter(state, workflow, workflow.flow.entry); save(); continue;
        }
        const outputs = control ? {} : bindings(location.definition.expose, ref => resolve(ref, state, visit, visit.steps)).values;
        if (!control) {
          validateValues(location.definition.outputs, outputs, `${visit.key}.expose`);
          const accepted = location.definition.accept(readonly(outputs), readonly({ inputs: visit.inputs, visitId: visit.id, incoming: visit.incoming }));
          if (accepted?.pass !== true) throw new Error(accepted?.reason ?? `${visit.key} 验收未通过`);
        }
        if (control) {
          const steps = Object.fromEntries(location.definition.steps.filter(s => visit.steps[s.id]?.status === 'ok')
            .map(s => [s.id, visit.steps[s.id].outputs]));
          const request = readonly({ inputs: visit.inputs, steps, step: sourceStep, evidence: control.evidence, reason: control.reason });
          if (location.definition.acceptRework?.(request) !== true) throw new Error(visit.key + ' 返工证据未通过节点校验');
        }
        const decisions = readonly({ inputs: visit.inputs, outputs, evidence: control?.evidence ?? null, history: state.transitions });
        const edge = selectTransition(workflow.edges, visit.key, decisions, control !== null);
        if (!control) { visit.outputs = outputs; state.path.push(visit.id); }
        try {
          if (edge.to === '$end') {
            state.transitions.push({ edge: edge.id, fromVisitId: visit.id, toVisitId: null, at: timestamp() });
            state.status = 'completed'; state.outputs = outputs;
          } else enter(state, workflow, edge.to, edge, control);
        } catch (e) {
          if (!control) { delete visit.outputs; state.path.pop(); }
          throw e;
        }
        visit.exit = edge.id; visit.finished = timestamp();
        save();
      }
    } catch (e) {
      if (e instanceof LostClaim) return status(id);
      if (!(e instanceof Suspended)) { state.status = 'blocked'; state.reason = e.message || String(e); }
    } finally {
      clearInterval(monitor);
      active.delete(fileOf(id));
      try { released = save(true); } catch (e) { if (!(e instanceof LostClaim)) throw e; }
    }
    return released ?? status(id);
  }

  return Object.freeze({
    status, list,
    context(id) {
      const state = status(id);
      const workflow = originalWorkflow(state);
      const visit = state.visits.at(-1) ?? state.start;
      const step = Object.values(visit.steps).find(op => walkOperations([op], child => child.id === state.pending?.operationId));
      const waiting = step && walkOperations([step], child => child.id === state.pending.operationId);
      const calls = waiting?.hostCalls?.filter(child => child.requestId === state.pending.id).map(hostCallResult);
      const pending = calls?.length ? { ...state.pending, calls } : state.pending;
      return { id, workflowId: state.workflowId, status: state.status, revision: state.revision,
        node: visit.key, goal: workflow.locations.get(visit.key)?.definition.goal, step: step?.name,
        pending, ...(state.reason && { reason: state.reason }),
        ...(state.status === 'completed' && { outputs: state.outputs }) };
    },
    definitions: () => [...flows.values()].map(({ flow, locations, edges }) => ({
      id: flow.id, entry: flow.entry, nodes: [...locations.values()].map(l => ({
        key: l.key, module: l.definition.id, version: l.definition.version, goal: l.definition.goal,
        steps: l.plan.map(s => s.id), shared: Object.keys(l.services),
        plan: l.plan.map(s => ({ id: s.id, module: s.use.id, version: s.use.version, from: s.from ?? {},
          uses: Object.keys(s.services), guides: s.policy.guides.map(g => g.name), rules: s.policy.rules.map(r => r.name) })),
      })), transitions: edges.map(({ id, from, to, on = 'accepted' }) => ({ id, from, to, on })),
    })),
    async start({ workflowId, inputs = {}, id = randomUUID() }) {
      const w = flows.get(workflowId);
      if (!w) throw new Error(`未知流程 ${workflowId}，可用：${[...flows.keys()].join(', ')}`);
      const data = jsonValue(inputs);
      validateValues(w.flow.inputs, data, workflowId);
      edit(id, existing => {
        if (existing.id) throw new Error(`runId 已存在：${id}`);
        return { id, protocol: 3, workflowId, assembly: w.digest, status: 'running', revision: 1, created: timestamp(),
          inputs: data, inputVersions: {}, start: { id: randomUUID(), key: null, steps: {}, order: [], attempts: [] }, visits: [],
          path: [], transitions: [], receipts: {}, pending: null };
      });
      return drive(id);
    },
    continue: ({ id, expectedRevision }) => drive(id, null, expectedRevision),
    async call({ id, requestId, name, inputs, callId, expectedRevision }) {
      if (typeof requestId !== 'string' || !validId.test(requestId)) throw new Error('无效的 requestId');
      if (callId !== undefined && (typeof callId !== 'string' || !validId.test(callId))) throw new Error('无效的 callId');
      if (typeof name !== 'string' || !name) throw new Error('需要共享能力限定名');
      const args = jsonValue(inputs);
      const key = callId === undefined ? 'input:' + assemblyDigest({ name, args }) : 'id:' + callId;
      let operationId;
      const state = await drive(id, (s, w) => {
        if (s.pending?.id !== requestId || s.pending.recipient !== 'host') throw new Error('需要当前宿主待办，待办已过期或不属于宿主');
        const { found: owner, services } = findOperation(s, w, s.pending.operationId);
        let child = owner.hostCalls?.find(item => item.requestId === requestId && item.key === key);
        const recovering = s.status === 'running' && child && owner.activeHostCall === child.id;
        if (owner.request?.id !== requestId || owner.status !== 'waiting' || (s.status !== 'waiting_host' && !recovering)) throw new Error('需要当前宿主待办');
        if (!Object.hasOwn(services, name)) throw new Error(`共享能力在当前作用域不可见：${name}`);
        validateValues(services[name].inputs, args, name);
        if (child && (child.name !== name || assemblyDigest(child.inputs) !== assemblyDigest(args))) {
          throw new Error('同一 callId 已用于不同的能力或输入');
        }
        if (!child) {
          child = { ...operation(name, services[name], args), key, requestId };
          (owner.hostCalls ??= []).push(child);
        }
        operationId = child.id;
        if (child.status === 'ok' || child.status === 'failed') return;
        owner.activeHostCall = child.id;
        s.status = 'running';
      }, expectedRevision, true);
      if (state.status === 'cancelled') throw new Error('运行已取消');
      const { found } = findOperation(state, flows.get(state.workflowId), operationId);
      if (found.status === 'failed' || state.status === 'blocked') throw new Error(found.reason || state.reason);
      return { ...hostCallResult(found), ...(found.status !== 'ok' && { pending: state.pending }) };
    },
    async reply({ id, requestId, reply, expectedRevision }) {
      const current = status(id);
      originalWorkflow(current);
      const digest = assemblyDigest(jsonValue(reply));
      if (!validId.test(requestId ?? '')) throw new Error('无效的 requestId');
      if (Object.hasOwn(current.receipts, requestId)) {
        if (current.receipts[requestId] !== digest) throw new Error('同一待办已收到不同的答复');
        return current.status === 'running' && !live(current.worker) ? drive(id, null, undefined, true) : current;
      }
      return drive(id, (s, w) => {
        if (Object.hasOwn(s.receipts, requestId)) {
          if (s.receipts[requestId] !== digest) throw new Error('同一待办已收到不同的答复');
          return;
        }
        if (s.pending?.id !== requestId || !['waiting_host', 'waiting_user'].includes(s.status)) throw new Error('待办已过期或不属于当前轮次');
        const { found: waiting, module } = findOperation(s, w, s.pending.operationId);
        if (waiting.ruleRequest?.id === requestId) {
          validateEvidence(waiting.checks.rules.filter(rule => rule.kind === 'agent'), reply);
          waiting.ruleEvidence = jsonValue(reply);
          delete waiting.ruleRequest;
          s.pending = null;
          s.receipts[requestId] = digest;
          s.status = 'running';
          return;
        }
        if (module.reply && port(module.reply).validate(reply) !== true) throw new Error(`答复不符合 ${port(module.reply).id}`);
        waiting.answer = jsonValue(reply); s.receipts[requestId] = digest; s.status = 'running';
      }, expectedRevision, true);
    },
    reconcile: ({ id, operationId, outputs, evidence, expectedRevision }) => drive(id, (s, w) => {
      if (s.status !== 'blocked' || typeof evidence !== 'string' || !evidence.trim()) throw new Error('需要受阻的运行和外部回执依据');
      const { found, module } = findOperation(s, w, operationId);
      if (found.status !== 'uncertain') throw new Error('仅可核对外部结果不明的操作');
      const value = jsonValue(outputs);
      validateValues(module.outputs, value, found.name);
      found.outputs = value; found.status = 'ok'; found.finished = timestamp(); found.reconciliation = evidence;
      s.status = 'running'; delete s.reason;
    }, expectedRevision),
    retry: ({ id, step, inputs, expectedRevision }) => drive(id, (s, w) => {
      if (s.status !== 'blocked') throw new Error('只有受阻的运行可重试');
      const visit = s.visits.at(-1) ?? s.start;
      const edits = inputs === undefined ? new Map() : reviseInputs(s, w, visit, jsonValue(inputs));
      if (step && !Object.hasOwn(visit.steps, step)) throw new Error(`找不到已执行步骤 ${step}`);
      const changed = new Set();
      // 按拓扑顺序追踪失效范围，在执行任何重试前检查子调用与已提交的写入。
      for (const mount of w.locations.get(visit.key)?.plan ?? w.start) {
        const op = visit.steps[mount.id];
        if (!op) continue;
        const unknown = walkOperations([op], o => o.status === 'uncertain');
        if (unknown) throw new Error(unknown.reason);
        const retry = op.name === step || (!step && op.status === 'failed');
        if (!retry && !Object.values(op.bindings).some(b => edits.has(b.ref) || changed.has(b.operationId))) continue;
        changed.add(op.id);
        const written = walkOperations([op], o => o.writes && o.status === 'ok');
        if (written) throw new Error(`外部写入 ${written.id} 已完成，请核对原回执，禁止重放`);
        // 连同旧证据一并转入历史，重跑中的新待办不能引用旧的下游完成记录。
        visit.attempts.push(op);
        delete visit.steps[op.name];
      }
      s.status = 'running'; delete s.reason;
    }, expectedRevision),
    cancel,
  });
}
