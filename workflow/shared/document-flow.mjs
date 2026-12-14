import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { contract, defineGuide, defineNode, defineStep, defineWorkflow } from '../core/api.mjs';
import { find } from '../lib/requirement-read.mjs';
import { resolveProfileDir } from '../lib/project.mjs';
import { hash } from '../lib/code-snapshot.mjs';
import { parseBranch } from '../lib/artifact-model.mjs';
import documentSources from '../capabilities/document-sources/capability.mjs';
import { technicalSource } from '../integrations/document-sources.mjs';
import { archiveVersion } from './archive.mjs';
import { matchesVersion } from './evidence.mjs';
import { knowledgeFor } from '../capabilities/knowledge/capability.mjs';
import { T, accept, failed, hostTask, ok, optional, wait } from './modules.mjs';
import { docnexusPreflight } from './preflight.mjs';

const text = T.text.validate;
const range = contract('document-range', r => text(r?.head) && text(r.baseCommit) && text(r.dir) && text(r.branch) && text(r.base));
const prd = contract('document-prd', r => (text(r?.summary) && r.skipped === undefined ||
  text(r?.skipped) && r.summary === undefined) && (r.version === undefined || text(r.version)), 2);
const techOption = contract('tech-option', item => item === false || text(item));
const template = contract('document-template', r => T.artifact.validate(r) && text(r.text));
const ref = contract('branch-ref', value => text(value) && !value.startsWith('-') && !/[\s~^:?*\[\\]/.test(value) && !value.includes('..'));

function commit(root, name) {
  for (const branch of [name, 'origin/' + name]) {
    try {
      return execFileSync('git', ['rev-parse', '--verify', '--end-of-options', branch + '^{commit}'],
        { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
    } catch { /* 继续尝试远端跟踪分支 */ }
  }
  throw new Error('无法解析分支 ' + name);
}

async function loadTemplate(root, skill) {
  const { resolveTemplate } = await import('../scripts/resolve.mjs');
  const resolved = resolveTemplate(root, skill, 'template.md');
  if (!resolved.ok) throw new Error(resolved.hint ?? resolved.message);
  const body = fs.readFileSync(path.resolve(root, resolved.path), 'utf8');
  return { path: resolved.path, source: resolved.source, text: body, digest: hash(body) };
}

function archive(ctx, { range, document, template, prd }, kind, skill) {
  const { branch, base, dir, head, baseCommit, techSource } = range;
  return archiveVersion(ctx, { kind, branch, dir, text: document.text,
    context: { head, baseCommit, prd, ...(techSource && { techSource }) },
    async check(pending) {
      if ((!techSource?.path || matchesVersion(ctx.root, techSource)) && commit(ctx.root, branch) === head &&
        commit(ctx.root, base) === baseCommit && (await loadTemplate(ctx.root, skill)).digest === template.digest) return;
      if (pending) return failed('收尾期间分支、模板或技术方案变化，请先核对原收尾 ' + pending.run_id);
      return { status: 'rework', reason: '分支、模板或技术方案已变化，重新核对本版依据', evidence: { head } };
    },
  });
}

export function documentFlow(kind, prefix, skill) {
  const inputs = { branch: ref, base: ref, prd: optional(T.text), ...(kind === 'release' && { tech: optional(techOption) }) };
  const prepare = defineStep({
    id: kind + '.prepare', version: 2, inputs, outputs: { range }, idempotent: true,
    run({ root }, { branch, base, tech }) {
      const installed = path.resolve(resolveProfileDir(root).dir, '..', skill, 'skill.json');
      if (!fs.existsSync(installed)) return failed('请先安装 ' + skill);
      const req = find(root, branch);
      if (!req) return failed('请先核对目标开发分支并绑定需求 ' + branch);
      const head = commit(root, branch);
      const baseCommit = commit(root, base);
      const stat = execFileSync('git', ['diff', '--shortstat', baseCommit + '...' + head, '--'], { cwd: root, encoding: 'utf8' }).trim();
      const techSource = kind === 'release' ? technicalSource(root, req, branch, tech) : null;
      return ok({ range: { branch, base, head, baseCommit, stat, dir: req.dir,
        ...(techSource && { techSource }), ...(techSource?.path && { tech: techSource.path }) } });
    },
  });
  const source = defineStep({
    id: kind + '.prd', version: 2, inputs: { source: optional(T.text) }, outputs: { prd }, reply: prd, idempotent: true,
    run: (_ctx, data) => data.source ? wait('host', '读取指定 PRD，提交 {summary,version} 或含回退原因的 {skipped}，两者互斥，版本可用时用字符串保留。', data)
      : ok({ prd: { skipped: '未指定 PRD' } }),
    resume: (_ctx, { source }, reply) => reply.source !== undefined && reply.source !== source
      ? failed('PRD 来源与请求不一致') : ok({ prd: { ...reply, source } }),
  });
  const collect = hostTask(kind + '.collect', { range, prd }, 'facts', T.text,
    '按本轮提交范围和 sources 核对项目事实。只引用已核实的版本，注明来源、风险和缺失项。返回事实摘要字符串。');
  const facts = defineStep({ ...collect, version: 2, uses: ['workflow.knowledge', 'workflow.documentSources'],
    async run(ctx, data) {
      const { sources } = await ctx.call('workflow.documentSources', { branch: data.range.branch });
      const pending = collect.run(ctx, data);
      pending.request.data.sources = sources;
      return pending;
    },
  });
  const load = defineStep({ id: kind + '.template', version: 1, inputs: {}, outputs: { template }, idempotent: true,
    run: async ({ root }) => ok({ template: await loadTemplate(root, skill) }),
  });
  const draft = defineStep({
    ...hostTask(kind + '.draft', { range, prd, facts: T.text, template }, 'document', T.document,
      '按 template.text 和本轮依据起草，核查事实与元信息，提交 {text}。'),
    async resume({ root }, { range }, document) {
      const { diffRange } = await import('../scripts/lint-doc.mjs');
      if (parseBranch(document.text) !== range.branch || diffRange(document.text) !== range.base + '...' + range.branch) {
        return failed('草稿对比分支必须与本轮开发分支、基线一致');
      }
      const { createSkillDocumentPolicy } = await import('../integrations/skill-document-policy.mjs');
      const lint = createSkillDocumentPolicy(root).validate({ kind, text: document.text });
      return lint.ok ? ok({ document }) : failed('文档自检失败：' + lint.errors.join('、'));
    },
  });
  const publish = defineStep({ id: kind + '.publish', version: 2, writes: true, inputs: { range, document: T.document, template, prd },
    outputs: { artifact: T.artifact }, idempotent: true, run: (ctx, data) => archive(ctx, data, kind, skill) });
  const fromNode = specs => Object.fromEntries(Object.keys(specs).map(key => [key, 'node.' + key]));
  const fromRun = Object.fromEntries(Object.keys(inputs).map(key => [key, 'run.input.' + key]));
  const sources = { range: prefix + '0.range', prd: prefix + '1.prd' };
  function position(i, goal, from, use, id, guide) {
    const { incoming, ...inputs } = use.inputs;
    const steps = [{ id, use, from: { ...fromNode(inputs), ...(incoming && { incoming: 'run.incoming' }) }, guides: guide ? ['workflow.' + guide] : [] }];
    const expose = Object.fromEntries(Object.keys(use.outputs).map(key => [key, id + '.' + key]));
    return { key: prefix + i, from, use: defineNode({ id: kind + '-' + id, version: 3, goal, inputs, outputs: use.outputs, expose, steps, accept,
      ...(id === 'publish' && { acceptRework: ({ inputs, evidence }) => evidence.head === inputs.range.head }) }) };
  }
  const nodes = [
    position(0, '核对分支和需求归属', fromRun, prepare, 'prepare'),
    position(1, '取得 PRD 或记录回退原因', { source: 'run.input.prd' }, source, 'source', 'prd'),
    position(2, '提取三点差异与交付依据', sources, facts, 'collect', 'collect'),
    { key: prefix + 3, from: { ...sources, facts: prefix + '2.facts' },
      use: defineNode({ id: kind + '-compose', version: 3, goal: '按团队模板起草和自检', inputs: { range, prd, facts: T.text }, outputs: { document: T.document, template },
        expose: { document: 'draft.document', template: 'load.template' },
        steps: [{ id: 'load', use: load }, { id: 'draft', use: draft, guides: ['workflow.draft'],
          from: { incoming: 'run.incoming', range: 'node.range', prd: 'node.prd', facts: 'node.facts', template: 'load.template' } }], accept }) },
    position(4, '按需求归档本版文档', { ...sources, document: prefix + '3.document', template: prefix + '3.template' }, publish, 'publish'),
  ];
  return defineWorkflow({ id: kind, version: 2, entry: prefix + 0, inputs, nodes, hooks: [docnexusPreflight],
    shared: [{ id: 'knowledge', use: knowledgeFor(skill) }, { id: 'documentSources', use: documentSources }],
    guides: ['prd', 'collect', 'draft'].map(id => defineGuide({ id, version: 1, file: id + '.md', source: 'builtin' })),
    transitions: [
      ...nodes.map(({ key }, i) => ({ id: key + '-ready', from: key, to: nodes[i + 1]?.key ?? '$end' })),
      { id: 'source-changed', from: prefix + 4, to: prefix + 0, on: 'rework', when: ({ inputs, evidence }) => evidence.head === inputs.range.head },
    ],
  });
}
