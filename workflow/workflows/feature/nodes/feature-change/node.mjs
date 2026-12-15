import { guidedNode } from '../../../../shared/style-nodes.mjs';
import { contract, defineNode, defineStep } from '../../../../core/api.mjs';
import { T, failed, hostTask, ok, optional, recordChange, staleChange, wait } from '../../../../shared/modules.mjs';
import { baselineType, changedDocument, changedPaths, matchesVersion, staleDocument } from '../../../../shared/evidence.mjs';
import { fromNode, step } from '../../../../shared/development.mjs';

const inputs = { requirement: T.artifact, plan: T.artifact, integrationPlan: optional(T.artifact) };
const task = hostTask('feature-change.implement', inputs, 'summary', T.text,
  '读取 requirement.path 和 plan.path 的已确认版本，收到 integrationPlan 时先向用户提供 integrationPlan.path 的文件链接。' +
  '沿用项目同类实现，修改公共接口前核对调用方。按验收项补充或复用相关测试，接口行为变更时覆盖实际请求、状态码和响应。' +
  '返工时先处理 rework 的原因和证据。运行项目已有的构建和相关测试，返回实际改动摘要字符串，注明检查结果及涉及的配置或 SQL 脚本。');
function check(root, data) {
  return staleDocument(root, data) ?? (data.integrationPlan && !matchesVersion(root, data.integrationPlan)
    ? failed('联调方案已变化，请恢复已确认版本') : null);
}
const implement = defineStep({ ...task, version: 2,
  run: (ctx, data) => check(ctx.root, data) ?? task.run(ctx, data),
  resume: (ctx, data, reply) => check(ctx.root, data) ?? task.resume(ctx, data, reply),
});
const evidence = defineStep({
  id: 'feature.changes', version: 1, idempotent: true, inputs: { ...inputs, change: T.change, baseline: baselineType },
  outputs: { change: T.change }, reply: contract('no-change-confirmation', r => T.confirmation.validate(r) &&
    (!r.confirmed || T.text.validate(r.reason))),
  run(ctx, data) {
    const problem = check(ctx.root, data);
    if (problem) return problem;
    const { change, requirement, plan, baseline } = data;
    const paths = changedPaths(ctx.root, baseline);
    if (paths.length) return ok({ change: { ...change, paths, requirement, plan } });
    return wait('user', '相对开工基线没有实际改动。仅在确认无需修改时提交 {confirmed:true,reason:"依据"}，否则提交 {confirmed:false}，受阻后用 retry --step implement 重新实施。',
      { change, requirement, plan });
  },
  resume(ctx, data, reply) {
    const { change, requirement, plan } = data;
    const problem = check(ctx.root, data);
    if (problem) return problem;
    if (!reply.confirmed || staleChange(ctx, change)) return failed('请重试 implement 并核对本轮实际改动');
    return ok({ change: { ...change, paths: [], noChangeReason: reply.reason, requirement, plan } });
  },
});

export const featureChange = defineNode({
  id: 'feature-change', version: 4, goal: '落实已确认方案并核对相对开工基线的实际改动', inputs, outputs: evidence.outputs,
  steps: [
    { ...step('implement', implement, fromNode(inputs)), guides: ['core.implementation'] },
    step('snapshot', recordChange, { summary: 'implement.summary', base: 'run.input.base', branch: 'run.start.preflight.branch' }),
    step('evidence', evidence, { ...fromNode(inputs), change: 'snapshot.change', baseline: 'run.start.preflight.baseline' }),
  ],
  expose: { change: 'evidence.change' },
  accept: ({ change }) => ({ pass: change.paths.length > 0 || T.text.validate(change.noChangeReason) }),
  acceptRework: changedDocument,
});

export const styled = guidedNode(featureChange, 'implement');
