// 全局登记与 format 7 兼容安装均遵守固定知识目录和显式迁移约定。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { useLocalDocNexus, withGlobalDocNexus } from './helpers/docnexus-pkg.mjs';

useLocalDocNexus();

const CLI = fileURLToPath(new URL('../bin/workflow-run.mjs', import.meta.url));
function project(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'docnexus-v7-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const at = (rel) => path.join(root, rel);
  const put = (rel, text) => { fs.mkdirSync(path.dirname(at(rel)), { recursive: true }); fs.writeFileSync(at(rel), text); };
  const read = (rel) => fs.readFileSync(at(rel), 'utf8');
  const cli = (args, env = {}) => spawnSync(process.execPath, [CLI, '--project-root', root, ...args], {
    encoding: 'utf8', env: { ...process.env, WORKFLOW_RUN_ADMIN: '1', ...env },
  });
  const install = () => cli(['--envs', 'codex', '--skills', 'workflow', '--yes', '--skip-db']);
  return { root, at, put, read, cli, install };
}

function oldWorkspace(p) {
  p.put('workflow-run/docnexus/project.json', '{"format_version":6}');
  p.put('workflow-run/docnexus/library/old.md', '# 旧知识');
  p.put('workflow-run/docnexus/node_modules/old.txt', '旧依赖');
  p.put('workflow-run/.docnexus/store/old.bin', '嵌套运行环境');
  p.put('workflow-run/tmp/duplicate-docnexus/old/docnexus/library/a.md', '旧备份');
  p.put('workflow-run/.agents/skills/docnexus-recall/SKILL.md', '# 嵌套旧 skill');
}

test('安装前识别旧布局，保留原知识、草稿、备份和宿主说明', t => {
  const p = project(t);
  oldWorkspace(p);
  p.put('AGENTS.md', '# 手写说明');
  const r = p.install();
  assert.equal(r.status, 1);
  assert.match(r.stderr, /旧版 DocNexus/);
  assert.equal(p.read('workflow-run/docnexus/library/old.md'), '# 旧知识');
  assert.equal(p.read('workflow-run/.docnexus/store/old.bin'), '嵌套运行环境');
  assert.equal(p.read('workflow-run/tmp/duplicate-docnexus/old/docnexus/library/a.md'), '旧备份');
  assert.equal(p.read('AGENTS.md'), '# 手写说明');
  assert.equal(fs.existsSync(p.at('.agents')), false);
});

test('新版 output-dir 输出在重装 / 升级后保留，旧内部文件不再写进知识目录', (t) => {
  const p = project(t);
  p.put('.docnexus/project.json', '{"format_version":7,"output_dir":"workflow-run"}');
  p.put('workflow-run/docnexus/library/keep.md', '# 新版知识');
  p.put('workflow-run/docnexus/records/a/record.json', '{"id":"a"}');
  p.put('.docnexus/store/keep.bin', '索引');
  let r = p.install();
  assert.equal(r.status, 0, r.stdout + r.stderr);
  r = p.cli(['upgrade']);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(p.read('workflow-run/docnexus/library/keep.md'), '# 新版知识');
  assert.equal(p.read('workflow-run/docnexus/records/a/record.json'), '{"id":"a"}');
  assert.equal(p.read('.docnexus/store/keep.bin'), '索引');
});

test('doctor 与 upgrade 报告不兼容布局，旧项目状态保留', t => {
  const p = project(t);
  assert.equal(p.install().status, 0);
  oldWorkspace(p);
  for (const args of [['doctor', '--offline'], ['upgrade']]) {
    const r = p.cli(args);
    assert.equal(r.status, 1);
    assert.match(r.stdout + r.stderr, /旧版 DocNexus/);
    assert.equal(p.read('workflow-run/docnexus/library/old.md'), '# 旧知识');
  }
  const old = project(t);
  old.put('.docnexus/project.json', '{"format_version":6}');
  old.put('.docnexus/store/old.bin', '旧索引');
  assert.equal(old.install().status, 1);
  assert.equal(old.read('.docnexus/store/old.bin'), '旧索引');
});

