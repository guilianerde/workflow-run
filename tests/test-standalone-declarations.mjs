import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { loadSkills, standaloneVisibility } from '../bin/skills.mjs';
import { loadRunner } from '../workflow/core/index.mjs';

const exec = promisify(execFile);
const repo = fileURLToPath(new URL('..', import.meta.url));
const writeJson = (file, value) => fs.writeFileSync(file, JSON.stringify(value));
const supported = { supported: true, visibleToAgent: true, intent: '读取测试开关', guide: './guide.md' };

test('安装和装配均报告单元及错误字段，当前进程重新装配时也检查最新声明', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'standalone-contract-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const base = path.join(root, '.agents/skills');
  const dir = path.join(base, 'sample');
  fs.mkdirSync(dir, { recursive: true });
  writeJson(path.join(dir, 'skill.json'), { name: 'sample', capability: { module: 'capability.mjs' } });
  fs.writeFileSync(path.join(dir, 'guide.md'), '查询指引');
  fs.writeFileSync(path.join(base, 'outside.md'), '其他单元');
  const declare = value => fs.writeFileSync(path.join(dir, 'capability.mjs'),
    'export default { id: "sample", inputs: {}, outputs: {}, run() {} };\n' +
    (value === undefined ? '' : 'export const standalone = ' + JSON.stringify(value) + ';'));
  const install = () => standaloneVisibility(root, loadSkills(base), base);
  const cases = [
    [undefined, /sample\.standalone /], [null, /sample\.standalone /], [false, /sample\.standalone /],
    [{}, /sample\.standalone\.supported/], [{ ...supported, supported: 'false' }, /sample\.standalone\.supported/],
    [{ ...supported, visibleToAgent: undefined }, /sample\.standalone\.visibleToAgent/],
    [{ ...supported, visibleToAgent: 'true' }, /sample\.standalone\.visibleToAgent/],
    [{ ...supported, intent: '  ' }, /sample\.standalone\.intent/],
    [{ ...supported, guide: undefined }, /sample\.standalone\.guide/],
    [{ ...supported, guide: 'missing.md' }, /sample\.standalone\.guide/],
    [{ ...supported, guide: '.' }, /sample\.standalone\.guide/],
    [{ ...supported, guide: '../outside.md' }, /sample\.standalone\.guide/],
    [{ supported: false, visibleToAgent: false }, /sample\.standalone\.visibleToAgent/],
    [{ supported: false, intent: '查询' }, /sample\.standalone\.intent/],
    [{ supported: false, guide: './guide.md' }, /sample\.standalone\.guide/],
  ];
  if (process.platform !== 'win32') {
    fs.symlinkSync('../outside.md', path.join(dir, 'linked.md'));
    cases.push([{ ...supported, guide: 'linked.md' }, /sample\.standalone\.guide/]);
  }
  declare(supported);
  assert.equal((await install()).get('sample'), true);
  for (const [value, error] of cases) {
    declare(value);
    await assert.rejects(install, error);
    await assert.rejects(() => loadRunner(root), error);
  }
  declare({ supported: false });
  assert.equal((await install()).get('sample'), false);
  assert.ok((await loadRunner(root)).definitions().length);
});

test('实装和升级区分仅挂载、默认关闭和旧清单，非法升级在写文件前失败', async t => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'standalone-install-'));
  t.after(() => fs.rmSync(temp, { recursive: true, force: true }));
  const pkg = path.join(temp, 'package');
  const root = path.join(temp, 'project');
  fs.mkdirSync(pkg);
  fs.mkdirSync(root);
  for (const item of ['package.json', 'bin', 'workflow', 'nacos-config']) {
    fs.cpSync(path.join(repo, item), path.join(pkg, item), { recursive: true, filter: file => path.basename(file) !== 'node_modules' });
  }
  const unit = path.join(pkg, 'nacos-config');
  fs.renameSync(path.join(unit, 'capability.mjs'), path.join(unit, 'read.mjs'));
  const module = path.join(unit, 'capability.mjs');
  const implementation = "export { default } from './read.mjs';\n";
  const declare = value => fs.writeFileSync(module, implementation + 'export const standalone = ' + JSON.stringify(value) + ';');
  const cli = (...args) => exec(process.execPath, [path.join(pkg, 'bin/workflow-run.mjs'), '--project-root', root, ...args],
    { cwd: root, env: { ...process.env, WORKFLOW_RUN_ADMIN: '1', npm_config_offline: 'true' } });
  const install = () => cli('--envs', 'codex', '--skills', 'nacos-config', '--yes', '--skip-db');
  const base = path.join(root, '.agents/skills');
  const entry = path.join(base, 'nacos-config/SKILL.md');
  const manifest = path.join(base, '.workflow-run.json');
  const policy = path.join(root, 'workflow-run/capabilities.json');
  fs.mkdirSync(path.dirname(policy), { recursive: true });
  const expose = visible => writeJson(policy, { 'nacos-config': { standalone: { visibleToAgent: visible } } });

  declare({ supported: false });
  expose(true);
  await assert.rejects(install, /nacos-config\.standalone\.visibleToAgent/);
  assert.equal(fs.existsSync(base), false);
  expose(false);
  await install();
  assert.equal(fs.existsSync(entry), false);
  const example = path.join(repo, 'examples/query-tools/assembly.mjs');
  const runner = await loadRunner(root, example);
  assert.ok(runner.definitions().find(flow => flow.id === 'bug').nodes.find(node => node.key === 'B2').shared.includes('node.nacos'));
  expose(true);
  await assert.rejects(() => loadRunner(root, example), /nacos-config\.standalone\.visibleToAgent/);

  const hidden = { ...supported, visibleToAgent: false, guide: './references/standalone.md' };
  declare(hidden);
  writeJson(policy, {});
  await cli('upgrade');
  assert.equal(fs.existsSync(entry), false);
  expose(true);
  await cli('upgrade');
  assert.ok(fs.existsSync(entry));
  const previous = fs.readFileSync(manifest, 'utf8');
  fs.writeFileSync(module, implementation);
  await assert.rejects(() => cli('upgrade'), /nacos-config\.standalone /);
  assert.equal(fs.readFileSync(manifest, 'utf8'), previous);
  assert.ok(fs.existsSync(entry));

  const metaFile = path.join(unit, 'skill.json');
  const meta = JSON.parse(fs.readFileSync(metaFile, 'utf8'));
  meta.capability.standalone = { visibleToAgent: false, intent: '旧版独立查询' };
  writeJson(metaFile, meta);
  writeJson(policy, {});
  await cli('upgrade');
  assert.equal(fs.existsSync(entry), false);
  assert.ok((await loadRunner(root, example)).definitions().length);
  expose(true);
  await cli('upgrade');
  assert.ok(fs.existsSync(entry));
  declare(null);
  await assert.rejects(() => cli('upgrade'), /nacos-config\.standalone /);
});
