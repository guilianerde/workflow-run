import { canonicalJson } from '../../lib/code-snapshot.mjs';
import { contract, defineStep } from '../../core/api.mjs';
import { T } from '../../shared/modules.mjs';

export const text = T.text.validate;
const list = (items, valid) => Array.isArray(items) && items.length > 0 && items.every(valid);
const uniqueText = items => list(items, text) && new Set(items).size === items.length;
const scopePath = name => text(name) && !name.includes('\\') && !/^[a-z]:/i.test(name) &&
  name.replace(/\/$/, '').split('/').every(part => part && part !== '.' && part !== '..');
export const taskType = contract('devq-task', t => !!t && text(t.goal) && list(t.scope, scopePath) && uniqueText(t.criteria) &&
  ((T.command.validate(t.check) && t.manual === undefined) || (text(t.manual) && t.check === undefined)));
export { coverageType, baselineType, covered } from '../../shared/evidence.mjs';
export const scopeChange = (task, reason, detail = {}) => ({
  status: 'rework', reason, evidence: { kind: 'scope', task, ...detail },
});
export const repair = (change, reason, detail) => ({
  status: 'rework', reason, evidence: { kind: 'repair', changeDigest: change.digest, ...detail },
});

export const criteriaInputs = { task: taskType, change: T.change, verification: T.verification };
export const fromNode = ports => Object.fromEntries(Object.keys(ports).map(key => [key, 'node.' + key]));
export const step = (id, use, from = fromNode(use.inputs)) => ({ id, use: defineStep(use), from });
export const baseline = 'run.start.preflight.baseline';

export const scopeChanged = ({ evidence, inputs }) => evidence.kind === 'scope' && canonicalJson(evidence.task) === canonicalJson(inputs.task);
export const needsRepair = ({ evidence, inputs }) => evidence.changeDigest === inputs.change.digest &&
  (evidence.kind === 'repair' || (evidence.result === 'stale' && text(evidence.currentDigest) && evidence.currentDigest !== inputs.change.digest));