test('知识目录或其父目录链接到外部时，安装保留链接和外部文件', { skip: process.platform === 'win32' }, t => {
  for (const rel of ['workflow-run', 'workflow-run/docnexus', '.docnexus']) {
    const p = project(t), external = project(t);
    external.put('keep.md', '# 外部知识');
    fs.mkdirSync(path.dirname(p.at(rel)), { recursive: true });
    fs.symlinkSync(external.root, p.at(rel), 'dir');
    assert.equal(p.install().status, 1);
    assert.equal(external.read('keep.md'), '# 外部知识');
    assert.ok(fs.lstatSync(p.at(rel)).isSymbolicLink());
    assert.equal(fs.existsSync(p.at('.agents')), false);
  }
});

test('安装接入：npm 使用 .docnexus 前缀，init 在业务根传 --output-dir workflow-run，Qwen 获得正确入口', (t) => {
  const p = project(t);
  const pkg = project(t);
  pkg.put('package.json', JSON.stringify({ name: '@rowansenne/docnexus', version: '0.23.0', bin: { docnexus: 'cli.cjs' } }));
  pkg.put('cli.cjs', `#!/usr/bin/env node
const fs = require('fs'); const path = require('path');
const args = process.argv.slice(2);
if (args[0] !== 'init') process.exit(1);
const output = args[args.indexOf('--output-dir') + 1];
if (output !== 'workflow-run' || args[args.indexOf('--agent') + 1] !== 'none') process.exit(2);
fs.writeFileSync('.docnexus/project.json', JSON.stringify({ format_version: 7, output_dir: output }));
for (const name of ['docnexus', 'docnexus-recall']) {
  const dir = '.docnexus/skills/' + name; fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(dir + '/SKILL.md', '---\\nname: ' + name + '\\n---\\n');
}
fs.mkdirSync(output + '/docnexus/library', { recursive: true });
fs.writeFileSync(output + '/docnexus/CONCEPTS.md', '# 概念');
fs.writeFileSync('init-call.json', JSON.stringify({ cwd: process.cwd(), args }));
console.log('{}');
`);
  const r = p.cli(['--envs', 'qwen', '--skills', 'workflow', '--skip-db', '--yes', '--with-docnexus'], {
    DOCNEXUS_PKG: pkg.root, npm_config_cache: p.at('npm-cache'), npm_config_offline: 'true', npm_config_audit: 'false', npm_config_fund: 'false',
  });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const call = JSON.parse(p.read('init-call.json'));
  assert.equal(fs.realpathSync(call.cwd), fs.realpathSync(p.root));
  assert.deepEqual(call.args, ['init', '--output-dir', 'workflow-run', '--agent', 'none']);
  assert.equal(JSON.parse(p.read('.docnexus/project.json')).output_dir, 'workflow-run');
  assert.ok(fs.existsSync(p.at('.docnexus/node_modules/.bin/docnexus')));
  assert.equal(fs.existsSync(p.at('workflow-run/docnexus/node_modules')), false);
  assert.equal(fs.existsSync(p.at('workflow-run/docnexus/library/old.md')), false);
  assert.match(p.read('QWEN.md'), /\.docnexus\/node_modules\/\.bin\/docnexus/);
  assert.match(p.read('QWEN.md'), /--output-dir workflow-run/);
});

const fullInstall = ['--envs', 'codex,qwen', '--skills', 'dev', '--skip-db', '--yes'];

