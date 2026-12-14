#!/usr/bin/env node
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { loadRunner } from '../../workflow/core/index.mjs';

export async function main(root, args, { contextOnly = false } = {}) {
  try {
    const text = args.length === 1 && args[0] === '-' ? fs.readFileSync(0, 'utf8') : args.join(' ');
    if (!text.trim()) throw new Error('请在 /devQ 后填写任务，或用 - 从标准输入传入任务原文');
    const runner = await loadRunner(root, { workflowId: 'devQ' });
    const state = await runner.start({ workflowId: 'devQ', inputs: { source: { text } } });
    console.log(JSON.stringify(contextOnly ? runner.context(state.id) : state, null, 2));
    return 0;
  } catch (error) {
    console.error(JSON.stringify({ ok: false, message: error.message }));
    return 1;
  }
}
if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url))) {
  const args = process.argv.slice(2);
  const contextOnly = args[0] === '--context-only';
  process.exitCode = await main(process.cwd(), contextOnly ? args.slice(1) : args, { contextOnly });
}
