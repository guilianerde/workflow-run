import { defineCapability } from '../../core/api.mjs';
import { readStandards } from '../../integrations/standards.mjs';
import { ok, snapshot } from '../../shared/modules.mjs';
import { styleReport, styleTarget, summarize } from '../../shared/style-report.mjs';
import { selectedFiles } from './scope.mjs';
import { checkRule } from './execute.mjs';

export const codeStyleId = 'code-style-check';

// 只接受上游证据。规则集合、命令和适用范围不能由调用者改写。
export function codeStyleCheck({ digest, version }, rules) {
  return defineCapability({
    id: codeStyleId, version: 1, idempotent: true, config: { digest, rules },
    inputs: { target: styleTarget }, outputs: { report: styleReport },
    async run(ctx, { target }) {
      const results = [];
      const finish = status => ok({ report: { status, changeDigest: target.digest, standardsDigest: digest,
        standardsVersion: version, results, summary: summarize(results) } });
      const current = snapshot(ctx, target);
      if (current.digest !== target.digest) return finish('stale');
      const files = rules.some(rule => rule.scope === 'files') ? selectedFiles(ctx.root, target, current) : [];
      let standards = readStandards(ctx.root, { preview: true });
      if (!standards.approved || standards.digest !== digest) return finish('stale');
      for (const rule of rules) {
        results.push(await checkRule(ctx, rule, standards.rules[rule.id].command, target.scope, files));
        standards = readStandards(ctx.root, { preview: true });
        if (!standards.approved || standards.digest !== digest || snapshot(ctx, target).digest !== target.digest) return finish('stale');
        if (results.at(-1).status === 'error') return finish('error');
      }
      return finish(results.some(r => r.status === 'failed') ? 'failed' :
        results.some(r => r.status === 'passed') ? 'passed' : 'not_applicable');
    },
  });
}
