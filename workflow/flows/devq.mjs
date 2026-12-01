import { contract } from '../core/assembly.mjs';
import { canonicalJson, changedFileVersions } from '../lib/code-snapshot.mjs';
import { T, accept, failed, ok, optional, snapshot, staleChange, verification, wait } from './modules.mjs';

const text = T.text.validate;
const list = (items, valid) => Array.isArray(items) && items.length > 0 && items.every(valid);
const uniqueText = items => list(items, text) && new Set(items).size === items.length;
const scopePath = name => text(name) && !name.includes('\\') && !/^[a-z]:/i.test(name) &&
  name.replace(/\/$/, '').split('/').every(part => part && part !== '.' && part !== '..');
const taskType = contract('devq-task', t => !!t && text(t.goal) && list(t.scope, scopePath) && uniqueText(t.criteria) &&
  ((T.command.validate(t.check) && t.manual === undefined) || (text(t.manual) && t.check === undefined)));
const coverageType = contract('devq-coverage', rows => Array.isArray(rows) && rows.every(row =>
  text(row?.criterion) && ['passed', 'failed', 'unverified'].includes(row.result) && text(row.evidence)));
const baselineType = contract('devq-baseline', b => !!b && text(b.head) && !!b.versions &&
  typeof b.versions === 'object' && !Array.isArray(b.versions) && Object.values(b.versions).every(text));
const covered = (task, rows) => rows.length === task.criteria.length &&
  task.criteria.every(criterion => rows.some(row => row.criterion === criterion && row.result === 'passed'));
const scopeChange = (task, reason, detail = {}) => ({
  status: 'rework', reason, evidence: { kind: 'scope', task, ...detail },
});
const repair = (change, reason, detail) => ({
  status: 'rework', reason, evidence: { kind: 'repair', changeDigest: change.digest, ...detail },
});

const preflight = {
  id: 'devq.workspace', inputs: {}, outputs: { branch: T.text, baseline: baselineType }, idempotent: true,
  run(ctx) {
    const { branch, head } = snapshot(ctx);
    return ok({ branch, baseline: { head, versions: changedFileVersions(ctx.root, head) } });
  },
};
const inspectContext = {
  id: 'devq.inspect', inputs: { source: T.source, baseline: baselineType }, outputs: { context: T.text }, reply: T.text, idempotent: true,
  run(ctx, { source, baseline }) {
    return wait('host', '读取原始请求及相关源码，返回含实际文件路径、现状和已有改动的 JSON 字符串。', {
      source, branch: ctx.startup.preflight.branch, existingPaths: Object.keys(baseline.versions), rework: ctx.incoming,
    });
  },
  resume: (_ctx, _inputs, context) => ok({ context }),
};
function draftTask(ctx, inputs, clarifications) {
  return { ...wait('host',
    '返回任务单 {goal,scope,criteria,check}，scope 列出项目相对文件或以 / 结尾的目录，check 为命令参数数组。人工操作用 manual 字符串替代 check。有影响实现的歧义时返回 {question}。',
    { ...inputs, suggestedCheck: ctx.runInputs.check ?? null, rework: ctx.incoming, clarifications }),
    checkpoint: { clarifications } };
}
function clarify(question, clarifications) {
  return { ...wait('user', question), checkpoint: { question, clarifications } };
}
const defineTask = {
  id: 'devq.define', inputs: { source: T.source, context: T.text }, outputs: { task: taskType }, idempotent: true,
  reply: contract('devq-task-reply', r => taskType.validate(r) || text(r?.question) || text(r)),
  run(ctx, inputs) {
    if (ctx.incoming?.evidence?.kind === 'scope' && !ctx.incoming.evidence.userDecision) {
      return clarify(ctx.incoming.reason + '。请明确本轮范围，或选择结束此次运行。', []);
    }
    return draftTask(ctx, inputs, []);
  },
  resume(ctx, inputs, reply, { question, clarifications }) {
    if (question) {
      if (!text(reply)) return clarify(question, clarifications);
      return draftTask(ctx, inputs, [...clarifications, { question, answer: reply }]);
    }
    if (taskType.validate(reply)) return ok({ task: reply });
    return text(reply?.question) ? clarify(reply.question, clarifications) : draftTask(ctx, inputs, clarifications);
  },
};

