import { T, failed, hostTask, ok, optional } from '../../../../shared/modules.mjs';
import { step, fromNode } from '../../../../shared/development.mjs';

const scenarioInputs = { draft: T.draft, progress: optional(T.progress) };
export const scenarios = {
  id: 'business-scenarios', version: 3, goal: '核对业务场景并记录调研依据', inputs: scenarioInputs, outputs: { progress: T.progress },
  expose: { progress: 'investigate.progress' },
  steps: [step('investigate', { ...hostTask('scenario.investigate', scenarioInputs, 'progress', T.progress,
    '从 draft 的验收条件和待确认问题选取本批业务场景，逐项核对角色、触发条件、正常与异常结果。沿实际调用链查证现状，业务取舍请用户确认。' +
    '引用代码位置、文档版本或已有查询结果。补查数据或配置时只调用 pending.capabilities 列出的能力，标明尚未核实的远程配置。' +
    '沿用 progress 中已核对的记录，返工时优先核对 rework 指出的变化。返回累计的字符串数组 checked、sources 和剩余场景数 remaining，全部核对完成时填 0。'), version: 2,
    resume(_ctx, { progress }, reply) {
      if (!reply.checked.length) return failed('本批须有已核对的场景');
      const merge = key => [...new Set([...(progress?.[key] ?? []), ...reply[key]])];
      return ok({ progress: { remaining: reply.remaining, checked: merge('checked'), sources: merge('sources') } });
    },
  }, fromNode(scenarioInputs))],
  accept({ progress }, ctx) {
    const prior = ctx.inputs.progress;
    if (!progress.checked.length || (prior && !ctx.incoming?.reason && progress.remaining >= prior.remaining)) {
      return { pass: false, reason: '本批须有已核对的场景，且剩余数须减少' };
    }
    return { pass: true };
  },
};