test('使用项目根的软链接路径也能完成全局 DocNexus 绑定校验', t => {
  const p = project(t);
  const alias = project(t).at('project-link');
  fs.symlinkSync(p.root, alias, process.platform === 'win32' ? 'junction' : 'dir');
  const env = { ...withGlobalDocNexus(t), WORKFLOW_RUN_ADMIN: '1' };
  for (const args of [fullInstall, ['doctor', '--offline']]) {
    const r = spawnSync(process.execPath, [CLI, '--project-root', alias, ...args], { encoding: 'utf8', env });
    assert.equal(r.status, 0, r.stdout + r.stderr);
  }
  assert.ok(fs.existsSync(p.at('.docnexus.json')));
});

test('全局 CLI 新装、升级与卸载共用同一项目库；保留团队模板和预先接入的官方入口', t => {
  const p = project(t);
  const env = withGlobalDocNexus(t);
  const official = p.at('.agents/skills/docnexus');
  const prefix = env.PATH.split(path.delimiter)[0];
  fs.mkdirSync(path.dirname(official), { recursive: true });
  const source = path.join(prefix, 'node_modules/@rowansenne/docnexus/skills/docnexus');
  fs.symlinkSync(source, official, process.platform === 'win32' ? 'junction' : 'dir');
  const run = args => { const r = p.cli(args, env); assert.equal(r.status, 0, r.stdout + r.stderr); };
  run(fullInstall);
  assert.ok(fs.existsSync(p.at('.docnexus.json')));
  assert.equal(fs.existsSync(p.at('.docnexus/node_modules')), false);
  assert.ok(fs.existsSync(p.at('.qwen/skills/docnexus-recall/SKILL.md')));
  assert.match(p.read('QWEN.md'), /全局 CLI/);
  const convert = p.cli(['docs-repo', p.at('unused.git')], env);
  assert.equal(convert.status, 1);
  assert.match(convert.stderr, /业务 Git/);
  assert.equal(fs.existsSync(p.at('workflow-run/.git')), false);
  const template = 'workflow-run/docnexus/library/templates/dev/integration-plan-template.md';
  assert.match(p.read(template), /联调/);
  p.put(template, '# 团队定制');
  run(['upgrade', '--with-docnexus']);
  run(['seed-templates', '--update']);
  assert.equal(p.read(template), '# 团队定制');
  run(['doctor', '--offline']);
  const scripts = p.at('.agents/skills/workflow/scripts');
  const res = spawnSync(process.execPath, [path.join(scripts, 'knowledge.mjs'), 'dev'], { cwd: p.root, encoding: 'utf8', env });
  assert.equal(res.status, 0, res.stderr);
  const query = spawnSync(process.execPath, [path.join(scripts, 'docnexus.mjs'), 'document', 'query', '--all', '--category', 'doc-template'], { cwd: p.root, encoding: 'utf8', env });
  assert.ok(JSON.parse(query.stdout).documents.some(d => d.file_path.endsWith('integration-plan-template.md')));
  run(['uninstall']);
  assert.equal(p.read(template), '# 团队定制');
  assert.ok(fs.existsSync(p.at('.docnexus.json')));
  assert.ok(fs.existsSync(official));
  assert.equal(fs.existsSync(p.at('.qwen/skills/docnexus-recall')), false);
});

