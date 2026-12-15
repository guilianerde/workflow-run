import { defineNode, defineStep, defineWorkflow } from '../core/api.mjs';
import { readStandards } from '../integrations/standards.mjs';
import { T, failed, ok } from './modules.mjs';
import { styleReport } from './style-report.mjs';

// 仅在节点定义处构造新节点。保持原节点和步骤不可变。
export function guidedNode(base, stepId) {
  const id = base.id + '-with-style';
  return defineNode({ ...base, id, steps: base.steps.map(step => {
    if (step.id !== stepId) return step;
    if (step.use.guides) return { ...step, use: defineStep({ ...step.use, id: step.use.id + '-with-style',
      guides: [...step.use.guides, 'core.coding-style'] }) };
    return { ...step, guides: [...(step.guides ?? []), 'core.coding-style'] };
  }) });
}

export async function inspectStyle(ctx, change, scope, paths) {
  const { branch, base, digest } = change;
  const target = { branch, base, digest, scope, ...(paths && { paths }),
    ...(change.scope?.exclude && { exclude: change.scope.exclude }) };
  const { report } = await ctx.call('core.codeStyleCheck', { target });
  if (!styleReport.validate(report) || report.changeDigest !== digest || report.status === 'stale') return failed('代码或规范发生变化，风格证据已失效，请重新核对本轮版本');
  if (report.status === 'error') {
    const issue = report.results.find(r => r.status === 'error');
    return failed('风格检查环境异常，请修复后重试 ' + issue.rule + '：' + issue.reason);
  }
  return ok({ report });
}

const styleFailure = ({ inputs, evidence }) => evidence.kind === 'style' &&
  evidence.report?.status === 'failed' && evidence.report.changeDigest === inputs.change.digest && styleReport.validate(evidence.report);

function check(scope) {
  return defineStep({
    id: 'style.' + scope, version: 1, uses: ['core.codeStyleCheck'], idempotent: true,
    inputs: { change: T.change }, outputs: { report: styleReport },
    async run(ctx, { change }) {
      const result = await inspectStyle(ctx, change, scope, scope === 'change' ? change.paths : undefined);
      const report = result.outputs?.report;
      if (report?.status !== 'failed') return result;
      return { status: 'rework', reason: '代码风格检查未通过，请核对本轮违规项后修正',
        evidence: { kind: 'style', report } };
    },
  });
}
const checks = { change: check('change'), diff: check('diff') };

// 等待回归或人工验证期间，规则也可能被重新确认。只传递已经核对的报告。
export function currentStyle(root, report, digest) {
  const standards = readStandards(root);
  return report.changeDigest === digest && report.standardsDigest === standards.digest;
}
const evidence = defineStep({
  id: 'style.evidence', version: 1, idempotent: true,
  inputs: { verification: T.verification, report: styleReport }, outputs: { verification: T.verification },
  run({ root }, { verification, report }) {
    if (!currentStyle(root, report, verification.changeDigest)) return failed('风格检查与验证依据不一致，请重新核对版本');
    return ok({ verification: { ...verification, style: report } });
  },
});

export function styleVerification(base, scope) {
  const style = { id: 'styleCheck', use: checks[scope], from: { change: 'node.change' } };
  return defineNode({ ...base, id: base.id + '-with-style',
    expose: { ...base.expose, verification: 'styleEvidence.verification' },
    steps: [style, ...base.steps.map(step => ({ ...step, after: [...(step.after ?? []), 'styleCheck'] })),
      { id: 'styleEvidence', use: evidence, after: base.steps.map(step => step.id),
        from: { verification: base.expose.verification, report: 'styleCheck.report' } }],
    acceptRework: ctx => ctx.step === 'styleCheck' ? styleFailure(ctx) : base.acceptRework(ctx),
    accept(outputs, ctx) {
      const { style } = outputs.verification;
      if (style.changeDigest !== ctx.inputs.change.digest || !['passed', 'not_applicable'].includes(style.status)) {
        return { pass: false, reason: '缺少本轮风格检查依据' };
      }
      return base.accept(outputs, ctx);
    },
  });
}

// 流程只替换完整节点。禁止覆盖项目已定制的节点。
export function styleFlow(flow, original, replacements, repair) {
  const nodes = flow.nodes.map(position => {
    if (!Object.hasOwn(replacements, position.key)) return position;
    if (position.use !== original.nodes.find(p => p.key === position.key).use) {
      throw new Error(flow.id + '.' + position.key + ' 已替换，请在自定义节点中接入风格检查');
    }
    return { ...position, use: replacements[position.key] };
  });
  for (const key of Object.keys(replacements)) if (!nodes.some(n => n.key === key)) throw new Error('缺少风格检查节点 ' + key);
  const transitions = [...flow.transitions];
  if (repair) transitions.push({ id: 'style-repair', from: repair[0], to: repair[1], on: 'rework', when: styleFailure });
  return defineWorkflow({ ...flow, nodes, transitions });
}
