import fs from 'node:fs';
import path from 'node:path';
import { contract } from '../core/assembly.mjs';
import { canonicalJson, hash } from '../lib/code-snapshot.mjs';
import { templateParts } from '../lib/template-parts.mjs';
import { T, failed, ok, optional, publishDocument, wait } from './modules.mjs';

const text = T.text.validate;
const names = list => Array.isArray(list) && list.length > 0 && list.every(text) && new Set(list).size === list.length;
const validChange = c => text(c?.interface) && text(c.change) && names(c.audiences);
const changeId = index => 'C' + (index + 1);
const impactType = contract('integration-impact', v => text(v?.basis) && Array.isArray(v.changes) &&
  v.changes.every(validChange));
const selectionType = contract('integration-selection', s => ['not_applicable', 'declined'].includes(s?.choice) ||
  (s?.choice === 'generate' && names(s.audiences)));
const templateType = contract('integration-template', t => T.artifact.validate(t) && text(t.text));
const outcomeType = contract('integration-outcome', v => ['not_applicable', 'declined', 'generated'].includes(v));
const conflict = r => text(r?.conflict) && text(r.evidence);
const planConflict = (plan, reply) => ({ status: 'rework', reason: reply.conflict,
  evidence: { kind: 'contract-conflict', plan, detail: reply.evidence } });

export function readVersion(root, ref) {
  const body = fs.readFileSync(path.resolve(root, ref.path), 'utf8');
  if (hash(body) !== ref.digest) throw new Error('文档与已确认的版本不符，请核对并恢复 ' + ref.path);
  return body;
}

const sourcePorts = { plan: T.artifact, requirement: T.artifact };
const assessImpact = {
  id: 'integration.assess', inputs: sourcePorts, outputs: { impact: impactType }, idempotent: true,
  reply: contract('integration-assessment-reply', r => impactType.validate(r) || conflict(r) || text(r?.question) || text(r)),
  run({ root }, { plan, requirement }, clarifications = []) {
    return { ...wait('host',
      '根据已确认的方案核对前端及跨系统调用。检查新增、调整、下线的接口、消息、回调与调用方可观察行为，必要时查需求、契约和调用点。' +
      '返回 {basis,changes:[{interface,change,audiences:[对接方]}]}，basis 写明具体判断依据。仅内部实现变化时 changes 为空。' +
      '查证后仍需用户澄清时返回 {question}，已发现方案约定冲突时返回 {conflict,evidence}。',
      { plan, planText: readVersion(root, plan), requirement, clarifications }), checkpoint: { clarifications } };
  },
  resume(ctx, inputs, reply, { question, clarifications }) {
    if (question && text(reply)) return this.run(ctx, inputs, [...clarifications, { question, answer: reply }]);
    if (!question && impactType.validate(reply)) {
      const changes = reply.changes.map((change, i) => ({ ...change, id: changeId(i) }));
      return ok({ impact: { basis: reply.basis, changes } });
    }
    if (!question && conflict(reply)) return planConflict(inputs.plan, reply);
    const ask = question || reply?.question;
    return text(ask) ? { ...wait('user', ask), checkpoint: { question: ask, clarifications } } : this.run(ctx, inputs, clarifications);
  },
};

const audiencesOf = impact => [...new Set(impact.changes.flatMap(c => c.audiences))];
const askGeneration = {
  id: 'integration.choose', inputs: { impact: impactType }, outputs: { selection: selectionType }, idempotent: true,
  prompt: '请核对接口变化和受影响的对接方，选择为全部、指定对接方生成联调方案，或本次跳过。' +
    '按用户选择提交 {"choice":"generate"}（指定对接方时附 audiences 名称数组）或 {"choice":"skip"}。',
  reply: contract('integration-choice', r => (r?.choice === 'skip' && r.audiences === undefined) ||
    (r?.choice === 'generate' && (r.audiences === undefined || names(r.audiences)))),
  run(_ctx, { impact }) {
    if (!impact.changes.length) return ok({ selection: { choice: 'not_applicable' } });
    return wait('user', this.prompt, impact);
  },
  resume(_ctx, { impact }, { choice, audiences }) {
    if (choice === 'skip') return ok({ selection: { choice: 'declined' } });
    const available = audiencesOf(impact);
    if (audiences?.some(name => !available.includes(name))) {
      return wait('user', '所选名称超出本轮 available 列表。' + this.prompt, { ...impact, available });
    }
    return ok({ selection: { choice, audiences: audiences ?? available } });
  },
};

