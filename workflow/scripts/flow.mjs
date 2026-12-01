#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createWorkflow, loadRunner } from '../core/index.mjs';

const help = `workflow-run flow <definitions|start|list|show|continue|reply|retry|reconcile|link|cancel>
  start --workflow <id> --input <json-file|->  (feature, bug, devQ 或项目流程)
  show|continue --id <runId>
  reply --id <runId> --request <requestId> --input <json-file|->
  retry --id <runId> [--step <step>] [--input <node-inputs.json>]
  reconcile --id <runId> --operation <operationId> --input <receipt.json>
  link --id <runId> --name <requirement> [--branch <branch>]
  cancel --id <runId> --reason <reason>
  --root <project>  --assembly <module.mjs>  --expect-revision <number>`;

export async function main(argv) {
  try {
    if (argv.includes('--help') || argv.includes('-h')) { console.log(help); return 0; }
    const opts = {};
    let action;
    for (let i = 0; i < argv.length; i++) {
      const key = argv[i];
      if (!key.startsWith('-') && !action) { action = key; continue; }
      if (!['--root', '--project-root', '--assembly', '--workflow', '--input', '--id', '--request', '--operation', '--step', '--name', '--branch', '--reason', '--expect-revision'].includes(key) || i + 1 >= argv.length) throw new Error(`无效参数 ${key}`);
      opts[key === '--project-root' ? 'root' : key.slice(2)] = argv[++i];
    }
    const root = path.resolve(opts.root ?? '.');
    if (!fs.statSync(root, { throwIfNoEntry: false })?.isDirectory()) throw new Error(`项目根目录不存在：${root}`);
    const api = createWorkflow({ root });
    const runner = ['list', 'show', 'link', 'cancel'].includes(action)
      ? api.flows
      : await loadRunner(root, opts.assembly);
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
      case 'show': result = runner.status(id); break;
      case 'link': result = api.requirements.linkRun({ id, name: opts.name, branch: opts.branch }); break;
      case 'start': result = await runner.start({ id, workflowId: opts.workflow, inputs: opts.input ? data() : {} }); break;
      case 'continue': result = await runner.continue({ id, expectedRevision }); break;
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
    console.log(JSON.stringify(result, null, 2));
    return 0;
  } catch (error) {
    console.error(JSON.stringify({ ok: false, message: error.message })); return 1;
  }
}
if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url))) process.exitCode = await main(process.argv.slice(2));
