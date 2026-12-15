import { styleFlow } from '../../shared/style-nodes.mjs';
import { defineWorkflow } from '../../core/api.mjs';
import { T, accept, optional } from '../../shared/modules.mjs';
import { featurePreflight } from '../../shared/preflight.mjs';
import { step, position, forward, rework, inputs, fromNode, auditInputs, codeReview, delivery, verificationFailed, repairChosen, changed } from '../../shared/development.mjs';
import { changedDocument } from '../../shared/evidence.mjs';
import { featureChange, styled as styledChange } from './nodes/feature-change/node.mjs';
import { approvedDocument } from './approved-document.mjs';

import rulesService from './capabilities/review-rules/capability.mjs';
import { intake } from './nodes/requirement-intake/node.mjs';
import { scenarios } from './nodes/business-scenarios/node.mjs';
import { featureVerification, styled as styledVerification } from './nodes/feature-verification/node.mjs';
import { integrationPlan } from './nodes/integration-plan/node.mjs';
import { integrationResults, integrationFailed, publishFeatureDelivery } from './integration-verification.mjs';

const audit = codeReview('根据 change.summary 检查本轮实际差异和受影响的调用方，对照 verification 的命令与结果核查行为、兼容性及测试覆盖。');
const auditNode = { id: 'code-review', version: 2, goal: '取得本轮代码的独立审查结论', inputs: auditInputs,
  outputs: { review: T.review }, expose: { review: 'review.review' }, acceptRework: changed, steps: [step('review', audit, fromNode(auditInputs))], accept };

const draftChanged = ({ evidence }) => evidence.confirmed === false;
export const feature = defineWorkflow({
  id: 'feature', version: 2, entry: 'F1', inputs, hooks: [featurePreflight], shared: [{ id: 'reviewRules', use: rulesService }],
  nodes: [
    position('F1', intake, { source: 'run.input.source' }),
    position('F2', scenarios, { draft: 'F1.draft' }),
    position('F3', approvedDocument('requirement', '确定需求基线与验收标准', { draft: T.draft, progress: T.progress },
      '综合 draft 与 progress.checked、progress.sources 编写需求文档。写清目标、范围、已确认的业务决定和逐项可验证的验收标准。' +
      '核对相关接口兼容、数据一致性、权限及依赖等技术约束，引用调研依据。仍需用户取舍的地方写明选项和理由。验收条件有调整时同时返回完整的 criteria 字符串数组。',
      '向用户展示 document.text 和逐项 criteria，请核对需求范围、技术约束和验收标准是否符合预期。'),
      { draft: 'F1.draft', progress: 'F2.progress' }),
    position('F4', approvedDocument('plan', '制定并确认实施与验证方案', { requirement: T.artifact },
      '读取 requirement.path 的已确认需求，在方案中注明该路径及 digest。按验收项写明改动位置、实施顺序、兼容影响和验证命令或环境。' +
      '涉及 HTTP 接口时列出方法、路径、正常请求及适用的校验或权限用例。返工时依据 rework 的意见或契约冲突证据修订。',
      '向用户展示 document.text，请核对实施方案的改动范围、兼容影响及各验收项的验证方式。'),
      { requirement: 'F3.artifact' }),
    position('F4A', integrationPlan, { plan: 'F4.artifact', requirement: 'F3.artifact' }),
    position('F5', featureChange, { requirement: 'F3.artifact', plan: 'F4.artifact', integrationPlan: 'F4A.artifact' }),
    position('F6', featureVerification, { change: 'F5.change', criteria: 'F3.criteria', integrationPlan: 'F4A.artifact' }),
    position('F7', auditNode, { change: 'F5.change', verification: 'F6.verification' }),
    position('F8', delivery(integrationResults, publishFeatureDelivery), { change: 'F5.change', verification: 'F6.verification', review: 'F7.review', integration: 'F6.integration' }),
  ],
  transitions: [
    forward('F1', 'F2'),
    { id: 'more-scenarios', from: 'F2', to: 'F2', when: ({ outputs }) => outputs.progress.remaining > 0, bind: { progress: 'F2.progress' } },
    { id: 'scenarios-complete', from: 'F2', to: 'F3', when: ({ outputs }) => outputs.progress.remaining === 0 },
    forward('F3', 'F4'), { ...rework('F3', 'F2', draftChanged), bind: { progress: 'F2.progress' } }, forward('F4', 'F4A'), rework('F4', 'F4', draftChanged),
    forward('F4A', 'F5'), rework('F4A', 'F4', ({ evidence, inputs }) => evidence.kind === 'contract-conflict' &&
      evidence.plan?.digest === inputs.plan.digest && T.text.validate(evidence.detail)),
    ...['F5', 'F8'].flatMap(from => ['requirement','plan'].map((name, i) =>
      rework(from, i ? 'F4' : 'F3', ctx => changedDocument(ctx) && ctx.evidence.name === name))),
    forward('F5', 'F6'), forward('F6', 'F7'), rework('F6', 'F5', ctx => verificationFailed(ctx) || changed(ctx) || integrationFailed(ctx) || ctx.evidence.kind === 'criterion-failed'), forward('F7', 'F8'),
    rework('F7', 'F5', changed), forward('F8', '$end'), rework('F8', 'F5', ctx => repairChosen(ctx) || changed(ctx)),
  ],
});

export const withStyle = flow => styleFlow(flow, feature, { F5: styledChange, F6: styledVerification }, ['F6', 'F5']);
