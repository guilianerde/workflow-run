import fs from 'node:fs';
import path from 'node:path';
import { spawnSync, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { contract } from '../core/assembly.mjs';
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
  return { id, prompt, inputs, outputs: { [name]: type }, reply: type, idempotent: true,
    run: (ctx, data) => wait('host', prompt, ctx.incoming?.reason ? { ...data, rework: ctx.incoming } : data),
    resume: (_ctx, _inputs, reply) => ok({ [name]: reply }),
  };
}

const optionalString = contract('optional-meaning', v => v === null || typeof v === 'string');
const documents = contract('docnexus-result', v => !!v && Array.isArray(v.categories));
export const queryKnowledge = {
  id: 'docnexus.query', inputs: { query: T.text }, outputs: { documents }, idempotent: true,
  async run({ root }, { query }) {
    const { knowledge } = await import('../scripts/knowledge.mjs');
    const result = knowledge(root, 'dev', { query });
    return result.ok ? ok({ documents: result }) : failed(result.message ?? result.error);
  },
};
export const glossary = {
  id: 'prd.glossary', inputs: { term: T.text }, outputs: { meaning: optionalString }, idempotent: true,
  run: ({ runInputs }, { term }) => ok({ meaning: Object.hasOwn(runInputs.source.glossary ?? {}, term) ? runInputs.source.glossary[term] : null }),
};
const reviewRules = ['每个验收条件可观察、可验证', '区分已确认事实、假设和待确认项', '指出缺失的边界、异常场景及范围'];
export const rulesService = {
  id: 'feature.review-rules', inputs: {}, outputs: { rules: T.rules }, rules: reviewRules, idempotent: true,
  run: () => ok({ rules: { version: hash(JSON.stringify(reviewRules)), rules: reviewRules } }),
};
export const loadRules = {
  id: 'review.load', inputs: {}, outputs: { rules: T.rules }, idempotent: true,
  run: async ctx => ok(await ctx.call('workflow.reviewRules', {})),
  resume: (_ctx, _inputs, child) => child.error ? failed(child.error) : ok(child.outputs),
};

export const wiki = {
  id: 'wiki.read-prd', inputs: { source: T.source }, outputs: { prd: T.prd }, reply: T.prd, idempotent: true,
  async run({ root }, { source }) {
    const dir = path.join(root, '.agents/skills/md-to-wiki');
    const requestPage = () => wait('host', '读取 url 指向的需求页，保留原文和页面版本。返回对象，text 为正文，source 为收到的原链接，version 为版本字符串。', { url: source.wikiUrl });
    if (!fs.existsSync(path.join(dir, 'wiki-config.json'))) return requestPage();
    const adapter = await import('../../md-to-wiki/scripts/upload.mjs');
    let config;
    try { config = adapter.loadWikiConfig(dir); }
    catch { return requestPage(); }
    const id = adapter.parsePageId(source.wikiUrl);
    if (!id) return failed('Wiki 来源缺少可读取的页面标识');
    const page = await adapter.getPage(config, id, { text: true });
    if (page.version == null) return failed('Wiki 未返回页面版本');
    return ok({ prd: { text: page.text, source: source.wikiUrl, version: String(page.version) } });
  },
  resume: (_ctx, { source }, prd) => prd.source === source.wikiUrl ? ok({ prd }) : failed('Wiki 回执来源与请求不一致'),
};
export const understand = {
  id: 'requirement.understand', inputs: { source: T.source, prd: optional(T.prd) }, outputs: { draft: T.draft }, reply: T.draft, idempotent: true,
  prompt: '根据本版 prd 正文和待办中已有的查询结果，提取用户目标与范围。返回三个字符串数组。points 写需求要点，' +
    'criteria 至少列一项可观察的验收结果，questions 只列仍需决定的业务问题，已明确时填空数组。',
  async run(ctx, { source, prd }) {
    const data = { prd: prd ?? { text: source.text, source: 'input', version: hash(source.text) } };
    if (source.knowledgeQuery) data.knowledge = await ctx.call('core.knowledge', { query: source.knowledgeQuery }, { checkpoint: data });
    if (source.term) data.term = await ctx.call('node.glossary', { term: source.term }, { checkpoint: data });
    return wait('host', this.prompt, data);
  },
  async resume(ctx, { source }, reply, checkpoint) {
    if (!reply.operationId) return ok({ draft: reply });
    if (reply.error) return failed(reply.error);
    const data = { ...checkpoint, ...reply.outputs };
    if (reply.outputs.documents && source.term) data.term = await ctx.call('node.glossary', { term: source.term }, { checkpoint: data });
    return wait('host', this.prompt, data);
  },
};
export const reviewDraft = hostTask('requirement.review', { draft: T.draft, rules: T.rules }, 'review', T.review,
  '按待办中 rules.rules 逐条核对 draft，检查验收条件能否验证、事实是否有依据、哪些边界仍待决定。' +
  '返回两个字符串数组，blockers 记录妨碍继续调研的问题，notes 写明依据和其余待核对项。');

