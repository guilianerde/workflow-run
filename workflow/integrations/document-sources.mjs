import fs from 'node:fs';
import path from 'node:path';
import { runStore } from '../core/state/store.mjs';
import { matchesVersion } from '../shared/evidence.mjs';
import { FILES, parseBranch } from '../lib/artifact-model.mjs';
import { hash } from '../lib/code-snapshot.mjs';
import { archivePath } from '../lib/requirements.mjs';
import { isDev } from '../lib/run-gates.mjs';
import { loadWorkspace } from '../lib/workspace-read.mjs';

function readArchive(file) {
  try { return fs.readFileSync(file, 'utf8'); } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    return null;
  }
}

function graphDocument(store, branch, id) {
  if (!fs.existsSync(store.fileOf(id))) return;
  const state = store.status(id);
  const kind = state.workflowId;
  if (!['tech','release'].includes(kind) || state.inputs.branch !== branch) return;
  const range = state.visits.findLast(v => v.key === (kind === 'tech' ? 'T0' : 'L0') && !v.supersededBy)?.outputs?.range;
  if (range?.branch === branch) return { kind, dir: range.dir, graph: true, techSource: range.techSource };
}

// 仅使用显式关联到当前需求、同一分支的完整运行。按有效路径选择最终轮次。
function linkedDevelopment(store, req, branch) {
  let latest;
  for (const [id, ref] of Object.entries(req.meta.graph_runs ?? {})) {
    if (!['feature', 'bug'].includes(ref.workflowId) || !fs.existsSync(store.fileOf(id))) continue;
    const state = store.status(id);
    if (state.status !== 'completed' || state.workflowId !== ref.workflowId) continue;
    const visits = state.path.map(visitId => state.visits.find(v => v.id === visitId));
    const snapshot = visits.findLast(v => v.outputs?.change)?.outputs.change;
    if (snapshot?.branch !== branch) continue;
    const completed_at = visits.at(-1).finished;
    if (latest && latest.completed_at >= completed_at) continue;
    const artifacts = {};
    for (const { key, id: visitId, outputs } of visits) {
      const name = { F3: 'requirement', F4: 'plan', F8: 'delivery', B5: 'delivery' }[key];
      if (!name) continue;
      const document = outputs?.artifact ?? outputs?.delivery;
      if (document?.digest) artifacts[name] = { ...document, version: visitId };
    }
    latest = { id, completed_at, validation: { snapshot }, artifacts, graph: true };
  }
  return latest;
}

function technicalCandidate(workspace, req, branch) {
  if (req.meta.pending_finalization?.kind === 'tech') return;
  return workspace.artifacts.findLast(a => a.kind === 'tech' && path.posix.dirname(a.path) === req.dir && a.branch === branch);
}

export function technicalSource(root, dir, branch, option) {
  if (option === false) return { mode: 'skipped' };
  let candidate;
  if (!option) {
    const workspace = loadWorkspace(root);
    const req = workspace.requirements.find(item => item.dir === dir);
    if (!req?.branches.includes(branch)) throw new Error('需求与本轮分支关联已变化');
    candidate = technicalCandidate(workspace, req, branch);
  }
  const file = option || candidate?.path;
  if (!file) return { mode: 'missing' };
  const body = readArchive(path.resolve(root, file));
  if (body === null) throw new Error('找不到指定技术方案 ' + file);
  const declared = parseBranch(body);
  if (declared && declared !== branch) throw new Error('技术方案分支与本轮不一致');
  return { mode: option ? 'explicit' : 'auto', path: file, digest: hash(body), ...(candidate && { version: candidate.version }) };
}

export function documentSources(root, branch, id) {
  const workspace = loadWorkspace(root);
  const store = runStore(root);
  const doc = workspace.runs.find(run => run.id === id && run.branch === branch) ?? graphDocument(store, branch, id);
  if (!doc || !['tech', 'release'].includes(doc.kind)) throw new Error('请指定目标分支上的技术方案或上线方案运行 id');
  const req = workspace.requirements.find(item => item.dir === doc.dir);
  if (!req || !req.branches.includes(branch)) throw new Error('需求与本轮分支关联已变化');
  const items = workspace.artifacts.filter((a) => path.posix.dirname(a.path) === req.dir && a.branch === branch);
  const latest = (kind) => req.meta.pending_finalization?.kind === kind ? null : items.findLast((a) => a.kind === kind);
  const reference = ({ path, cite, version }) => ({ path, cite, version });
  const legacy = workspace.runs.filter((run) => run.dir === req.dir && run.branch === branch && isDev(run)
    && run.status === 'completed' && run.completed_at).sort((a, b) => a.completed_at.localeCompare(b.completed_at)).at(-1);
  const linked = linkedDevelopment(store, req, branch);
  const dev = linked && (!legacy || linked.completed_at > legacy.completed_at) ? linked : legacy;
  const artifacts = {};
  const missing = [];
  const kinds = dev?.graph ? Object.keys(dev.artifacts) : dev ? ['requirement', 'delivery', 'plan', 'review', 'clarification'] : doc.kind === 'release' ? ['requirement', 'delivery'] : ['requirement'];
  for (const kind of kinds) {
    if (!dev) {
      const item = latest(kind);
      if (item) artifacts[kind] = reference(item);
      continue;
    }
    const record = dev.artifacts?.[kind];
    if (dev.graph) {
      if (matchesVersion(root, record)) artifacts[kind] = record;
      else missing.push(kind);
      continue;
    }
    const current = items.find((a) => a.path === `${req.dir}/${FILES[kind]}.md` && a.version === record?.version);
    const pending = req.meta.pending_finalization?.kind === kind;
    if (current && !pending && hash(current.text) === record.hash) {
      artifacts[kind] = reference(current);
      continue;
    }
    if (Number.isSafeInteger(record?.version) && record.version > 0) {
      const archive = archivePath(root, req.abs, kind, record.version);
      const text = readArchive(archive);
      if (text && hash(text) === record.hash && parseBranch(text) === branch) {
        artifacts[kind] = { path: path.relative(root, archive).split(path.sep).join('/'), cite: workspace.layout.ref(path.join(req.abs, `${FILES[kind]}.md`)), version: record.version };
        continue;
      }
    }
    // 发布 Wiki 或更新 DocNexus 状态会改变文件哈希，仍可按登记版本读取为待核对的背景。
    if (current && !pending) artifacts[kind] = { ...reference(current), content_changed: true };
    else if (kind !== 'clarification' || record) missing.push(kind);
  }
  const tech = doc.kind === 'release' && !doc.graph ? technicalCandidate(workspace, req, branch) : null;
  if (doc.graph) {
    for (const [kind, item] of Object.entries(artifacts)) {
      if (!item.digest) item.digest = hash(fs.readFileSync(path.resolve(root, item.path)));
      if (item.content_changed) missing.push(kind + ' 已变化，仅供核对');
    }
  }
  return { dev: dev ? { id: dev.id, completed_at: dev.completed_at, snapshot: dev.validation?.snapshot ?? null } : null,
    artifacts, missing,
    ...(doc.graph && !dev && { hint: '未找到同需求同分支的已完成开发记录。使用其他图运行前请确认归属并通过 flow link 关联。' }),
    ...(doc.kind === 'release' ? { tech: doc.graph ? doc.techSource : tech ? reference(tech) : null } : {}) };
}
