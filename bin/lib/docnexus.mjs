// DocNexus：接入、模板导入记录与状态提示

import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { templateStatus, STATUS_TEXT, TEMPLATES } from '../seed-templates.mjs';
import { TPL_DIR, IS_WIN, MANIFEST, PKG, CANON_DIR, step, ok, warn, fail, writeFile, readJson, toPosix, lstat, findManifests, removeLink, docnexusWorkspace, docnexusInternal, HOME, INSTALL_BASES } from './core.mjs';

import { cliEntry, commandError, inspectDocNexus, runGlobal, WORKSPACE } from '../../workflow/lib/docnexus.mjs';

// 识别会与新绑定冲突的旧布局，交由项目维护者显式迁移。
export function legacyDocNexusPaths(root) {
  const workspace = docnexusWorkspace(root);
  const oldOutput = ['project.json', 'package.json', 'node_modules', 'skills', 'schemas', 'drafts', 'store', '.runtime']
    .some((name) => lstat(path.join(workspace, name)));
  const marker = readJson(path.join(docnexusInternal(root), 'project.json'));
  const legacyRoot = path.join(root, 'docnexus');
  const rootPackage = readJson(path.join(legacyRoot, 'package.json'));
  const oldRoot = fs.existsSync(path.join(legacyRoot, 'project.json'))
    || Object.keys(rootPackage?.dependencies ?? {}).some((name) => /(^|\/)docnexus$/.test(name))
    || (marker?.format_version === 7 && marker.output_dir === '.');
  return [
    ...(oldOutput ? [workspace] : []),
    path.join(root, HOME, '.docnexus'),
    ...(oldRoot ? [legacyRoot] : []),
    ...INSTALL_BASES.flatMap((base) => ['docnexus', 'docnexus-extract', 'docnexus-ingest', 'docnexus-recall', 'docnexus-library', 'docnexus-maintain']
      .map((name) => path.join(root, HOME, base, name))),
  ].filter((dir) => lstat(dir));
}

export function checkNodeForDocNexus() {
  const [maj, min] = process.versions.node.split('.').map(Number);
  if (maj < 22 || (maj === 22 && min < 13)) fail(`必装组件 DocNexus 需要 Node >= 22.13，当前为 v${process.versions.node}。请升级 Node 后重试。`);
  ok(`Node v${process.versions.node}`);
}
function linkDocNexusSkills(root, dirs, srcRoot, records) {
  if (!fs.existsSync(srcRoot)) return;
  const names = fs.readdirSync(srcRoot, { withFileTypes: true })
    .filter(e => e.isDirectory() && fs.existsSync(path.join(srcRoot, e.name, 'SKILL.md')))
    .map(e => e.name);
  for (const rel of dirs) {
    const dst = path.join(root, rel);
    fs.mkdirSync(dst, { recursive: true });
    const actualDir = fs.realpathSync(dst);
    for (const name of names) {
      const key = toPosix(path.join(rel, name));
      const link = path.join(dst, name);
      const target = path.relative(actualDir, fs.realpathSync(path.join(srcRoot, name)));
      const st = lstat(link);
      if (st) {
        const current = st.isSymbolicLink() ? fs.readlinkSync(link) : null;
        if (current && path.resolve(actualDir, current) === path.resolve(actualDir, target)) continue;
        const legacy = path.join(fs.realpathSync(root), '.docnexus', 'skills', name);
        if (!current || (current !== records[key] && path.resolve(actualDir, current) !== legacy)) {
          warn(`保留已有的 DocNexus 入口：${link}`);
          continue;
        }
        removeLink(link);
      }
      try {
        fs.symlinkSync(target, link, 'dir');
        records[key] = fs.readlinkSync(link);
      } catch (err) { warn(`无法创建软链接 ${link}（${err.code}）`); }
    }
  }
}