export function confirmDocument(id, prompt = '请核对本轮文档。') {
  return { id, prompt, inputs: { document: T.document }, outputs: { document: T.document }, reply: T.confirmation, idempotent: true,
    run: (_ctx, data) => wait('user', prompt + ' 根据用户对这版正文的答复提交布尔字段 confirmed，需要修改时在 reason 中记录具体意见。', data),
    resume(_ctx, { document }, reply) {
      if (reply.confirmed) return ok({ document });
      return { status: 'rework', reason: reply.reason || '用户要求修订', evidence: { digest: hash(document.text), confirmed: false } };
    },
  };
}
export function publishDocument(kind) {
  return { id: 'document.publish-' + kind, kind, inputs: { document: T.document }, outputs: { artifact: T.artifact }, idempotent: true,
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
export function snapshot(ctx) {
  const branch = ctx.startup?.preflight?.branch ?? spawnSync('git', ['symbolic-ref', '--short', 'HEAD'], { cwd: ctx.root, encoding: 'utf8' }).stdout?.trim();
  return codeSnapshot(ctx.root, { branch, scope: { base: ctx.runInputs.base ?? 'HEAD' } });
}
export const recordChange = {
  id: 'change.snapshot', inputs: { summary: T.text }, outputs: { change: T.change }, idempotent: true,
  run: (ctx, { summary }) => ok({ change: { ...snapshot(ctx), summary } }),
};
// 兼容 1.0 的 staleChange(ctx, change, target, digest)。
export function staleChange(ctx, change, currentSnapshot, legacyDigest) {
  const currentDigest = currentSnapshot?.digest ?? legacyDigest ?? snapshot(ctx).digest;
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

async function execCheck([file, ...args], options) {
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

// 兼容 1.0 的 verification(id, target, reproduce)。
export function verification(id, options, legacyReproduce = false) {
  const reproduce = options?.reproduce ?? legacyReproduce;
  function finish(evidence) {
    if (reproduce && evidence.result !== 'failed') return failed('复现检查通过，尚未观察到报告的失败');
    if (!reproduce && evidence.result !== 'passed') {
      const reason = evidence.method === 'command' ? `本轮验证失败（退出码 ${evidence.exitCode}）` : '本轮验证失败';
      return { status: 'rework', reason, evidence };
    }
    return ok({ verification: evidence });
  }
  async function run(ctx, inputs, command) {
    const before = snapshot(ctx);
    if (inputs.change && inputs.change.digest !== before.digest) return staleChange(ctx, inputs.change, before);
    let exitCode = 0, stdout = '', stderr = '';
    try { ({ stdout, stderr } = await execCheck(command, { cwd: ctx.root, signal: ctx.signal, maxBuffer: 8 * 1024 * 1024 })); }
    catch (e) {
      if (!Number.isInteger(e.code)) throw e;
      exitCode = e.code; stdout = e.stdout ?? ''; stderr = e.stderr ?? '';
    }
    const after = snapshot(ctx);
    if (after.digest !== before.digest) return reproduce ? failed('复现期间代码有变更，请重新取得证据') : staleChange(ctx, inputs.change, after);
    return finish({ method: 'command', changeDigest: before.digest, command, exitCode, stdout: stdout.slice(-8192), stderr: stderr.slice(-8192),
      result: exitCode === 0 ? 'passed' : 'failed', ...(inputs.reproduction && { reproductionId: inputs.reproduction.id }) });
  }
  return { id, reproduce, inputs: reproduce ? { reproduction: T.reproduction } : { change: T.change, reproduction: optional(T.reproduction), previous: optional(T.verification) },
    outputs: { verification: T.verification }, reply: contract('verification-reply', v => argv(v) || observation(v)),
    run(ctx, inputs) {
      if (inputs.reproduction?.method === 'manual') {
        const before = snapshot(ctx);
        if (inputs.change && inputs.change.digest !== before.digest) return staleChange(ctx, inputs.change, before);
        const prompt = reproduce ? '请按复现步骤记录修复前的实际表现，并对照用例的预期。' :
          '请在修复后的当前版本重做原用例的步骤，与修复前的观察对照。';
        return { ...wait('user', prompt + '提交本次 result（passed 或 failed）、实际观察 observed 和可核对的证据引用 reference。',
          { ...inputs, changeDigest: before.digest }), checkpoint: { digest: before.digest } };
      }
      const command = inputs.previous?.command ?? ctx.runInputs.check;
      if (command) return run(ctx, inputs, command);
      return wait('user', reproduce ? '请提供复现原用例的检查命令参数数组，在项目根目录运行，观察到故障时应返回非零退出码。' :
        '请提供可在项目根目录执行的检查命令参数数组。', inputs);
    },
    resume(ctx, inputs, reply, checkpoint) {
      if (!checkpoint) return argv(reply) ? run(ctx, inputs, reply) : failed('此待办需要可执行的命令参数数组');
      if (!observation(reply)) return failed('此待办需要人工实测结果和证据引用');
      const now = snapshot(ctx);
      if (now.digest !== checkpoint.digest) return reproduce ? failed('人工复现期间代码有变更') : staleChange(ctx, inputs.change, now);
      return finish({ method: 'manual', result: reply.result, observed: reply.observed, reference: reply.reference,
        changeDigest: now.digest, reproductionId: inputs.reproduction.id });
    },
  };
}