const loadTemplate = {
  id: 'integration.template', inputs: { selection: selectionType }, outputs: { template: templateType }, idempotent: true,
  async run({ root }) {
    const { resolveTemplate } = await import('../scripts/resolve.mjs');
    const ref = resolveTemplate(root, 'dev', 'integration-plan-template.md');
    if (!ref.ok) return failed(ref.hint ?? ref.message);
    const body = fs.readFileSync(path.resolve(root, ref.path), 'utf8');
    const { checkFormat } = await import('../scripts/template.mjs');
    const { errors } = checkFormat(body);
    if (errors.length) return failed(ref.path + '：' + errors.join('、'));
    return ok({ template: { path: ref.path, digest: hash(body), text: body } });
  },
};

const scenarioText = s => text(s?.audience) && text(s.action) && text(s.expected);
const draftType = contract('integration-draft', d => T.document.validate(d) && Array.isArray(d.scenarios) &&
  d.scenarios.every(s => scenarioText(s) && (s.changeIds === undefined || Array.isArray(s.changeIds))));
const selectedChanges = (impact, audiences) => impact.changes
  .map((c, i) => ({ ...c, id: c.id ?? changeId(i), audiences: c.audiences.filter(a => audiences.includes(a)) }))
  .filter(c => c.audiences.length);

function coverageErrors(changes, scenarios) {
  const errors = [];
  for (const s of scenarios) {
    const available = changes.filter(c => c.audiences.includes(s.audience)).map(c => c.id);
    if (!names(s.changeIds) || s.changeIds.some(id => !available.includes(id))) {
      errors.push(s.audience + ' 的场景需引用该方适用的变更编号：' + available.join('、'));
    }
  }
  for (const c of changes) {
    for (const audience of c.audiences) {
      if (!scenarios.some(s => s.audience === audience && s.changeIds.includes(c.id))) {
        errors.push(audience + ' 缺少联调场景：' + c.id + ' ' + c.interface + '（' + c.change + '）');
      }
    }
  }
  return errors;
}

export const checklistType = contract('integration-checklist', v => Array.isArray(v?.changes) && v.changes.every(validChange) &&
  names(v.changes.map(c => c.id)) && Array.isArray(v.scenarios) && v.scenarios.every(s => scenarioText(s) && Array.isArray(s.changeIds)) &&
  names(v.scenarios.map(s => s.id)) && !coverageErrors(v.changes, v.scenarios).length);