const implement = {
  id: 'devq.implement', inputs: { task: taskType }, outputs: { summary: T.text }, idempotent: true,
  reply: contract('devq-implementation', r => text(r) || text(r?.scopeChange)),
  run: (ctx, { task }) => wait('host', '完成任务单范围内的改动与必要测试，返回实际改动摘要字符串。需要扩大范围时返回 {scopeChange: 原因}。', { task, rework: ctx.incoming }),
  resume: (_ctx, { task }, reply) => text(reply) ? ok({ summary: reply }) : scopeChange(task, reply.scopeChange),
};
const recordChange = {
  id: 'devq.record-change', inputs: { task: taskType, summary: T.text, baseline: baselineType }, outputs: { change: T.change }, idempotent: true,
  run(ctx, { task, summary, baseline }) {
    const current = changedFileVersions(ctx.root, baseline.head);
    const paths = [...new Set([...Object.keys(baseline.versions), ...Object.keys(current)])]
      .filter(file => baseline.versions[file] !== current[file]).sort();
    const change = { ...snapshot(ctx), summary, paths };
    const outside = paths.filter(file => !task.scope.some(p => file === p || (p.endsWith('/') && file.startsWith(p))));
    if (outside.length) return scopeChange(task, '本轮改动超出约定范围：' + outside.join('、'), { change, outside });
    if (!paths.length) return failed('还没有相对开工基线的实际改动，请重试 implement。');
    return ok({ change });
  },
};

const commandCheck = verification('devq.command');
const observation = r => !!r && ['passed', 'failed'].includes(r.result) && text(r.observed) && text(r.reference);
const diagnosis = r => !!r && ['environment', 'implementation'].includes(r.cause) && text(r.reason);
function diagnose(check) {
  return { ...wait('host', '核对实际失败输出，返回 {cause: "environment" 或 "implementation", reason: 依据}。', check),
    checkpoint: { check } };
}
const runChecks = {
  id: 'devq.checks', inputs: { task: taskType, change: T.change }, outputs: { verification: T.verification }, idempotent: true,
  reply: contract('devq-check-reply', r => observation(r) || diagnosis(r)),
  async run(ctx, { task, change }) {
    if (task.manual) return staleChange(ctx, change) ?? {
      ...wait('user', task.manual + '。请提交 result (passed/failed)、实际 observed 和依据 reference。', { changeDigest: change.digest }),
      checkpoint: { manual: true },
    };
    const result = await commandCheck.run(ctx, { change, previous: { command: task.check } });
    return result.status === 'rework' && result.evidence.result === 'failed' ? diagnose(result.evidence) : result;
  },
  resume(ctx, { task, change }, reply, checkpoint) {
    const stale = staleChange(ctx, change);
    if (stale) return stale;
    if (checkpoint.manual) {
      if (!observation(reply)) return this.run(ctx, { task, change });
      const check = { method: 'manual', changeDigest: change.digest, result: reply.result, observed: reply.observed, reference: reply.reference };
      return check.result === 'passed' ? ok({ verification: check }) : diagnose(check);
    }
    if (!diagnosis(reply)) return diagnose(checkpoint.check);
    return reply.cause === 'environment' ? failed(reply.reason) : repair(change, reply.reason, { check: checkpoint.check });
  },
};
const criteriaInputs = { task: taskType, change: T.change, verification: T.verification };
const verifyCriteria = {
  id: 'devq.criteria', inputs: criteriaInputs, outputs: { coverage: coverageType }, reply: coverageType, idempotent: true,
  run(ctx, data) {
    return staleChange(ctx, data.change) ?? wait('host',
      '逐项核验 criteria，返回 [{criterion, result: "passed"|"failed"|"unverified", evidence: 本次观察或记录引用}]。', data);
  },
  resume(ctx, data, rows) {
    const stale = staleChange(ctx, data.change);
    if (stale) return stale;
    const missed = rows.find(r => r.result === 'failed' && data.task.criteria.includes(r.criterion));
    if (missed) return repair(data.change, missed.criterion, { finding: missed });
    if (!covered(data.task, rows)) return wait('host', '逐项补齐本轮证据后重新提交完整数组，每项验收条件恰好对应一条通过记录。', { ...data, previous: rows });
    return ok({ coverage: rows });
  },
};
const reviewInputs = { ...criteriaInputs, coverage: coverageType };
const reviewChange = {
  id: 'devq.review', inputs: reviewInputs, outputs: { review: T.review }, reply: T.review, idempotent: true,
  run: (ctx, data) => staleChange(ctx, data.change) ?? wait('host', '对照任务单、实际变更与逐项验证证据审查，返回 {blockers: [], notes: []}。', data),
  resume: (ctx, { change }, review) => staleChange(ctx, change) ?? ok({ review }),
};
const decisionType = contract('devq-decision', r => T.decision.validate(r) && (r.choice === 'deliver' || text(r.reason)) ||
  (r?.choice === 'rescope' && text(r.reason)));
const deliveryType = contract('devq-delivery', d => d?.choice === 'deliver' && taskType.validate(d.task) && T.change.validate(d.change) &&
  T.verification.validate(d.verification) && d.change.digest === d.verification.changeDigest && coverageType.validate(d.coverage) &&
  covered(d.task, d.coverage) && T.review.validate(d.review));
