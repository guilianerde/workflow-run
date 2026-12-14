import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { capabilities } from '../lib/capabilities.mjs';
import { resolveProfileDir } from '../lib/project.mjs';
import { contract } from '../core/api.mjs';
import { baselineType, captureBaseline } from './evidence.mjs';
import { T, optional, ok, failed } from './modules.mjs';

const names = ['docnexus', 'database', 'codegraph', 'nacos', 'wiki'];
const snapshot = contract('project-capabilities', value => !!value && names.every(name => typeof value[name] === 'boolean'));

// 由各流程在装配时选择必需项。每次新运行或失败重试读取目标项目的配置。
function projectPreflight(required = [], baseline = false) {
  for (const name of required) if (!names.includes(name)) throw new Error(`未知的启动依赖 ${name}`);
  return { id: 'preflight', on: 'run.start', use: {
    id: baseline ? 'feature.environment' : 'environment.check', version: 1, config: { required, baseline }, idempotent: true, inputs: {},
    outputs: { branch: optional(T.text), capabilities: snapshot, ...(baseline && { baseline: optional(baselineType) }) },
    run(ctx) {
      fs.accessSync(ctx.root, fs.constants.R_OK | fs.constants.W_OK);
      const base = path.dirname(resolveProfileDir(ctx.root).dir);
      const status = capabilities(ctx.root, base);
      const missing = required.filter(name => !status[name].ok);
      if (missing.length) return failed('流程启动依赖未就绪：' + missing.map(name => name + ' ' + status[name].how).join('、'));
      const branch = spawnSync('git', ['symbolic-ref', '--short', 'HEAD'], { cwd: ctx.root, encoding: 'utf8' }).stdout?.trim();
      const head = baseline && branch && spawnSync('git', ['rev-parse', '--verify', 'HEAD'], { cwd: ctx.root, encoding: 'utf8' });
      return ok({ ...(branch && { branch }), ...(head?.status === 0 && { baseline: captureBaseline(ctx.root, head.stdout.trim()) }), capabilities: Object.fromEntries(names.map(name => [name, status[name].ok])) });
    },
  } };
}

export const docnexusPreflight = projectPreflight(['docnexus']);
export const featurePreflight = projectPreflight(['docnexus'], true);
