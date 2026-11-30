#!/usr/bin/env node
// 新流程交给代码运行器。原有 --kind/--size 检查点和需求 meta.json 可继续使用旧协议。
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { createWorkflow } from '../core/index.mjs';
const branchOf = (root) => spawnSync('git', ['symbolic-ref', '--short', 'HEAD'], { cwd: root, encoding: 'utf8' }).stdout?.trim() || null;

function graphArgs(argv) {
  const [action] = argv;
  const option = key => { const i = argv.indexOf(key); return i < 0 ? null : argv[i + 1]; };
  if (argv.includes('--workflow') || ['definitions', 'list', 'reply', 'retry', 'continue', 'reconcile', 'link'].includes(action)) return argv;
  const kind = option('--kind') ?? 'feature';
  if (action === 'start' && ['feature', 'bug'].includes(kind) && !argv.includes('--size') && argv.includes('--input')) {
    return argv.includes('--kind') ? argv.map(a => a === '--kind' ? '--workflow' : a) : [...argv, '--workflow', kind];
  }
  const id = option('--id');
  if (['show', 'cancel', 'save', 'complete', 'snapshot'].includes(action) && id && /^[\w-]+$/.test(id) &&
      fs.existsSync(path.resolve(option('--root') ?? '.', 'workflow-run', 'runs', id, 'state.json'))) return argv;
  return null;
}
async function main(argv) {
  const graph = graphArgs(argv);
  if (graph) {
    const { main: flow } = await import('./flow.mjs');
    return flow(graph);
  }
  const opts = {}; const args = [...argv]; const action = args.shift();
  try {
    while (args.length) {
      const key = args.shift();
      if (!['--root', '--branch', '--dir', '--id', '--kind', '--size', '--input', '--expect-revision'].includes(key) || !args.length) throw new Error(`未知或缺少值的参数：${key}`);
      opts[key.slice(2)] = args.shift();
    }
    const root = path.resolve(opts.root ?? '.'); const branch = opts.branch ?? branchOf(root);
    if (!branch) throw new Error('无法确定当前分支，请用 --branch 指定');
    const input = opts.input ? JSON.parse(fs.readFileSync(opts.input === '-' ? 0 : path.resolve(root, opts.input), 'utf8')) : {};
    const workflow = createWorkflow({ root });
    let out;
    if (action === 'show') {
      out = workflow.runs.status({ branch, id: opts.id ?? null });
    } else if (action === 'snapshot') out = workflow.snapshots.capture({ branch, id: opts.id });
    else if (action === 'start') out = workflow.runs.start({ branch, kind: opts.kind, size: opts.size, input, dir: opts.dir });
    else {
      const expectedRevision = opts['expect-revision'] === undefined ? null : Number(opts['expect-revision']);
      if (action === 'save') out = workflow.runs.save({ branch, id: opts.id, expectedRevision, input });
      else if (action === 'complete') out = workflow.runs.complete({ branch, id: opts.id, expectedRevision, input });
      else if (action === 'cancel') out = workflow.runs.cancel({ branch, id: opts.id, expectedRevision, reason: input.reason });
      else throw new Error(`未知动作：${action}`);
    }
    console.log(JSON.stringify(out, null, 2)); return 0;
  } catch (error) {
    console.error(JSON.stringify({
      ok: false,
      ...(error.code ? { code: error.code } : {}),
      message: error.message,
      ...(error.details && Object.keys(error.details).length ? { details: error.details } : {}),
    }, null, 2));
    return 1;
  }
}
const invoked = process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url));
if (invoked) process.exitCode = await main(process.argv.slice(2));
