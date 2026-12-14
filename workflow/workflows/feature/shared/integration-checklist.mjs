import { contract } from '../../../core/api.mjs';
import { T } from '../../../shared/modules.mjs';

const text = T.text.validate;
export const names = list => Array.isArray(list) && list.length > 0 && list.every(text) && new Set(list).size === list.length;
export const validChange = c => text(c?.interface) && text(c.change) && names(c.audiences);
export const scenarioText = s => text(s?.audience) && text(s.action) && text(s.expected);

export function coverageErrors(changes, scenarios) {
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
