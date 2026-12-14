#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runStore } from '../core/state/store.mjs';
import { createWorkflow, loadRunner } from '../core/index.mjs';

const help = `workflow-run flow <definitions|start|list|context|show|continue|call|reply|retry|reconcile|link|cancel>
  start --workflow <id> --input <json-file|->  (feature, bug, devQ, project-review, tech, release, wiki 或项目流程)
  context|show|continue --id <runId>
  call --id <runId> --request <requestId> --name <限定名> --input <json-file|-> [--call-id <id>]
  reply --id <runId> --request <requestId> --input <json-file|->
  retry --id <runId> [--step <step>] [--input <node-inputs.json>]
  reconcile --id <runId> --operation <operationId> --input <receipt.json>
  link --id <runId> --name <requirement> [--branch <branch>]
  cancel --id <runId> --reason <reason>
  --context-only  启动、继续、答复、重试或核对后只返回当前步骤的上下文
  --root <project>  --assembly <module.mjs>  --expect-revision <number>`;

export async function main(argv) {
  try {
    if (argv.includes('--help') || argv.includes('-h')) { console.log(help); return 0; }
    const opts = {};
    let action;
    for (let i = 0; i < argv.length; i++) {
      const key = argv[i];
      if (key === '--context-only') { opts.contextOnly = true; continue; }
      if (!key.startsWith('-') && !action) { action = key; continue; }
      if (!['--root', '--project-root', '--assembly', '--workflow', '--input', '--id', '--request', '--call-id', '--operation', '--step', '--name', '--branch', '--reason', '--expect-revision'].includes(key) || i + 1 >= argv.length) throw new Error(`无效参数 ${key}`);
      opts[key === '--project-root' ? 'root' : key.slice(2)] = argv[++i];
    }
    const root = path.resolve(opts.root ?? '.');
    if (!fs.statSync(root, { throwIfNoEntry: false })?.isDirectory()) throw new Error(`项目根目录不存在：${root}`);
    if (opts.contextOnly && !['start', 'continue', 'reply', 'retry', 'reconcile'].includes(action)) {
      throw new Error('--context-only 仅适用于推进运行的命令');
    }
    const api = createWorkflow({ root });
    const history = runStore(root);
    const detached = ['list', 'show', 'link', 'cancel'].includes(action);
    const workflowId = action === 'start' ? opts.workflow : !detached && opts.id ? history.status(opts.id).workflowId : undefined;
    const runner = detached ? history : await loadRunner(root, { assembly: opts.assembly, workflowId });
    const expectedRevision = opts['expect-revision'] === undefined ? undefined : Number(opts['expect-revision']);
    if (expectedRevision !== undefined && !Number.isSafeInteger(expectedRevision)) throw new Error('版本需要整数');
    const { id } = opts;
    const data = () => {
      if (!opts.input) throw new Error('需要 --input 指定 JSON 文件或 -');
      return JSON.parse(fs.readFileSync(opts.input === '-' ? 0 : path.resolve(root, opts.input), 'utf8'));
    };
    let result;
    switch (action) {
      case 'definitions': result = runner.definitions(); break;
      case 'list': result = runner.list(); break;
      case 'context': result = runner.context(id); break;
      case 'show': result = runner.status(id); break;
      case 'link': result = api.requirements.linkRun({ id, name: opts.name, branch: opts.branch }); break;
      case 'start': result = await runner.start({ id, workflowId: opts.workflow, inputs: opts.input ? data() : {} }); break;
      case 'continue': result = await runner.continue({ id, expectedRevision }); break;
      case 'call': result = await runner.call({ id, requestId: opts.request, name: opts.name, inputs: data(), callId: opts['call-id'], expectedRevision }); break;
      case 'reply': result = await runner.reply({ id, expectedRevision, requestId: opts.request, reply: data() }); break;
      case 'retry': result = await runner.retry({ id, expectedRevision, step: opts.step, inputs: opts.input ? data() : undefined }); break;
      case 'reconcile': {
        const { outputs, evidence } = data();
        result = await runner.reconcile({ id, expectedRevision, operationId: opts.operation, outputs, evidence });
        break;
      }
      case 'cancel': result = runner.cancel({ id, expectedRevision, reason: opts.reason ?? (opts.input && data().reason) }); break;
      default: throw new Error(help);
    }
    console.log(JSON.stringify(opts.contextOnly ? runner.context(result.id) : result, null, 2));
    return 0;
  } catch (error) {
    console.error(JSON.stringify({ ok: false, message: error.message })); return 1;
  }
}
if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url))) process.exitCode = await main(process.argv.slice(2));
