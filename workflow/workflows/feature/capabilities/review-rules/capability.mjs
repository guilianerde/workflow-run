import { defineCapability } from '../../../../core/api.mjs';
import { T, ok } from '../../../../shared/modules.mjs';
import { hash } from '../../../../lib/code-snapshot.mjs';

const reviewRules = ['每个验收条件可观察、可验证', '区分已确认事实、假设和待确认项', '指出缺失的边界、异常场景及范围'];
export default defineCapability({
  id: 'review-rules', version: 1, config: reviewRules, inputs: {}, outputs: { rules: T.rules }, idempotent: true,
  run: () => ok({ rules: { version: hash(JSON.stringify(reviewRules)), rules: reviewRules } }),
});
