import { contract } from '../core/api.mjs';
import { T, failed } from './modules.mjs';

const text = T.text.validate;
export const bindingType = contract('requirement-binding', b => b?.status === 'matched'
  ? text(b.branch) && text(b.dir) && text(b.name) && (b.base === null || text(b.base))
  : ['ambiguous', 'unbound', 'invalid'].includes(b?.status));

export function bindingProblem(binding, branch) {
  if (binding.status === 'ambiguous') return failed('分支关联多个需求，请核对并保留唯一绑定后重试 ' + branch);
  if (binding.status === 'invalid') return failed('无法确认需求归属，请检查项目配置及需求目录的 meta.json');
  if (binding.status !== 'matched' || binding.branch !== branch) return failed('请先核对目标开发分支并绑定需求 ' + branch);
}