const confirmDelivery = {
  id: 'devq.delivery', inputs: { ...reviewInputs, review: T.review }, outputs: { delivery: deliveryType }, reply: decisionType, idempotent: true,
  run: (ctx, data) => staleChange(ctx, data.change) ?? wait('user', '查看改动、验证和遗留项。选择 deliver 交付，或以 repair / rescope 并附 reason 返工。交付时请逐项确认接受的阻塞风险 acceptedRisks。', data),
  resume(ctx, data, decision) {
    const stale = staleChange(ctx, data.change);
    if (stale) return stale;
    if (decision.choice === 'rescope') return scopeChange(data.task, decision.reason, { userDecision: true, change: data.change });
    if (decision.choice === 'repair') return repair(data.change, decision.reason, { review: data.review });
    const risks = decision.acceptedRisks ?? [];
    if (data.review.blockers.some(item => !risks.includes(item))) return wait('user', '请逐项确认剩余阻塞风险，或选择返工。', data);
    return ok({ delivery: { ...data, choice: 'deliver', acceptedRisks: risks } });
  },
};

const fromNode = ports => Object.fromEntries(Object.keys(ports).map(key => [key, 'node.' + key]));
const step = (id, use, from = fromNode(use.inputs)) => ({ id, use, from });
const baseline = 'run.start.preflight.baseline';
const taskRef = { task: 'Q1.task' };
const changeRef = { ...taskRef, change: 'Q2.change' };
const reviewRef = { ...changeRef, verification: 'Q3.verification', coverage: 'Q3.coverage' };
const scopeChanged = ({ evidence, inputs }) => evidence.kind === 'scope' && canonicalJson(evidence.task) === canonicalJson(inputs.task);
const needsRepair = ({ evidence, inputs }) => evidence.changeDigest === inputs.change.digest &&
  (evidence.kind === 'repair' || (evidence.result === 'stale' && text(evidence.currentDigest) && evidence.currentDigest !== inputs.change.digest));

export const devQ = {
  id: 'devQ', version: 1, entry: 'Q1', inputs: { source: T.source, check: optional(T.command), base: optional(T.text) },
  hooks: [{ id: 'preflight', on: 'run.start', use: preflight }],
  nodes: [
    { key: 'Q1', from: { source: 'run.input.source' }, expose: { task: 'defineTask.task' }, use: {
      id: 'quick-task', goal: '明确本次目标、范围和验收方法', inputs: { source: T.source }, outputs: { task: taskType },
      steps: [step('inspectContext', inspectContext, { source: 'node.source', baseline }),
        step('defineTask', defineTask, { source: 'node.source', context: 'inspectContext.context' })], accept,
    } },
    { key: 'Q2', from: taskRef, expose: { change: 'recordChange.change' }, use: {
      id: 'quick-change', goal: '完成范围内的改动并记录快照', inputs: { task: taskType }, outputs: { change: T.change },
      steps: [step('implement', implement), step('recordChange', recordChange, { task: 'node.task', summary: 'implement.summary', baseline })], accept,
    } },
    { key: 'Q3', from: changeRef, expose: { verification: 'runChecks.verification', coverage: 'verifyCriteria.coverage' }, use: {
      id: 'quick-verification', goal: '用本版代码的实际结果逐项验收', inputs: runChecks.inputs, outputs: { verification: T.verification, coverage: coverageType },
      steps: [step('runChecks', runChecks), step('verifyCriteria', verifyCriteria, { ...fromNode(runChecks.inputs), verification: 'runChecks.verification' })],
      accept: ({ verification: v, coverage }, { inputs }) => ({ pass: v.result === 'passed' && v.changeDigest === inputs.change.digest && covered(inputs.task, coverage) }),
    } },
    { key: 'Q4', from: reviewRef, expose: { delivery: 'confirmDelivery.delivery' }, use: {
      id: 'quick-delivery', goal: '审查本轮改动并取得交付决定', inputs: reviewInputs, outputs: { delivery: deliveryType },
      steps: [step('reviewChange', reviewChange), step('confirmDelivery', confirmDelivery, { ...fromNode(reviewInputs), review: 'reviewChange.review' })], accept,
    } },
  ],
  transitions: [
    { id: 'task-ready', from: 'Q1', to: 'Q2' }, { id: 'change-ready', from: 'Q2', to: 'Q3' },
    { id: 'verified', from: 'Q3', to: 'Q4' }, { id: 'delivered', from: 'Q4', to: '$end' },
    { id: 'change-scope', from: 'Q2', to: 'Q1', on: 'rework', when: scopeChanged },
    { id: 'check-repair', from: 'Q3', to: 'Q2', on: 'rework', when: needsRepair },
    { id: 'delivery-repair', from: 'Q4', to: 'Q2', on: 'rework', when: needsRepair },
    { id: 'delivery-scope', from: 'Q4', to: 'Q1', on: 'rework', when: scopeChanged },
  ],
};
