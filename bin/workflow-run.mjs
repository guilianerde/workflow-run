#!/usr/bin/env node
// workflow-run — 项目级 Agent Skills 一键初始化（Node 版，跨平台单一实现）
//
// 用法：
//   npx @rowansenne/workflow-run [命令] [选项]          # 在项目根执行（唯一的安装方式）
//
// 单一来源：skills 只完整安装到 .agents/skills（codex / doubao 直接使用）；
//           .claude/skills、.qwen/skills、.codebuddy/skills（WorkBuddy）下按 skill 建相对软链接指向它；--copy 退回各环境独立拷贝。
// 重跑安全：SKILL.md / references / 模板会更新；用户已填写的 wiki-config.json、schema.md、
//           workflow/profile.json 保留不覆盖；database-query/config.json 仅在本次提供了数据库配置时写入。
// 安装清单：每个安装目录写 .workflow-run.json，记录模板文件的 sha256。重跑时据此判断模板文件是否被手改过
//           （改过的不静默覆盖）、清理模板里已删除的文件；--uninstall 按清单卸载。
//
// 本文件只做参数解析与命令调度，实现在 bin/lib/：core（常量与工具）、prompt（交互输入）、db（数据库配置）、
// install（安装 / 软链接 / 改名清理 / .gitignore）、uninstall、docnexus（接入与模板记录）、doctor（upgrade / doctor）。

import fs from 'node:fs';
import path from 'node:path';
import { seedTemplates, updateTemplates } from './seed-templates.mjs';
import { discoverCapabilities, publishedTools } from '../workflow/lib/capability-units.mjs';
import { TPL_DIR, PKG, ENV_NAMES, CANON_DIR, LINK_ENVS, HOME, SKILLS, SKILL_LIST, findManifests, resolveSkillSelection, step, ok, warn, CliError, fail, lstat, isAdminTerminal } from './lib/core.mjs';
import { ask, closePrompt } from './lib/prompt.mjs';
import { findExistingDbConfig, getDb } from './lib/db.mjs';
import { report, installSkills, linkSkills, updateGitignore, setupHome, recordEnv, needsCapabilityUpgrade } from './lib/install.mjs';
import { setupCodeGraph } from './lib/codegraph.mjs';
import { uninstall, linkPointsTo } from './lib/uninstall.mjs';
import { writeArtifactContext } from './lib/artifact-context.mjs';
import { commandRecords, installProjectCommands } from './lib/project-commands.mjs';
import { checkNodeForDocNexus, setupDocNexus, refreshDocNexusLinks, templateRecords, saveTemplateRecords, reportTemplateStatus, installedSkills, printTemplateDiffs } from './lib/docnexus.mjs';
import { upgradeOptions, doctor } from './lib/doctor.mjs';
import { docsRepo } from './lib/docsrepo.mjs';
import { findLegacy, legacyMessage } from './lib/legacy.mjs';