// 本项目 agent 的说明段落：在业务项目根运行，知识路径使用 CLI 返回值。
// 用自己的标记，不碰 DocNexus 自己的段落
const CTX_START = '<!-- workflow-run:docnexus:start -->';
const CTX_END = '<!-- workflow-run:docnexus:end -->';
// AGENTS.md 由 codex / doubao / workbuddy 共用：命令指向装了 workflow 的那个目录（--copy 只装 workbuddy 时没有 .agents/skills）
function contextBlock(root, file, state) {
  const has = (dir) => fs.existsSync(path.join(root, dir, 'workflow', 'scripts', 'docnexus.mjs'));
  const dir = file === 'CLAUDE.md' ? '.claude/skills' : file === 'QWEN.md' ? '.qwen/skills' : ['.agents/skills', '.codebuddy/skills'].find(has) ?? '.agents/skills';
  const run = `${dir}/workflow/scripts/docnexus.mjs`;
  const command = has(dir) ? `node ${run}` : state.bin;
  const index = file === 'CLAUDE.md' ? `@${HOME}/docnexus/CONCEPTS.md` : `\`${HOME}/docnexus/CONCEPTS.md\`（每个任务开始时读）`;
  return [
    CTX_START,
    `## DocNexus 项目记忆（在 ${HOME}/）`,
    '',
    `本项目的 DocNexus 工作区在 \`${HOME}/docnexus/\`，概念索引：${index}`,
    '',
    state.mode === 'global'
      ? `- 全局 CLI 通过业务根的 \`.docnexus.json\` 绑定本项目，Git 模式为 \`${state.git_mode}\`。运行 \`docnexus status\` 检查知识位置，草稿和索引位于 \`${state.internal}/\`。`
      : `- format 7 本地模式使用 \`./.docnexus/node_modules/.bin/docnexus\` 和 \`.docnexus/project.json\`（init --output-dir ${HOME}）。辅助脚本用 \`node ${run} --node .docnexus/skills/<…>.mjs <参数>\`。`,
    `- 从业务根用 \`${command} <参数>\` 查询。团队文档引用 \`${WORKSPACE}/library/<库内路径>\`。`,
    '- 规划或改代码前，看任务是否涉及概念索引里的概念，或已记录的决定、组件、约定；涉及就用 `docnexus-recall` skill 查，并以查到的内容为依据。',
    '- 任务产生值得保留的决定或知识时，提出用 `docnexus` skill 沉淀；没有用户同意不写入。',
    CTX_END,
  ].join('\n');
}
const insertBlock = (cur, start, end, block) => {
  const a = cur.indexOf(start); const b = cur.indexOf(end);
  return a >= 0 && b > a ? `${cur.slice(0, a)}${block}${cur.slice(b + end.length)}` : `${cur}${!cur || cur.endsWith('\n\n') ? '' : cur.endsWith('\n') ? '\n' : '\n\n'}${block}\n`;
};
// 删掉 start…end 段落，文件只剩这段时删文件；返回是否删了
function dropBlock(f, start, end) {
  if (!fs.existsSync(f)) return false;
  const cur = fs.readFileSync(f, 'utf8');
  const a = cur.indexOf(start); const b = cur.indexOf(end);
  if (a < 0 || b < a) return false;
  const rest = [cur.slice(0, a).replace(/\n+$/, ''), cur.slice(b + end.length).replace(/^\n+/, '')].filter(Boolean).join('\n\n');
  if (rest) fs.writeFileSync(f, `${rest}\n`); else fs.rmSync(f);
  return true;
}
export function writeDocNexusContext(root, files, state) {
  for (const file of files) {
    const f = path.join(root, file);
    const cur = fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : '';
    const next = insertBlock(cur, CTX_START, CTX_END, contextBlock(root, file, state));
    if (next !== cur) { fs.writeFileSync(f, next); ok(`${file} 已写入 DocNexus 段落（工作区在 ${HOME}/docnexus/）`); }
  }
}
export const removeDocNexusContext = (root) => ['CLAUDE.md', 'AGENTS.md', 'QWEN.md'].filter((file) => dropBlock(path.join(root, file), CTX_START, CTX_END));