test('独立知识仓库固定在项目内，docs-repo 检查目标分支并排除知识库，pending 按仓库提示', t => {
  const p = project(t);
  const env = withGlobalDocNexus(t);
  const knowledge = p.at('workflow-run/docnexus');
  const docs = p.at('workflow-run');
  function git(cwd, ...args) {
    const r = spawnSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', ...args], { cwd, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout;
  }
  git(p.root, 'init', '-q', '-b', 'main');
  git(p.root, 'commit', '--allow-empty', '-qm', 'baseline');
  p.put('workflow-run/docnexus/library/keep.md', '# 项目知识');
  git(knowledge, 'init', '-q');
  p.put('.docnexus.json', '{"format_version":1,"project_id":"orders"}');
  fs.mkdirSync(env.DOCNEXUS_HOME);
  fs.writeFileSync(path.join(env.DOCNEXUS_HOME, 'projects.json'), JSON.stringify({
    orders: { workspace: fs.realpathSync(knowledge), mode: 'standalone' },
  }));
  const install = p.cli(fullInstall, env);
  assert.equal(install.status, 0, install.stderr);
  const script = p.at('.agents/skills/workflow/scripts/requirement.mjs');
  const req = (...args) => {
    const r = spawnSync(process.execPath, [script, ...args], { cwd: p.root, env, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr + r.stdout);
    return JSON.parse(r.stdout);
  };
  assert.deepEqual(req('pending').knowledge_commands, ['docnexus sync']);

  const remote = project(t);
  git(remote.root, 'init', '-q', '-b', 'main');
  remote.put('docnexus/foreign.md', '# 另一项目');
  git(remote.root, 'add', 'docnexus');
  git(remote.root, 'commit', '-qm', 'overlap');
  const profile = '.agents/skills/workflow/profile.json';
  const before = p.read(profile);
  const conflict = p.cli(['docs-repo', remote.root, '--project', 'orders'], env);
  assert.equal(conflict.status, 1);
  assert.match(conflict.stderr, /独立知识仓库/);
  assert.equal(p.read(profile), before);
  assert.equal(fs.existsSync(p.at('workflow-run/.git')), false);

  git(remote.root, 'rm', '-qr', 'docnexus');
  git(remote.root, 'commit', '-qm', 'separate knowledge');
  const linked = p.cli(['docs-repo', remote.root, '--project', 'orders'], env);
  assert.equal(linked.status, 0, linked.stderr);
  assert.equal(git(docs, 'check-ignore', 'docnexus/'), 'docnexus/\n');
  req('bind', '--name', '订单查询');
  const pending = req('pending');
  assert.equal(pending.mode, 'repo');
  assert.deepEqual(pending.knowledge_commands, ['docnexus sync']);
  assert.ok(pending.knowledge_files.includes('library/keep.md'));
  assert.equal(p.read('workflow-run/docnexus/library/keep.md'), '# 项目知识');
});

test('绑定冲突、未登记和外部知识库均在改写项目之前报错', t => {
  const env = withGlobalDocNexus(t);
  const p = project(t), ext = project(t);
  p.put('.docnexus.json', '{"format_version":1,"project_id":"orders"}');
  p.put('.docnexus/project.json', '{"format_version":7,"output_dir":"workflow-run"}');
  const reject = pattern => {
    const r = p.cli(fullInstall, env);
    assert.equal(r.status, 1, r.stdout);
    assert.match(r.stderr, pattern);
    assert.equal(fs.existsSync(p.at('.agents')), false);
  };
  reject(/同时存在/);
  fs.unlinkSync(p.at('.docnexus/project.json'));
  reject(/本机登记/);
  ext.put('library/keep.md', '# 原知识');
  fs.mkdirSync(env.DOCNEXUS_HOME, { recursive: true });
  fs.writeFileSync(path.join(env.DOCNEXUS_HOME, 'projects.json'), JSON.stringify({ orders: { workspace: ext.root, mode: 'standalone' } }));
  reject(/绑定位置不符/);
  const seed = p.cli(['seed-templates'], env);
  assert.equal(seed.status, 1);
  assert.equal(ext.read('library/keep.md'), '# 原知识');
  assert.equal(fs.existsSync(p.at('workflow-run/docnexus')), false);
});

test('首次接入缺少全局 CLI 时给出 npm 安装命令，纯查询工具可以独立安装', t => {
  const p = project(t);
  const env = { DOCNEXUS_PKG: '', PATH: p.root };
  const r = p.cli(fullInstall, env);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /npm install -g @rowansenne\/docnexus@1/);
  assert.equal(fs.existsSync(p.at('.agents')), false);
  assert.equal(p.cli(['--envs', 'codex', '--skills', 'nacos-config', '--yes'], env).status, 0);
  assert.equal(fs.existsSync(p.at('.docnexus.json')), false);
});
