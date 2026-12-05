#!/usr/bin/env node
// 在绑定的业务项目根运行 DocNexus，透传 CLI 输出和退出码。
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { inspectDocNexus, runDocNexus } from '../lib/docnexus.mjs';
export { cliEntry } from '../lib/docnexus.mjs';

export function run(root, args, opts = {}) {
  const state = inspectDocNexus(root);
  const options = { stdio: 'inherit', ...opts };
  if (state.ok && args[0] === '--node') {
    if (!args[1]) return { status: 1, error: '--node 后面要跟脚本路径（相对业务项目根）' };
    return spawnSync(process.execPath, [path.resolve(root, args[1]), ...args.slice(2)], { cwd: root, ...options });
  }
  return runDocNexus(root, args, options, state);
}

function main(argv) {
  let root = process.cwd();
  if (argv[0] === '--root') { root = path.resolve(argv[1] ?? '.'); argv = argv.slice(2); }
  const r = run(root, argv);
  if (r.error) console.error(typeof r.error === 'string' ? r.error : r.error.message);
  return r.status ?? 1;
}

const invoked = process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url));
if (invoked) process.exit(main(process.argv.slice(2)));