const selectedPorts = { plan: T.artifact, selection: selectionType, template: optional(templateType) };
const draftPlan = {
  id: 'integration.draft', inputs: { ...selectedPorts, impact: impactType }, outputs: { document: T.document, checklist: checklistType }, idempotent: true,
  reply: contract('integration-draft-reply', r => draftType.validate(r) || conflict(r)),
  run({ root }, { plan, selection, impact, template }, feedback = {}) {
    const { rules = '', content } = templateParts(template.text);
    const changes = selectedChanges(impact, selection.audiences);
    return wait('host', '依据本轮 F4 契约和 DocNexus 模板起草一份联调方案。遵循 rules，按 content 填写正文。' +
      '覆盖所选各方的适配和联调操作，样例及预期取自已确认的约定，未定环境信息标为待补。' +
      '在正文写明场景涉及的接口或事件原名。返回 {text,scenarios:[{audience,changeIds,action,expected}]}，从正文摘录操作和预期。' +
      '每个对接方的每项变更都要有场景，changeIds 可引用该方的一项或多项变更编号。方案约定冲突时返回 {conflict,evidence}。',
    { plan, planText: readVersion(root, plan), audiences: selection.audiences, changes,
      template: { path: template.path, digest: template.digest, rules, content }, ...feedback });
  },
  async resume(ctx, inputs, draft) {
    if (conflict(draft)) return planConflict(inputs.plan, draft);
    const { lint } = await import('../scripts/lint-doc.mjs');
    const { errors } = lint(draft.text, inputs.template.text);
    const changes = selectedChanges(inputs.impact, inputs.selection.audiences);
    const scenarios = draft.scenarios.map(({ audience, changeIds, action, expected }, i) => {
      // 旧格式的场景仅在该方只有一项变更时能唯一关联。
      const applicable = changes.filter(c => c.audiences.includes(audience));
      const ids = changeIds ?? (applicable.length === 1 ? [applicable[0].id] : []);
      if (![audience, action, expected].every(value => draft.text.includes(value))) {
        errors.push('请核对联调场景的对接方、正文操作和预期：' + audience);
      }
      return { id: 'S' + (i + 1), audience, changeIds: ids, action, expected };
    });
    // HTTP 方法和路径可以分放在 Markdown 的相邻单元格或代码片段中。
    const body = draft.text.replace(/[\s`|]+/g, ' ');
    for (const c of changes) {
      if (!body.includes(c.interface.trim().replace(/\s+/g, ' '))) errors.push('正文缺少契约：' + c.id + ' ' + c.interface);
    }
    errors.push(...coverageErrors(changes, scenarios));
    return errors.length ? this.run(ctx, inputs, { errors, previous: draft.text }) :
      ok({ document: { text: draft.text }, checklist: { changes, scenarios } });
  },
};

const publish = publishDocument('integration-plan');
const savePlan = {
  id: 'integration.save', inputs: { ...selectedPorts, document: optional(T.document), checklist: optional(checklistType) },
  outputs: { outcome: outcomeType, artifact: optional(T.artifact) }, idempotent: true,
  run(ctx, { plan, selection, template, document, checklist }) {
    readVersion(ctx.root, plan);
    if (selection.choice !== 'generate') return ok({ outcome: selection.choice });
    const result = publish.run(ctx, { document });
    if (result.status !== 'ok') return result;
    return ok({ outcome: 'generated', artifact: { ...result.outputs.artifact, ...checklist, plan, audiences: selection.audiences,
      template: { source: 'docnexus', path: template.path, digest: template.digest } } });
  },
};

const selected = ({ selection }) => selection.choice === 'generate';
const selectedFrom = { plan: 'node.plan', selection: 'askGeneration.selection', template: 'loadTemplate.template' };
export const integrationPlan = {
  id: 'integration-plan', version: 2, goal: '识别接口影响，按用户选择为对接方生成联调方案', inputs: sourcePorts,
  outputs: { impact: impactType, ...savePlan.outputs },
  steps: [
    { id: 'assessImpact', use: assessImpact, from: { plan: 'node.plan', requirement: 'node.requirement' } },
    { id: 'askGeneration', use: askGeneration, from: { impact: 'assessImpact.impact' } },
    { id: 'loadTemplate', use: loadTemplate, from: { selection: 'askGeneration.selection' }, when: selected },
    { id: 'draftPlan', use: draftPlan, from: { ...selectedFrom, impact: 'assessImpact.impact' }, when: selected },
    { id: 'savePlan', use: savePlan, from: { ...selectedFrom, document: 'draftPlan.document', checklist: 'draftPlan.checklist' } },
  ],
  accept({ impact, outcome, artifact }, { inputs }) {
    const pass = outcome === 'generated'
      ? artifact?.plan?.digest === inputs.plan.digest && T.artifact.validate(artifact.template) && checklistType.validate(artifact) &&
        names(artifact.audiences) && artifact.audiences.every(a => audiencesOf(impact).includes(a)) &&
        canonicalJson(artifact.changes) === canonicalJson(selectedChanges(impact, artifact.audiences))
      : !artifact && (outcome === 'not_applicable' ? impact.changes.length === 0 : impact.changes.length > 0);
    return { pass, reason: '需要本轮的影响判断、用户选择和对应的联调产物' };
  },
};