// ---------------------------------------------------------------- 参数
const COMMANDS = ['init', 'upgrade', 'doctor', 'uninstall', 'seed-templates', 'report', 'feedback', 'view', 'docs-repo', 'flow', 'tools', 'validate', 'standards', '/devQ'];
const HELP = `用法: workflow-run [命令] [选项]

命令：
  /devQ <任务>         从 Q1 启动快速开发流程，使用 - 从标准输入读任务原文
  validate             校验 V3 工作流目录、契约和项目装配
  standards infer | init | preview   只读推断项目规范、创建草稿或预览完整内容和摘要
  standards approve --confirm <摘要>  锁定审阅过的项目规范
  standards check | run <规则名>      核对已确认版本或单独执行程序检查
  flow <动作>          运行代码装配的流程。flow --help 查看启动、答复与恢复命令
  tools [单元名] [--input <JSON文件|->]  列出已发布能力、读取指定能力指引或使用命名输入调用
  init（默认）         安装或重装 skills
  upgrade              按安装清单里的环境与模式非交互升级到当前版本（保留数据库配置等用户配置；skills 文件一律更新为新版，手改过的先备份到 workflow-run/tmp/upgrade-backup/）；
                       完整工作流复用已有 DocNexus 绑定，刷新宿主入口，补入缺失模板。全局 CLI 由 npm 管理。
  doctor               自检：版本、手改 / 缺失文件、软链接、项目画像、DocNexus 模板、数据库连通性、.gitignore
  uninstall            按安装清单卸载本项目装的 skills 与链接（用户配置备份到 workflow-run/tmp/uninstall-backup/）
  seed-templates       只把自带的文档模板导入 DocNexus（workflow-run/docnexus/library/templates/，已有的不覆盖）
  report               本地效果报告：只读统计 workflow-run/docs/requirements/ 下的产物（审查发现与修复率、需求澄清、DocNexus 沉淀与复用、各分支链路）
  feedback             运行反馈汇总：dev / project-review 每次运行追加到 workflow-run/feedback/<用户>.jsonl 的过程记录（提问轮数、跳过的步骤、不清楚的规则），精简 skill 的依据；--json 输出 JSON
  view                 项目文档视图：按需求浏览方案、交付、审查（含复审修复情况）、技术 / 上线方案，生成本地静态页面
  docs-repo <仓库地址> 改用团队文档仓库：克隆到 workflow-run/、代码仓库忽略它、配置本项目的项目名、接上仓库里的 DocNexus；
                       不带地址时显示当前状态

init 选项：
  --envs <列表>        环境，逗号分隔：codex,claude,doubao,qwen,workbuddy；all = 全部（不传则交互选择）
  --skip-db            跳过数据库连接配置
  --yes                非交互：使用已有数据库配置；都没有且未 --skip-db 时报错退出
  --with-docnexus      显式接入项目知识库 workflow-run/docnexus/ 并补齐模板（完整工作流默认接入，独立查询和 devQ 按需）
  --with-codegraph     同时接入 CodeGraph 代码图谱：没有 codegraph 命令时 npm 全局安装，为 claude / codex 写项目级 MCP 配置，并建本项目索引（.codegraph/）
  --copy               不用软链接，各环境独立拷贝
  --skills <列表>      只装这些 skill（逗号分隔），自动带上 skill.json 里 requires 声明的依赖；缺省为全部
  --seed-templates     安装已自动补入文档模板，此参数可省略
  --uninstall          同 uninstall 命令
seed-templates 选项：
  --update             同时把「导入后未改动、但默认模板有新版」的知识库模板更新为新版
  --diff               不写入，只打印团队改过的模板与新默认模板的差异（customized / untracked），供手动合并
doctor 选项：
  --offline            不测试数据库连通性
report 选项：
  --since <YYYY-MM-DD> 只统计该日期起的产物
  --json               输出 JSON
  --all-branches       同时用 git 只读扫描所有本地分支里提交过的产物（默认只看工作区）
docs-repo 选项：
  --project <名称>     本项目在文档仓库里的名字（默认沿用已配置的，其次 git 远端仓库名）；只改项目名时可不带地址
view 选项：
  --out <文件>         页面写到哪里（默认 workflow-run/tmp/view/index.html）
  --open               生成后用默认浏览器打开
通用：
  --project-root <dir> 项目根目录（默认当前目录）
  -v, --version        显示版本
  -h, --help           显示帮助`;

