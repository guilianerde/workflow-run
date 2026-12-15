import { contract } from '../core/api.mjs';
import { T } from './modules.mjs';

const text = T.text.validate;
const digest = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const strings = list => Array.isArray(list) && list.every(text);
export const styleTarget = contract('style-target', t => text(t?.branch) && text(t.base) && !t.base.startsWith('-') &&
  Object.keys(t).every(k => ['branch', 'base', 'digest', 'exclude', 'scope', 'paths'].includes(k)) &&
  digest(t.digest) && (t.exclude === undefined || strings(t.exclude)) &&
  (t.scope === 'diff' ? t.paths === undefined : ['change', 'review'].includes(t.scope) && strings(t.paths)));

const states = ['error', 'failed', 'passed', 'not_applicable'];
export function summarize(results) {
  const summary = { total: results.length };
  for (const status of states) summary[status] = results.filter(r => r.status === status).length;
  return summary;
}
export const styleReport = contract('style-report', r => digest(r?.changeDigest) && digest(r.standardsDigest) &&
  Number.isSafeInteger(r.standardsVersion) && r.standardsVersion > 0 && Array.isArray(r.results) &&
  r.results.every(item => text(item?.rule) && states.includes(item.status) &&
    (item.scope === 'project' ? item.files === undefined : ['change', 'review', 'diff'].includes(item.scope) && strings(item.files)) &&
    (item.status === 'error' ? text(item.reason) : item.status === 'not_applicable' ? item.files?.length === 0 : Number.isInteger(item.exitCode))) &&
  Object.entries(summarize(r.results)).every(([key, count]) => r.summary?.[key] === count) &&
  (r.status === 'stale' || (r.results.length > 0 && r.status === states.find(status => r.summary[status] > 0))));