// 选择的环境 → 本项目里要链接 DocNexus skills 的目录与要写段落的文件
function agentTargets(sel) {
  const dirs = new Set(); const files = new Set();
  if (sel.includes('claude')) { dirs.add(path.join('.claude', 'skills')); files.add('CLAUDE.md'); }
  if (sel.includes('codex') || sel.includes('doubao')) { dirs.add(CANON_DIR); files.add('AGENTS.md'); }
  if (sel.includes('qwen')) { dirs.add(path.join('.qwen', 'skills')); files.add('QWEN.md'); }
  // WorkBuddy 读项目的 AGENTS.md（与 CODEBUDDY.md 并存）
  if (sel.includes('workbuddy')) { dirs.add(path.join('.codebuddy', 'skills')); files.add('AGENTS.md'); }
  return { dirs: [...dirs], files: [...files] };
}

export function refreshDocNexusLinks(root, sel, state = inspectDocNexus(root)) {
  if (!state.ok) fail(state.how);
  let source = path.join(docnexusInternal(root), 'skills');
  if (state.mode === 'global') {
    const r = runGlobal(root, ['--json', 'skills', 'sync'], { encoding: 'utf8' });
    if (r.status !== 0) fail(commandError(r));
    source = JSON.parse(r.stdout).destination;
    if (!source || !fs.existsSync(path.join(source, 'docnexus', 'SKILL.md'))) fail('全局 DocNexus 未返回有效的官方 Skills 目录，请检查安装。');
  }
  const found = findManifests(root);
  const records = Object.assign({}, ...found.map(x => x.m.docnexusLinks).reverse());
  const targets = agentTargets(sel);
  linkDocNexusSkills(root, targets.dirs, source, records);
  if (found.length && Object.keys(records).length) {
    const { m, base } = found[0];
    writeFile(path.join(base, MANIFEST), JSON.stringify({ ...m, docnexusLinks: records }, null, 2) + '\n');
  }
  writeDocNexusContext(root, targets.files, state);
}

// 在安装宿主文件前检查绑定，已有库只复用，旧布局只报告。
export function setupDocNexus(root) {
  let state = inspectDocNexus(root);
  const legacy = legacyDocNexusPaths(root);
  if (legacy.length) fail('发现旧版 DocNexus：' + legacy.map(dir => toPosix(path.relative(root, dir))).join('、') + '。请先备份并按 docs/docnexus-integration-plan.md 迁移；原文件已保留。');
  if (state.ok) return state;
  const localSpec = process.env.DOCNEXUS_PKG;
  const fresh = !state.mode && ['unbound', 'cli_missing'].includes(state.code);
  if (!fresh && !(state.code === 'local_cli_missing' && localSpec)) fail(state.how);
  if (fresh) {
    const workspace = docnexusWorkspace(root);
    const globalKnowledge = !localSpec || lstat(path.join(workspace, '.docnexus-project.json'));
    if (globalKnowledge && fs.existsSync(workspace) && fs.readdirSync(workspace).length) {
      fail('固定知识目录已有内容，业务项目尚未绑定。请核对知识库所属项目，按 docs/docnexus-integration-plan.md 登记后重试。');
    }
  }
  if (localSpec) {
    // 已有的离线包来源约定显式选择本地安装。
    const npm = spawnSync(IS_WIN ? 'npm.cmd' : 'npm', ['install', '--prefix', './.docnexus', '--save-exact', localSpec],
      { cwd: root, stdio: 'inherit', shell: IS_WIN });
    if (npm.status !== 0) fail('npm 安装必装组件 DocNexus 失败。');
    const entry = cliEntry(root);
    if (!entry || spawnSync(process.execPath, [entry, 'init', '--output-dir', HOME, '--agent', 'none'], { cwd: root, stdio: 'inherit' }).status !== 0) fail('DocNexus 本地初始化失败。');
  } else {
    if (state.code === 'cli_missing') fail(state.how);
    if (lstat(path.join(root, HOME, '.git'))) fail('workflow-run/ 属于独立文档仓库，无法在业务 Git 中登记此知识目录。已有 format 7 项目可继续使用原绑定。');
    const r = runGlobal(root, ['--json', 'init', '--knowledge-dir', WORKSPACE, '--use-host-git', '--agent', 'none'], { encoding: 'utf8' });
    if (r.status !== 0) fail('DocNexus 登记失败：' + commandError(r));
  }
  state = inspectDocNexus(root);
  if (!state.ok) fail(state.how);
  if (!localSpec && state.mode !== 'global') fail('全局 CLI 未生成 .docnexus.json 项目绑定，请核对 DocNexus 版本和已有目录。');
  return state;
}