function parseArgs(argv) {
  const o = { cmd: 'init', envs: '', skipDb: false, yes: false, withDocNexus: false, withCodeGraph: false, copy: false, update: false, diff: false, skills: '', offline: false, root: process.cwd() };
  let cmdGiven = false; // 命令可以出现在选项之间（封装脚本会先传 --project-root）
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const val = () => { if (i + 1 >= argv.length) fail(`${a} 需要一个值`); return argv[++i]; };
    if (o.cmd === 'standards' && !['--project-root', '-h', '--help'].includes(a)) {
      (o.standardsArgs ??= []).push(a);
      continue;
    }
    switch (a) {
      case '--envs': o.envs = val(); break;
      case '--skip-db': o.skipDb = true; break;
      case '--yes': o.yes = true; break;
      case '--with-docnexus': o.withDocNexus = true; break;
      case '--with-codegraph': o.withCodeGraph = true; break;
      case '--copy': o.copy = true; break;
      case '--input':
        if (o.cmd !== 'tools') fail('--input 在此处仅用于 tools');
        o.input = val(); break;
      case '--skills': o.skills = val(); break;
      case '--seed-templates': break; // 安装始终补入模板，保留旧参数写法
      case '--uninstall': o.cmd = 'uninstall'; cmdGiven = true; break;
      case '--offline': o.offline = true; break;
      case '--update': o.update = true; break;
      case '--diff': o.diff = true; break;
      case '--since': o.since = val(); break;
      case '--json': o.json = true; break;
      case '--all-branches': o.allBranches = true; break;
      case '--out': o.out = val(); break;
      case '--open': o.open = true; break;
      case '--project-root': o.root = path.resolve(val()); break;
      case '--project': o.project = val(); break;
      case '-v': case '--version': console.log(PKG.version); process.exit(0); break;
      case '-h': case '--help': console.log(HELP); process.exit(0); break;
      default:
        if (!cmdGiven && COMMANDS.includes(a)) {
          if (a === 'flow' || a === '/devQ') return { ...o, cmd: a, flowArgs: argv.slice(i + 1) };
          o.cmd = a; cmdGiven = true; break;
        }
        if (o.cmd === 'docs-repo' && !o.url && !a.startsWith('-')) { o.url = a; break; }
        if (o.cmd === 'tools' && o.tool === undefined && !a.startsWith('-')) { o.tool = a; break; }
        fail(`未知参数: ${a}\n${HELP}`);
    }
  }
  if (!fs.existsSync(o.root) || !fs.statSync(o.root).isDirectory()) fail(`项目根目录不存在: ${o.root}`);
  return o;
}


// ---------------------------------------------------------------- 1. 环境选择
async function resolveEnvs(o) {
  if (o.envs) {
    if (o.envs.trim().toLowerCase() === 'all') return [...ENV_NAMES];
    // PowerShell 把未加引号的 codex,claude 当数组再以空格拼接，所以逗号和空白都当分隔符
    const sel = o.envs.split(/[,，\s]+/).map((s) => s.trim().toLowerCase()).filter((s) => ENV_NAMES.includes(s));
    return sel.length ? [...new Set(sel)].sort() : [...ENV_NAMES];
  }
  step('选择要安装 skills 的环境');
  console.log('  1) codex     -> .agents/skills （Codex 项目级，与豆包共用）');
  console.log('  2) claude    -> .claude/skills （Claude Code 项目级）');
  console.log('  3) doubao    -> .agents/skills （豆包办公项目级）');
  console.log('  4) qwen      -> .qwen/skills   （Qwen Code 项目级）');
  console.log('  5) workbuddy -> .codebuddy/skills（腾讯 WorkBuddy 项目级）');
  const choice = await ask('输入编号（逗号分隔，如 1,3；直接回车 = 全部）: ');
  if (!choice) return [...ENV_NAMES];
  const sel = choice.split(/[,，\s]+/).filter((p) => /^[1-5]$/.test(p)).map((p) => ENV_NAMES[Number(p) - 1]);
  if (!sel.length) { warn('未识别到有效编号，按全部安装'); return [...ENV_NAMES]; }
  return [...new Set(sel)].sort();
}


