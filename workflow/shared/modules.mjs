import fs from 'node:fs';
import path from 'node:path';
import { spawnSync, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { contract, defineStep, incoming } from '../core/api.mjs';
import { codeSnapshot, hash } from '../lib/code-snapshot.mjs';

const exec = promisify(execFile);
const text = x => typeof x === 'string' && x.trim().length > 0;
const strings = x => Array.isArray(x) && x.every(text);
const argv = v => Array.isArray(v) && v.length > 0 && v.every(text);
const observation = v => !!v && ['passed', 'failed'].includes(v.result) && text(v.observed) && text(v.reference);
export const T = {
  text: contract('text', text),
  source: contract('requirement-source', v => !!v && (v.text === undefined || typeof v.text === 'string') && (v.wikiUrl === undefined || typeof v.wikiUrl === 'string') && (text(v.text) || text(v.wikiUrl))),
  prd: contract('prd', v => !!v && text(v.text) && text(v.source) && text(v.version)),
  draft: contract('requirement-draft', v => !!v && strings(v.points) && strings(v.criteria) && strings(v.questions)),
  rules: contract('review-rules', v => !!v && text(v.version) && strings(v.rules) && v.rules.length > 0),
  review: contract('review', v => !!v && strings(v.blockers) && strings(v.notes)),
  progress: contract('scenario-progress', v => !!v && Number.isSafeInteger(v.remaining) && v.remaining >= 0 && strings(v.checked) && strings(v.sources) && v.sources.length > 0),
  document: contract('document-text', v => !!v && text(v.text)),
  artifact: contract('document-version', v => !!v && text(v.path) && text(v.digest)),
  change: contract('code-change', v => !!v && text(v.digest) && text(v.summary)),
  command: contract('command-argv', argv),
  verification: contract('test-evidence', v => !!v && text(v.changeDigest) && (v.method === 'manual' ? observation(v) :
    argv(v.command) && Number.isInteger(v.exitCode) && v.result === (v.exitCode === 0 ? 'passed' : 'failed'))),
  reproduction: contract('reproduction', v => !!v && text(v.id) && text(v.expected) && text(v.actual) && strings(v.steps) && v.steps.length > 0 && [undefined, 'command', 'manual'].includes(v.method)),
  cause: contract('cause', v => !!v && text(v.cause) && text(v.evidence) && text(v.scope)),
  decision: contract('delivery-choice', v => !!v && ['deliver', 'repair'].includes(v.choice) && (v.acceptedRisks === undefined || strings(v.acceptedRisks))),
  confirmation: contract('confirmation', v => !!v && typeof v.confirmed === 'boolean'),
};
export const optional = type => ({ contract: type, optional: true });
export const ok = outputs => ({ status: 'ok', outputs });
export const failed = reason => ({ status: 'failed', reason });
export const wait = (recipient, prompt, data = {}) => ({ status: 'wait', request: { recipient, prompt, data } });
const passed = { pass: true };
export const accept = () => passed;

export function hostTask(id, inputs, name, type, prompt) {
  return defineStep({ id, version: 1, prompt, inputs: { ...inputs, incoming: optional(incoming) }, outputs: { [name]: type }, reply: type, idempotent: true,
    run: (_ctx, { incoming, ...data }) => wait('host', prompt, incoming?.reason ? { ...data, rework: incoming } : data),
    resume: (_ctx, _inputs, reply) => ok({ [name]: reply }),
  });
}

export function confirmDocument(id, prompt = '请核对本轮文档。') {
  return defineStep({ id, version: 1, prompt, inputs: { document: T.document }, outputs: { document: T.document }, reply: T.confirmation, idempotent: true,
    run: (_ctx, data) => wait('user', prompt + ' 根据用户对这版正文的答复提交布尔字段 confirmed，需要修改时在 reason 中记录具体意见。', data),
    resume(_ctx, { document }, reply) {
      if (reply.confirmed) return ok({ document });
      return { status: 'rework', reason: reply.reason || '用户要求修订', evidence: { digest: hash(document.text), confirmed: false } };
    },
  });
}
export function publishDocument(kind) {
  return { id: 'document.publish-' + kind, version: 1, inputs: { document: T.document }, outputs: { artifact: T.artifact }, idempotent: true,
    run(ctx, { document }) {
      const digest = hash(document.text);
      const relative = path.join('workflow-run', 'runs', ctx.runId, 'artifacts', ctx.visitId, kind + '-' + digest + '.md');
      const file = path.join(ctx.root, relative);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      if (!fs.existsSync(file)) {
        const tmp = file + '.' + ctx.operationId + '.tmp';
        fs.writeFileSync(tmp, document.text); fs.renameSync(tmp, file);
      }
      if (hash(fs.readFileSync(file)) !== digest) return failed('已发布文档内容发生变化');
      return ok({ artifact: { path: relative, digest } });
    },
  };
}
export function snapshot(ctx, source = {}) {
  const branch = source.branch ?? spawnSync('git', ['symbolic-ref', '--short', 'HEAD'], { cwd: ctx.root, encoding: 'utf8' }).stdout?.trim();
  const scope = { base: source.base ?? 'HEAD' };
  if (source.exclude !== undefined) scope.exclude = source.exclude;
  return codeSnapshot(ctx.root, { branch, scope });
}
export const recordChange = {
  id: 'change.snapshot', version: 2, uses: ['core.codeSnapshot'], inputs: { summary: T.text, branch: optional(T.text), base: optional(T.text) }, outputs: { change: T.change }, idempotent: true,
  async run(ctx, { summary, ...scope }) {
    const { snapshot } = await ctx.call('core.codeSnapshot', scope);
    return ok({ change: { ...snapshot, summary } });
  },
};
export function staleChange(ctx, change, currentSnapshot) {
  const currentDigest = currentSnapshot?.digest ?? snapshot(ctx, change).digest;
  if (currentDigest === change.digest) return null;
  return { status: 'rework', reason: '代码已变化，重新取得本轮实现和验证证据',
    evidence: { result: 'stale', changeDigest: change.digest, currentDigest } };
}

const batchExtension = /^\.(?:cmd|bat)$/i;

function findWindowsBatch(file, cwd) {
  const extension = path.extname(file);
  if (extension && !batchExtension.test(extension)) return;
  const extensions = extension ? [''] : (process.env.PATHEXT || '.COM;.EXE;.BAT;.CMD').split(';').filter(ext => batchExtension.test(ext));
  const dirs = path.basename(file) === file ? [cwd, ...(process.env.PATH ?? '').split(';').filter(Boolean)] : [cwd];
  for (const dir of dirs) {
    for (const ext of extensions) {
      const candidate = path.resolve(cwd, dir.replace(/^"(.*)"$/, '$1'), file + ext);
      if (fs.statSync(candidate, { throwIfNoEntry: false })?.isFile()) return candidate;
    }
  }
}

function quoteBatchArgument(arg) {
  // Keep quote pairs balanced for cmd.exe and for launchers that forward %* to an executable.
  if (/^[\w#$*+.\-/:?@\\]+$/.test(arg) && !arg.endsWith('\\')) return arg;
  const quoted = arg.replace(/\\+|[%"]/g, (part, offset) => {
    if (part === '"') return '""';
    // %cd:~,% expands to an empty string, leaving the preceding % literal.
    if (part === '%') return '%%cd:~,%';
    const next = arg[offset + part.length];
    return next === undefined || next === '"' ? part + part : part;
  });
  return `"${quoted}"`;
}

export async function execCheck([file, ...args], options) {
  let batch;
  try {
    try { return await exec(file, args, options); }
    catch (error) {
      if (process.platform !== 'win32' || !['ENOENT', 'EINVAL'].includes(error.code)) throw error;
      batch = findWindowsBatch(file, options.cwd);
      if (!batch) throw error;
    }

    if (/[\0\r\n"%^]/.test(batch) || args.some(arg => /[\0\r\n]/.test(arg))) {
      throw Object.assign(new Error('批处理路径或参数含 cmd.exe 无法安全传递的字符'), { code: 'EINVAL' });
    }
    const commandLine = [`"${batch}"`, ...args.map(quoteBatchArgument)].join(' ');
    return await exec(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/e:on', '/v:off', '/c', `"${commandLine}"`], {
      ...options, windowsVerbatimArguments: true,
    });
  } catch (error) {
    if (!['ENOENT', 'EINVAL', 'EACCES', 'EPERM'].includes(error.code)) throw error;
    const hint = batch
      ? `已解析到 ${JSON.stringify(batch)}，请检查批处理路径、参数和 cmd.exe。`
      : '请检查命令、参数和 PATH，或提供可执行文件的完整路径。';
    throw new Error(`无法启动检查命令 ${JSON.stringify(file)}（${error.code}）。${error.message}。${hint}`, { cause: error });
  }
}

function finishVerification(evidence, reproduce) {
  if (evidence.reproductionId && evidence.method === 'command' &&
    /MODULE_NOT_FOUND|Cannot find module|command not found|no tests? (?:found|ran|collected)|Missing script:|SyntaxError:/i.test(evidence.stderr + '\n' + evidence.stdout)) {
    return failed('测试环境或用例入口异常，请核对后重试本轮检查');
  }
  if (reproduce && evidence.result !== 'failed') return failed('复现检查通过，尚未观察到报告的失败');
  if (!reproduce && evidence.result !== 'passed') {
    const reason = evidence.method === 'command' ? `本轮验证失败（退出码 ${evidence.exitCode}）` : '本轮验证失败';
    return { status: 'rework', reason, evidence };
  }
  return ok({ verification: evidence });
}

export async function runCommandCheck(ctx, inputs, command, reproduce = false) {
  const before = snapshot(ctx, inputs.change ?? inputs);
  if (inputs.change && inputs.change.digest !== before.digest) return staleChange(ctx, inputs.change, before);
  let exitCode = 0, stdout = '', stderr = '';
  try { ({ stdout, stderr } = await execCheck(command, { cwd: ctx.root, signal: ctx.signal, maxBuffer: 8 * 1024 * 1024 })); }
  catch (e) {
    if (!Number.isInteger(e.code)) throw e;
    exitCode = e.code; stdout = e.stdout ?? ''; stderr = e.stderr ?? '';
  }
  const after = snapshot(ctx, inputs.change ?? inputs);
  if (after.digest !== before.digest) return reproduce ? failed('复现期间代码有变更，请重新取得证据') : staleChange(ctx, inputs.change, after);
  return finishVerification({ method: 'command', changeDigest: before.digest, command, exitCode, stdout: stdout.slice(-8192), stderr: stderr.slice(-8192),
    result: exitCode === 0 ? 'passed' : 'failed', ...(inputs.reproduction && { reproductionId: inputs.reproduction.id }) }, reproduce);
}

const verificationReply = contract('verification-reply', v => argv(v) || observation(v));

export function verification(id, { reproduce = false } = {}) {
  return { id, version: 2, inputs: reproduce
    ? { reproduction: T.reproduction, base: optional(T.text), branch: optional(T.text), check: optional(T.command) }
    : { change: T.change, reproduction: optional(T.reproduction), previous: optional(T.verification), check: optional(T.command) },
    outputs: { verification: T.verification }, reply: verificationReply,
    run(ctx, inputs) {
      if (inputs.reproduction?.method === 'manual') {
        const before = snapshot(ctx, inputs.change ?? inputs);
        if (inputs.change && inputs.change.digest !== before.digest) return staleChange(ctx, inputs.change, before);
        const prompt = reproduce ? '请按复现步骤记录修复前的实际表现，并对照用例的预期。' :
          '请在修复后的当前版本重做原用例的步骤，与修复前的观察对照。';
        return { ...wait('user', prompt + '提交本次 result（passed 或 failed）、实际观察 observed 和可核对的证据引用 reference。',
          { ...inputs, changeDigest: before.digest }), checkpoint: { digest: before.digest } };
      }
      const command = inputs.previous?.command ?? inputs.check;
      if (command) return runCommandCheck(ctx, inputs, command, reproduce);
      return wait('user', reproduce ? '请提供复现原用例的检查命令参数数组，在项目根目录运行，观察到故障时应返回非零退出码。' :
        '请提供可在项目根目录执行的检查命令参数数组。', inputs);
    },
    resume(ctx, inputs, reply, checkpoint) {
      if (!checkpoint) return argv(reply) ? runCommandCheck(ctx, inputs, reply, reproduce) : failed('此待办需要可执行的命令参数数组');
      if (!observation(reply)) return failed('此待办需要人工实测结果和证据引用');
      const now = snapshot(ctx, inputs.change ?? inputs);
      if (now.digest !== checkpoint.digest) return reproduce ? failed('人工复现期间代码有变更') : staleChange(ctx, inputs.change, now);
      return finishVerification({ method: 'manual', result: reply.result, observed: reply.observed, reference: reply.reference,
        changeDigest: now.digest, reproductionId: inputs.reproduction.id }, reproduce);
    },
  };
}
