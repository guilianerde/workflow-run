import { contract } from '../../core/api.mjs';
import { T } from '../../shared/modules.mjs';
import { assertReviewFindings } from '../../lib/run-gates.mjs';

const strings = v => Array.isArray(v) && v.every(T.text.validate);
export const selection = contract('review-selection', v => T.text.validate(v?.base) && strings(v.exclude) && ['快审', '标准', '深审'].includes(v.depth));
export const basis = contract('review-basis', v => !!v?.snapshot?.digest && v.scope?.ok === true && T.text.validate(v.dir));
export const comparison = contract('review-comparison', v => strings(v?.reviewed) && strings(v.uncovered) && T.text.validate(v.summary));
export const findings = contract('review-findings', v => {
  if (!Array.isArray(v)) return false;
  if (new Set(v.map(row => row?.id)).size !== v.length || v.some(row => !T.text.validate(row?.id) ||
    (row.verification === 'excluded' && !T.text.validate(row.reason)))) return false;
  try { assertReviewFindings(v.filter(row => row.verification !== 'excluded')); return true; } catch { return false; }
});