// ================================================================= main
async function main() {
  let o = parseArgs(process.argv.slice(2));
  if (o.cmd === 'standards') {
    const { standards } = await import('./lib/standards.mjs');
    const result = await standards(o.root, o.standardsArgs ?? []).catch(e => fail(e.message));
    // 等待管道写完，避免进程退出时截断需要审阅的长指引。
    await new Promise((resolve, reject) => process.stdout.write(JSON.stringify(result, null, 2) + '\n',
      error => error ? reject(error) : resolve()));
    return result.pass === false ? 1 : 0;
  }
  if (o.cmd === 'validate') {
    const { validateProject } = await import('../workflow/core/validation/index.mjs');
    await discoverCapabilities(o.root, TPL_DIR, SKILL_LIST);
    console.log(JSON.stringify(await validateProject(o.root), null, 2));
    return 0;
  }
  if (o.cmd === 'tools') {
    const inputs = o.input === undefined ? undefined :
      JSON.parse(fs.readFileSync(o.input === '-' ? 0 : path.resolve(o.root, o.input), 'utf8'));
    const result = await publishedTools(o.root, { id: o.tool, inputs });
    console.log(JSON.stringify(result, null, 2));
    return 0;
  }
  if (o.cmd === '/devQ') {
    const { main: quick } = await import('../devq/scripts/start.mjs');
    return quick(o.root, o.flowArgs);
  }
  if (o.cmd === 'flow') {
    const { main: flow } = await import('../workflow/scripts/flow.mjs');
    return flow(['--root', o.root, ...o.flowArgs]);
  }
  // 旧包 skills-init 留下的数据目录 / 安装清单：给出改名命令后停下，不自动迁移
  const legacy = findLegacy(o.root);
  if (legacy.block.length) fail(legacyMessage(legacy));
  for (const s of legacy.notes) warn(`旧版残留：${s}`);
  if (Number(process.versions.node.split('.')[0]) < 22) warn(`当前 Node v${process.versions.node} 低于 22：workflow-run 只在 Node 22 / 24 上测试（18、20 已停止维护），建议升级`);
  if (o.cmd === 'uninstall') { step(`按安装清单卸载 ${o.root} 中的 skills`); return uninstall(o.root); }
  if (o.cmd === 'doctor') return doctor(o.root, o.offline);
  if (o.cmd === 'docs-repo') return docsRepo(o.root, { url: o.url, project: o.project });
  if (o.cmd === 'report') {
    const { main: report } = await import(new URL('../workflow/scripts/report.mjs', import.meta.url));
    return report(['--root', o.root, ...(o.since ? ['--since', o.since] : []), ...(o.json ? ['--json'] : []), ...(o.allBranches ? ['--all-branches'] : [])]);
  }
  if (o.cmd === 'feedback') {
    const { main: feedback } = await import(new URL('../workflow/scripts/feedback.mjs', import.meta.url));
    return feedback(['--root', o.root, 'summary', ...(o.json ? ['--json'] : [])]);
  }
  if (o.cmd === 'view') {
    const { main: view } = await import(new URL('../workflow/scripts/view.mjs', import.meta.url));
    return view(['--root', o.root, ...(o.out ? ['--out', o.out] : []), ...(o.open ? ['--open'] : [])]);
  }
  if (o.cmd === 'seed-templates' && o.diff) {
    step('团队改过的模板与新默认模板的差异（只读，不写入 DocNexus）');
    printTemplateDiffs(o.root);
    return 0;
  }
  if (o.cmd === 'seed-templates') {
    step('导入文档模板到 DocNexus');
    try {
      const r = seedTemplates(o.root, TPL_DIR, { ok, warn, version: PKG.version, skills: installedSkills(o.root) });
      saveTemplateRecords(o.root, r.records);
      let failed = r.failed.length;
      if (o.update && !failed) {
        step('更新导入后未改动的模板（--update）');
        const u = updateTemplates(o.root, TPL_DIR, templateRecords(o.root), { ok, warn, version: PKG.version, skills: installedSkills(o.root) });
        saveTemplateRecords(o.root, u.records);
        failed += u.failed.length;
      }
      reportTemplateStatus(o.root);
      return failed ? 1 : 0;
    } catch (e) { warn(e.message); return 1; }
  }
  // Windows：安装 / 升级只在管理员终端进行（建目录软链接需要该权限），否则直接停下，不做任何改动
  if (!isAdminTerminal()) {
    const args = process.argv.slice(2);
    const again = `npx @rowansenne/workflow-run ${args.join(' ')}`.trim();
    fail(`当前终端没有管理员权限，已停止${o.cmd === 'upgrade' ? '升级' : '安装'}（没有做任何改动）。
请以管理员身份打开终端：开始菜单搜索「PowerShell」或「终端」→ 右键「以管理员身份运行」，进入项目目录后重新执行：
  cd "${o.root}"
  ${again}`);
  }
  if (o.cmd === 'upgrade') o = upgradeOptions(o);
  const units = await discoverCapabilities(o.root, TPL_DIR, SKILL_LIST);
  const sel = await resolveEnvs(o);
  step(`目标环境：${sel.join(' ')}`);
  let skills;
  const requested = o.skills ? o.skills.split(/[,，\s]+/).filter(Boolean).map(id => id === 'devQ' ? 'devq' : id) : SKILLS;
  try { skills = resolveSkillSelection(requested); } catch (e) { fail(e.message); }
  if (o.skills) step(`安装的 skill：${skills.join(' ')}（含 requires 依赖）`);
  const { validateProject } = await import('../workflow/core/validation/index.mjs');
  const installed = findManifests(o.root).flatMap(({ m }) => Object.keys(m.skills));
  const selected = new Set([...installed, ...skills]);
  await validateProject(o.root, new Map([...units].filter(([id]) => selected.has(id))));
  const workflowSelected = skills.includes('workflow');
  const previousCommands = commandRecords(findManifests(o.root).map(({ m }) => m));
  const runtimeOnly = workflowSelected && !o.withDocNexus &&
    !resolveSkillSelection(requested.filter(id => id !== 'devq' && !units.has(id))).includes('workflow');
  const needsDocNexus = (workflowSelected && !runtimeOnly) || o.withDocNexus;
  if (needsDocNexus) {
    step('检查 DocNexus 的依赖');
    checkNodeForDocNexus();
  }
  // 不装 database-query 时不必询问数据库连接
  if (!skills.includes('database-query')) o.skipDb = true;

  let db = null;
  if (!o.skipDb) {
    if (o.yes && !findExistingDbConfig(o.root)) {
      fail('非交互模式(--yes)但未找到已有数据库配置（.codex/ 或各环境 database-query/config.json），请去掉 --yes 手动输入，或加 --skip-db。');
    }
    db = await getDb(o);
  }

  // 安装目标：单一来源模式下 .agents/skills 只装一次，其余环境建链接；--copy 时各环境各装一份
  const targets = [];
  const links = [];
  if (o.copy) {
    if (sel.includes('codex') || sel.includes('doubao')) targets.push(['codex/doubao', CANON_DIR]);
    for (const [env, dir] of Object.entries(LINK_ENVS)) if (sel.includes(env)) targets.push([env, dir]);
  } else {
    targets.push(['单一来源', CANON_DIR]);
    for (const [env, dir] of Object.entries(LINK_ENVS)) if (sel.includes(env)) links.push([env, dir]);
  }

  const docnexus = needsDocNexus ? setupDocNexus(o.root) : null;
  const ctx = { root: o.root, yes: o.yes, envs: sel, mode: o.copy ? 'copy' : 'symlink', skills, units, runtimeOnly };
  for (const [name, dir] of targets) {
    const abs = path.resolve(o.root, dir);
    step(`安装到 ${name}  ->  ${abs}`);
    await installSkills(abs, db, ctx);
  }
  for (const [name, dir] of links) {
    step(`链接 ${name}  ->  ${path.join(o.root, dir)}`);
    if (!linkSkills(o.root, name, dir, skills)) await installSkills(path.join(o.root, dir), db, { ...ctx, mode: 'copy-fallback' });
  }
  for (const { base, m } of findManifests(o.root)) {
    if (needsCapabilityUpgrade(m, units)) await installSkills(base, null, { ...ctx, envs: m.envs, mode: m.mode, skills: [] });
  }
  // 旧的纯查询安装只有单元目录链接。子集升级后也给原宿主接上公共入口。
  for (const [env, rel] of Object.entries(LINK_ENVS)) {
    const base = path.join(o.root, rel);
    const canonical = path.join(o.root, CANON_DIR);
    if (lstat(path.join(base, 'workflow')) || !fs.existsSync(path.join(canonical, 'workflow/SKILL.md'))) continue;
    if (![...units.keys()].some(id => linkPointsTo(path.join(base, id), path.join(canonical, id)))) continue;
    if (!linkSkills(o.root, env, rel, ['workflow'])) {
      await installSkills(base, null, { ...ctx, envs: [env], skills: ['workflow'], runtimeOnly: true, mode: 'copy-fallback' });
    }
  }
  closePrompt(); // 模板冲突时可能还要询问，装完再关

  updateGitignore(o.root, o.withCodeGraph);
  if (workflowSelected && !runtimeOnly) {
    setupHome(o.root, docnexus?.git_mode === 'standalone');
    recordEnv(o.root);
  }
  if (workflowSelected) writeArtifactContext(o.root, sel);
  if (needsDocNexus) {
    refreshDocNexusLinks(o.root, sel, docnexus);
    step('导入文档模板到 DocNexus（只新增，已有模板不动）');
    try {
      const r = seedTemplates(o.root, TPL_DIR, { ok, warn, version: PKG.version, skills: installedSkills(o.root), quietSkip: true });
      saveTemplateRecords(o.root, r.records);
      if (r.failed.length) fail('必需文档模板导入失败，安装未完成。修复后运行 npx @rowansenne/workflow-run seed-templates 重试。');
    } catch (e) { fail(e.message); }
  }
  const codegraph = o.withCodeGraph ? setupCodeGraph(o.root, sel) : 'skipped';

  installProjectCommands(o.root, sel, skills, previousCommands);

  step('安装完成，启用方式');
  console.log('  codex     : 重启 codex 后自动发现项目级 skills（.agents/skills）；也可 /use project-review 手动加载');
  console.log('  claude    : Claude Code 自动发现 .claude/skills，无需额外配置');
  console.log('  doubao    : 豆包办公自动发现 .agents/skills（新会话生效）');
  console.log('  qwen      : Qwen Code 自动发现 .qwen/skills；/skills 面板可查看与切换');
  console.log('  workbuddy : WorkBuddy 打开本项目目录后读取 .codebuddy/skills（项目级优先于用户级）；DocNexus 段落写在 AGENTS.md');
  if (db) ok('database-query 连接已生成并写入；凭据已加入 .gitignore，请勿提交。');
  else if (fs.existsSync(path.join(o.root, CANON_DIR, 'database-query', 'config.json'))) ok('database-query/config.json 已存在，保留不动。');
  else if (skills.includes('database-query')) warn('本次未写入数据库连接，可重跑补配，或手动放置 database-query/config.json。');
  if (skills.includes('md-to-wiki')) warn('wiki 连接默认留空。填写 md-to-wiki/wiki-config.json 或接入 wiki MCP 后可使用。');
  if (needsDocNexus) ok('DocNexus 已接入，写入知识库须经用户授权。');
  // 已接入 DocNexus：缺模板时文档类 skill 会停下来要求导入；默认模板有新版时提示更新或合并
  if (needsDocNexus) reportTemplateStatus(o.root);
  if (codegraph === 'failed') warn('注意：CodeGraph 接入失败（见上方输出），其他 skills 不受影响；skills 会退回 grep / 读文件；修复后可重跑（加 --with-codegraph）。');
  const keep = '（skills 目录里的文件以安装包为准；项目定制请放到 workflow/profile.json、DocNexus（文档模板只能在这里定制）或 CLAUDE.md / AGENTS.md）';
  if (report.overwritten.length || report.removed.length) {
    warn(`以下文件被手动修改过，已按新版${report.removed.length ? '覆盖或删除' : '覆盖'}，原文件备份在 ${report.backupDir}/${keep}：`);
    for (const f of report.overwritten) warn(`  ${f}`);
    for (const f of report.removed) warn(`  ${f}（新版已不提供，已删除）`);
  }
  // 目录里没有安装清单（不是本工具装的，或清单丢了）：无从判断是否手改，内容和新版不同就备份后覆盖，汇总成一行
  if (report.unlisted.length) {
    ok(`${report.unlistedDirs.join('、')} 里没有安装清单，${report.unlisted.length} 个和新版不同的文件已备份到 ${report.backupDir}/ 后覆盖（无从判断是否手改过）`);
  }
  if (workflowSelected && !runtimeOnly) console.log('先运行 /workflow profile 填写项目画像；说明见 workflow-run README。');
  if (skills.includes('devq')) ok('快速开发入口：/devQ <任务>。终端可用 workflow-run /devQ <任务>。');
  return codegraph === 'failed' ? 1 : 0;
}

main().then((code) => { process.exitCode = code; }, (e) => {
  closePrompt();
  if (e instanceof CliError) { console.error(`错误: ${e.message}`); process.exit(1); }
  console.error(e); process.exit(1);
});