export function templateRecords(root) { return findManifests(root)[0]?.m.templates ?? {}; }
// 已安装的 skill（有安装清单时以清单为准），模板导入与状态只针对它们
export function installedSkills(root) { const m = findManifests(root)[0]?.m; return m ? Object.keys(m.skills ?? {}) : undefined; }
export function saveTemplateRecords(root, recs) {
  if (!Object.keys(recs).length) return;
  const found = findManifests(root)[0];
  if (!found) return; // 没有安装清单（只单独跑了 seed-templates）：无处记录，之后 doctor 显示为 untracked
  found.m.templates = { ...(found.m.templates ?? {}), ...recs };
  writeFile(path.join(found.base, MANIFEST), JSON.stringify(found.m, null, 2) + '\n');
}
// 打印需要关注的模板状态，返回是否有需要处理的
export function reportTemplateStatus(root, say = warn) {
  const list = templateStatus(root, TPL_DIR, templateRecords(root), installedSkills(root)).filter((s) => !['current', 'edited'].includes(s.status));
  for (const s of list) say(`DocNexus 模板 ${s.file}：${STATUS_TEXT[s.status]}${s.status === 'customized' || s.status === 'untracked' ? `（默认模板：${s.defaultPath}）` : ''}`);
  return list.length > 0;
}


// 团队改过的模板（customized / untracked）与当前默认模板的差异：只读，不写 DocNexus。
// 只有导入时的哈希、没有导入时的原文，做不了三方合并，所以差异里同时包含团队自己的改动和默认模板的新改动。返回打印了几份
export function printTemplateDiffs(root) {
  const list = templateStatus(root, TPL_DIR, templateRecords(root), installedSkills(root)).filter((s) => ['customized', 'untracked'].includes(s.status));
  if (!list.length) { ok('没有需要手动合并的模板（团队改过、且默认模板有新版的）'); return 0; }
  for (const s of list) {
    const t = TEMPLATES.find((x) => x.file === s.file);
    const lib = path.join(HOME, 'docnexus', 'library', t.file);
    const def = path.join(TPL_DIR, t.src);
    step(`${lib}（${s.status === 'customized' ? '团队改过，默认模板有新版' : '无导入记录，内容与默认模板不同'}）`);
    console.log(`  --- 知识库：${lib}\n  +++ 新默认：${t.src}（workflow-run ${PKG.version}）`);
    const r = spawnSync('git', ['diff', '--no-index', '--no-color', '--', path.join(root, lib), def], { encoding: 'utf8' });
    if (r.error) { warn(`未找到 git，无法生成差异；请手动对比上面两个文件`); continue; }
    console.log(r.stdout.split('\n').filter((l) => !/^(diff --git|index |--- |\+\+\+ )/.test(l)).join('\n'));
  }
  console.log('「-」是知识库现有内容，「+」是新默认模板；其中既有团队自己的改动也有默认模板的新改动，只采纳需要的部分。合并方式：按 DocNexus 的更新流程改写知识库里的模板（写入需要授权）。');
  return list.length;
}
