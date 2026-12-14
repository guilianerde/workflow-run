import { randomUUID } from 'node:crypto';
import { record, text } from '../contracts/index.mjs';
import { readonly, Suspended } from './operations.mjs';

export function validateEvidence(rules, reply) {
  if (!record(reply) || Object.keys(reply).length !== rules.length) throw new Error('需要每项规则的结论与依据');
  for (const { name } of rules) {
    const item = reply[name];
    if (!record(item) || Object.keys(item).length !== 2 || typeof item.pass !== 'boolean' || !text(item.evidence)) throw new Error(name + ' 需要 pass 和 evidence');
  }
}

// 将审查待办与业务回执分开保存。失败的强制检查不受辅助步骤 onError 影响。
export async function enforce(op, mount, runtime) {
  if (op.policy) return;
  const { state, visit, save } = runtime;
  function failure(name, reason) {
    const error = name + ' 未通过：' + reason;
    if (mount.onError !== 'continue' || mount.policy.rules.find(r => r.name === name).mandatory) throw new Error(error);
    op.reason = error;
  }
  const ctx = readonly({ workflowId: state.workflowId, node: visit.key, step: mount.id, inputs: op.inputs });
  try {
    if (!op.checks) {
      const rules = [];
      for (const rule of mount.policy.rules) {
        const applies = rule.when ? rule.when(ctx) : true;
        if (typeof applies !== 'boolean') throw new Error(rule.name + ' 的 when 必须返回布尔值');
        if (!applies) continue;
        const { name, kind, version, instruction } = rule;
        if (kind === 'agent') rules.push({ name, kind, version, instruction });
        else {
          const result = await rule.check(ctx);
          if (typeof result?.pass !== 'boolean') throw new Error(name + ' 检查须返回布尔值 pass');
          if (!result.pass) failure(name, result.reason || '规则检查失败');
          rules.push({ name, kind, version, pass: result.pass });
        }
      }
      const guides = mount.policy.guides.map(({ name, version, read }) => ({ name, version, text: read() }));
      op.checks = { rules, guides };
    }
    const agents = op.checks.rules.filter(rule => rule.kind === 'agent');
    if (agents.length && !op.ruleEvidence) {
      op.ruleRequest ??= {
        id: randomUUID(), operationId: op.id, visitId: visit.id, recipient: 'host', contract: 'rule-evidence',
        prompt: '逐项审查适用规则，以限定名为键提交 {pass: 布尔值, evidence: 依据}。', data: ctx,
        ...op.checks, capabilities: [],
      };
      state.pending = op.ruleRequest;
      state.status = 'waiting_host';
      save();
      throw new Suspended();
    }
    for (const rule of agents) {
      const result = op.ruleEvidence[rule.name];
      if (!result.pass) failure(rule.name, result.evidence);
      Object.assign(rule, result);
    }
    if (op.reason) { op.status = 'failed'; op.ignored = true; }
    op.policy = op.checks;
    delete op.checks;
  } catch (error) {
    if (!(error instanceof Suspended)) { op.status = 'failed'; op.reason = error.message; }
    throw error;
  }
}
