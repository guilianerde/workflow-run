#!/usr/bin/env node
// 定时入口仅读取 Codex 的正式状态。续跑由原对话的调度器领取，避免打开第二个写工作区的 Codex。
import fs from 'node:fs';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

export async function quotaDecision(request, threadId) {
  const { goal } = await request('thread/goal/get', { threadId });
  if (goal?.threadId !== threadId || goal.status !== 'usageLimited') return { action: 'none', status: goal?.status ?? 'unknown' };
  const limits = await request('account/rateLimits/read', { excludeResetCreditDetails: true });
  if (limits.ordinaryUsageAllowed === true) {
    const { goal: current } = await request('thread/goal/get', { threadId });
    if (current?.threadId !== threadId || current.status !== 'usageLimited' || current.updatedAt !== goal.updatedAt) {
      return { action: 'none', status: current?.status ?? 'unknown' };
    }
    return { action: 'resume', threadId, interruption: goal.updatedAt };
  }
  const bucket = limits.rateLimitsByLimitId?.codex ?? limits.rateLimits;
  const times = [bucket?.primary, bucket?.secondary].filter(w => w?.usedPercent >= 100 && Number.isFinite(w.resetsAt)).map(w => w.resetsAt);
  return { action: 'wait', retryAt: times.length ? Math.max(...times) : null };
}

export async function probe(threadId) {
  if (!/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(threadId ?? '')) throw new Error('需要明确的 Codex 对话 UUID');
  const child = spawn('codex', ['app-server', '--stdio'], { stdio: ['pipe', 'pipe', 'ignore'] });
  const lines = createInterface({ input: child.stdout });
  const pending = new Map();
  let seq = 0;
  const rejectAll = error => { for (const entry of pending.values()) entry.reject(error); pending.clear(); };
  child.on('error', rejectAll);
  child.on('exit', () => rejectAll(new Error('Codex 状态服务已退出')));
  child.stdin.on('error', rejectAll);
  lines.on('line', line => {
    let msg;
    try { msg = JSON.parse(line); } catch { return; }
    const entry = pending.get(msg.id);
    if (!entry) return;
    pending.delete(msg.id);
    if (msg.error) entry.reject(new Error(msg.error.message));
    else entry.resolve(msg.result);
  });
  function request(method, params) {
    const id = ++seq;
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject });
      child.stdin.write(JSON.stringify({ id, method, params }) + '\n');
    });
  }
  const timeout = setTimeout(() => { rejectAll(new Error('读取额度状态超时')); child.kill(); }, 15_000);
  try {
    await request('initialize', { clientInfo: { name: 'workflow-quota-retry', version: '1' }, capabilities: { experimentalApi: true } });
    child.stdin.write('{"method":"initialized"}\n');
    return await quotaDecision(request, threadId);
  } finally {
    clearTimeout(timeout); lines.close(); child.stdin.end(); child.kill();
  }
}
if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url))) {
  try { console.log(JSON.stringify(await probe(process.argv[2]))); }
  catch (error) { console.error(JSON.stringify({ action: 'wait', reason: error.message })); process.exitCode = 1; }
}
