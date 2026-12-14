import fs from 'node:fs';
import path from 'node:path';
import { contract, defineStep } from '../../core/api.mjs';
import { T, failed, ok, optional, snapshot, staleChange, wait } from '../../shared/modules.mjs';

const text = T.text.validate;
const proof = contract('bug-assertion', r => text(r?.evidence) && (['environment','invalid'].includes(r.kind) ||
  (r.kind === 'target' && text(r.reproductionId) && text(r.assertion) && text(r.file))));
function present(root, command, { file, assertion }) {
  if (file === '<inline>') return command.some(arg => arg.includes(assertion));
  const resolved = path.resolve(root, file);
  return resolved.startsWith(root + path.sep) && fs.statSync(resolved, { throwIfNoEntry: false })?.isFile() &&
    fs.realpathSync(resolved).startsWith(fs.realpathSync(root) + path.sep) && fs.readFileSync(resolved, 'utf8').includes(assertion);
}

// 命令返回码不能证明原断言确实执行。人工用例的当轮观察已经由用户确认。
export function assertionCheck(retest) {
  return defineStep({
    id: retest ? 'bug.verify-assertion' : 'bug.identify-assertion', version: 1, idempotent: true,
    inputs: { reproduction: T.reproduction, verification: T.verification, ...(retest
      ? { change: T.change, previous: T.verification } : { branch: optional(T.text), base: optional(T.text) }) },
    outputs: { verification: T.verification }, reply: proof,
    run(ctx, data) {
      const { verification: v, previous } = data;
      if (v.method === 'manual') return ok({ verification: v });
      if (retest && !present(ctx.root, v.command, previous.proof)) return failed('原失败断言已被移除或改写，不能以退出码零证明修复');
      return wait('host', '核对本轮命令输出和实际执行的用例。' + (retest ? '确认同一断言已执行并通过。' : '确认失败断言对应报告的预期与实际表现。') +
        '返回 {kind:"target",reproductionId,file,assertion,evidence}，file 为项目相对路径，assertion 为原断言代码片段，内联命令用 <inline>。环境或用例问题返回 {kind:"environment" 或 "invalid",evidence}。', data);
    },
    resume(ctx, data, reply) {
      if (reply.kind !== 'target') return failed(reply.evidence + (retest ? '，修复后重试 regression' : '，修复后重试 reproduce'));
      const { reproduction, verification: v, previous, change } = data;
      if (retest) {
        const stale = staleChange(ctx, change);
        if (stale) return stale;
      } else if (snapshot(ctx, data).digest !== v.changeDigest) return failed('复现证据已过期，请重试 reproduce');
      if (reply.reproductionId !== reproduction.id || !present(ctx.root, v.command, reply) ||
        (retest && (previous.proof.file !== reply.file || previous.proof.assertion !== reply.assertion))) {
        return failed('用例编号或断言与本轮检查不一致');
      }
      return ok({ verification: { ...v, proof: reply } });
    },
  });
}
