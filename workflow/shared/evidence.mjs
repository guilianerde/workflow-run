import fs from 'node:fs';
import path from 'node:path';
import { contract } from '../core/api.mjs';
import { changedFileVersions, hash } from '../lib/code-snapshot.mjs';
import { T } from './modules.mjs';

const text = T.text.validate;
export const baselineType = contract('workspace-baseline', b => text(b?.head) && !!b.versions &&
  typeof b.versions === 'object' && !Array.isArray(b.versions) && Object.values(b.versions).every(text));
export const captureBaseline = (root, head) => ({ head, versions: changedFileVersions(root, head) });
export function changedPaths(root, baseline) {
  const current = changedFileVersions(root, baseline.head);
  return [...new Set([...Object.keys(baseline.versions), ...Object.keys(current)])]
    .filter(file => baseline.versions[file] !== current[file]).sort();
}

export const criteriaType = contract('acceptance-criteria', rows => Array.isArray(rows) && rows.length > 0 &&
  rows.every(text) && new Set(rows).size === rows.length);
export const coverageType = contract('criteria-evidence', rows => Array.isArray(rows) && rows.every(row =>
  text(row?.criterion) && ['passed', 'failed', 'unverified'].includes(row.result) && text(row.evidence)));
export const covered = (task, rows) => rows.length === task.criteria.length &&
  task.criteria.every(criterion => rows.some(row => row.criterion === criterion && row.result === 'passed'));
export const risksAccepted = (review, decision) => review.blockers.every(item => decision.acceptedRisks?.includes(item));

export function readVersion(root, ref) {
  const body = fs.readFileSync(path.resolve(root, ref.path), 'utf8');
  if (hash(body) !== ref.digest) throw new Error('文档与已确认的版本不符，请核对并恢复 ' + ref.path);
  return body;
}

export function matchesVersion(root, ref) {
  const file = path.resolve(root, ref.path);
  return fs.statSync(file, { throwIfNoEntry: false })?.isFile() && hash(fs.readFileSync(file)) === ref.digest;
}

// 只公开需要重新确认的工件及原摘要。返工去向由流程声明。
export function staleDocument(root, refs) {
  for (const name of ['requirement', 'plan']) {
    const ref = refs[name];
    if (ref && !matchesVersion(root, ref)) return { status: 'rework', reason: '已确认文档发生变化，请重新核对并确认 ' + ref.path,
      evidence: { kind: 'document-changed', name, digest: ref.digest } };
  }
}
export const changedDocument = ({ evidence, inputs }) => evidence.kind === 'document-changed' &&
  ['requirement','plan'].includes(evidence.name) && text(evidence.digest) &&
  evidence.digest === (inputs.change ?? inputs)[evidence.name]?.digest;
