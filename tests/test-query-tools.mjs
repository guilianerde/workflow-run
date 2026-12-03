import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { withLocalDocNexus } from './helpers/docnexus-pkg.mjs';

const exec = promisify(execFile);
const repo = fileURLToPath(new URL('..', import.meta.url));
function project(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'query-tools-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const cli = (args, env = process.env) => exec(process.execPath, [path.join(repo, 'bin/workflow-run.mjs'), '--project-root', root, ...args],
    { cwd: root, env: { ...env, WORKFLOW_RUN_ADMIN: '1' } });
  const skills = path.join(root, '.agents/skills');
  const install = (names, env) => cli(['--skills', names, '--envs', 'codex', '--yes', '--skip-db'], env);
  const onDisk = rel => path.join(root, rel);
  const script = async (name, args, env = process.env) => JSON.parse((await exec(process.execPath, [path.join(skills, name), ...args], { cwd: root, env })).stdout);
  return { root, skills, cli, install, onDisk, script };
}
const reply = (runner, state, value) => runner.reply({ id: state.id, requestId: state.pending.id, reply: value });
async function reproduce(runner, inputs = {}) {
  let state = await runner.start({ workflowId: 'bug', inputs: { source: { text: '核对订单开关' }, ...inputs } });
  assert.equal(state.status, 'waiting_host', state.reason);
  state = await reply(runner, state, { id: 'flag', method: 'manual', actual: '旧行为', expected: '新行为', steps: ['提交订单'] });
  assert.equal(state.status, 'waiting_user', state.reason);
  return reply(runner, state, { result: 'failed', observed: '旧行为', reference: 'case/flag' });
}

test('Nacos 试验：独立安装和真实 CLI 查询，显式挂载后按 B2 条件调用、留证、失败重试', async t => {
  const p = project(t);
  const publicTools = async (...args) => JSON.parse((await p.cli(['tools', ...args])).stdout);
  assert.deepEqual(await publicTools(), []);
  const resolver = path.join(repo, 'workflow/scripts/resolve.mjs');
  assert.deepEqual(JSON.parse((await exec(process.execPath, [resolver, '--root', p.root, 'tools'])).stdout), []);
  const noDoc = { ...process.env, DOCNEXUS_PKG: p.onDisk('must-not-install'), npm_config_offline: 'true' };
  await p.install('nacos-config', noDoc);
  await p.cli(['upgrade'], noDoc);
  assert.equal(fs.existsSync(p.onDisk('.docnexus')), false);
  assert.equal(fs.existsSync(path.join(p.skills, 'workflow')), false);
  assert.match((await p.cli(['doctor', '--offline'])).stdout, /0 个错误/);
  const requests = [];
  let available = true;
  const server = http.createServer((req, res) => {
    requests.push(new URL(req.url, 'http://localhost'));
    res.writeHead(available ? 200 : 503);
    res.end(JSON.stringify({ pay: { enabled: false, token: 'secret-fixture' } }));
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  t.after(() => new Promise(resolve => server.close(resolve)));
  const config = { connections: { test: { server_addr: 'http://127.0.0.1:' + server.address().port, namespace: 'orders' } } };
  fs.writeFileSync(path.join(p.skills, 'nacos-config/config.json'), JSON.stringify(config));
  const [listed] = await publicTools();
  assert.equal(listed.id, 'nacos-config');
  assert.equal(Object.hasOwn(listed, 'instructions'), false);
  const details = await publicTools(listed.id);
  assert.equal(details.instructions, fs.readFileSync(p.onDisk(listed.guide), 'utf8'));
  const command = /node <skills>\/(\S+) get --conn/.exec(details.instructions);
  assert.ok(command, '独立指引给出命名连接的查询入口');
  const direct = await p.script(command[1], ['get', '--conn', 'test', '--data-id', 'flags.json', '--key', 'pay']);
  assert.deepEqual(direct.values, { 'pay.enabled': false, 'pay.token': '******' });
  await p.install('workflow', withLocalDocNexus());
  const directory = () => p.script('workflow/scripts/resolve.mjs', ['tools']);
  const [tool] = await directory();
  assert.equal(tool.id, 'nacos-config');
  assert.match(fs.readFileSync(p.onDisk(tool.guide), 'utf8'), /config\.mjs get/);
  assert.match(fs.readFileSync(p.onDisk(tool.entry), 'utf8'), /references\/standalone\.md/);
  assert.deepEqual(await p.script('workflow/scripts/resolve.mjs', ['tools', tool.id]), details);
  await exec('git', ['init', '-q', '-b', 'main'], { cwd: p.root });
  await exec('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '--allow-empty', '-qm', 'baseline'], { cwd: p.root });
  const { loadRunner } = await import(pathToFileURL(path.join(p.skills, 'workflow/core/index.mjs')));
  const plain = await loadRunner(p.root);
  assert.ok(!plain.definitions()[0].nodes[0].shared.includes('core.nacos'));
  const extension = p.onDisk('workflow-run/assembly.mjs');
  fs.mkdirSync(path.dirname(extension), { recursive: true });
  fs.copyFileSync(path.join(repo, 'examples/query-tools/assembly.mjs'), extension);
  const runner = await loadRunner(p.root);
  for (const flow of runner.definitions()) for (const node of flow.nodes) {
    assert.equal(node.shared.includes('node.nacos'), flow.id === 'bug' && node.key === 'B2');
  }
  const skipped = await reproduce(runner);
  assert.equal(skipped.visits.at(-1).steps.nacosFlag.status, 'skipped');
  assert.equal(requests.length, 1);
  const q = { conn: 'test', dataId: 'flags.json', key: 'pay.enabled' };
  const both = await reproduce(runner, { nacosFlag: q });
  assert.equal(both.pending.data.nacosFlag.values[q.key], false);
  const policyFile = p.onDisk('workflow-run/capabilities.json');
  fs.writeFileSync(policyFile, JSON.stringify({ 'nacos-config': { standalone: { visibleToAgent: false } } }));
  await p.install('nacos-config', noDoc);
  assert.deepEqual(await directory(), []);
  await assert.rejects(() => publicTools('nacos-config'), /没有公开的独立工具 nacos-config/);
  assert.equal(fs.existsSync(path.join(p.skills, 'nacos-config/SKILL.md')), false);
  assert.doesNotMatch(fs.readFileSync(path.join(p.skills, 'workflow/SKILL.md'), 'utf8'), /nacos-config/);
  const status = await p.script('workflow/scripts/resolve.mjs', ['status']);
  assert.equal(status.skills.includes('nacos-config'), false);
  assert.equal(Object.hasOwn(status, 'nacos'), false);
  const hidden = await loadRunner(p.root);
  available = false;
  let state = await reproduce(hidden, { nacosFlag: q });
  assert.equal(state.status, 'blocked', state.reason);
  assert.equal(state.visits.at(-1).key, 'B2');
  assert.equal(state.visits.at(-1).steps.diagnose, undefined);
  available = true;
  state = await hidden.retry({ id: state.id });
  assert.equal(state.status, 'waiting_host', state.reason);
  const evidence = state.pending.data.nacosFlag;
  assert.deepEqual(evidence.values, { 'pay.enabled': false });
  assert.equal(evidence.source.namespace, 'orders');
  assert.equal(evidence.source.sha256, direct.source.sha256);
  assert.equal(state.visits.at(-1).steps.nacosFlag.children[0].name, 'node.nacos');
  state = await reply(hidden, state, { cause: '远程开关关闭', scope: '下单', evidence: 'flags.json' });
  assert.equal(state.visits.at(-1).key, 'B3');
  assert.deepEqual(state.visits.at(-2).outputs.nacosFlag, evidence);
  assert.equal(requests.length, 4);
  assert.ok(requests.every(url => url.searchParams.get('tenant') === 'orders' && url.searchParams.get('dataId') === 'flags.json'));
  assert.ok(!JSON.stringify(state).includes('secret-fixture'));
  fs.writeFileSync(policyFile, '{}');
  await p.cli(['upgrade'], withLocalDocNexus());
  assert.deepEqual((await directory()).map(t => t.id), ['nacos-config']);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(p.skills, 'nacos-config/config.json'))), config);
  // 切成仅供挂载的单元。即使磁盘还留着之前发布的 Skill，目录也应尊重代码声明。
  const module = path.join(p.skills, 'nacos-config/capability.mjs');
  fs.renameSync(module, path.join(p.skills, 'nacos-config/read.mjs'));
  fs.writeFileSync(module, "export { default } from './read.mjs';\nexport const standalone = { supported: false };");
  assert.deepEqual(await directory(), []);
  const mounted = await reproduce(await loadRunner(p.root), { nacosFlag: q });
  assert.equal(mounted.visits.at(-1).steps.nacosFlag.children[0].name, 'node.nacos');
  assert.equal(mounted.pending.data.nacosFlag.source.sha256, direct.source.sha256);
});

test('完整流程在开工检查缺少的必需项，修复后重试；可选查询工具可以缺席', async t => {
  const p = project(t);
  const { loadRunner } = await import('../workflow/core/index.mjs');
  const runner = await loadRunner(p.root);
  let s = await runner.start({ workflowId: 'feature', inputs: { source: { text: '纯文本需求' } } });
  assert.equal(s.status, 'blocked');
  assert.match(s.reason, /docnexus/);
  assert.equal(s.visits.length, 0);
  await p.install('workflow', withLocalDocNexus());
  s = await runner.retry({ id: s.id });
  assert.equal(s.status, 'waiting_host', s.reason);
  assert.equal(s.start.steps.preflight.outputs.capabilities.docnexus, true);
  assert.equal(s.start.steps.preflight.outputs.capabilities.database, false);
  assert.equal(s.start.steps.preflight.outputs.capabilities.nacos, false);
});

test('代码图谱独立 CLI 与 F2 使用同一份源码查询，循环重新读文件，B2 不可见流程名称', async t => {
  const p = project(t);
  await p.install('code-graph');
  assert.equal(fs.existsSync(p.onDisk('.docnexus')), false);
  assert.equal(fs.existsSync(path.join(p.skills, 'workflow')), false);
  await assert.rejects(p.script('code-graph/scripts/cg.mjs', ['tables']), error =>
    error.code === 1 && JSON.parse(error.stdout).error === 'query_failed');
  await exec('git', ['init', '-q', '-b', 'main'], { cwd: p.root });
  const mapper = p.onDisk('订单查询.xml');
  const put = id => fs.writeFileSync(mapper, `<mapper namespace="Orders"><select id="${id}">SELECT id FROM orders</select></mapper>`);
  put('first');
  const direct = await p.script('code-graph/scripts/cg.mjs', ['tables', '--table', 'orders']);
  assert.equal(direct.statements[0].statement, 'Orders.first');
  assert.match((await p.cli(['doctor', '--offline'])).stdout, /0 个错误/);
  assert.equal(fs.existsSync(p.onDisk('workflow-run/runs')), false);
  await p.install('workflow,database-query', withLocalDocNexus());
  const { loadRunner } = await import(pathToFileURL(path.join(p.skills, 'workflow/core/index.mjs')));
  const runner = await loadRunner(p.root, path.join(repo, 'examples/query-tools/investigation.mjs'));
  const [feature, bug] = runner.definitions();
  assert.ok(feature.nodes.every(n => n.shared.includes('workflow.codeGraph') && n.shared.includes('core.database')));
  assert.ok(bug.nodes.every(n => !n.shared.includes('workflow.codeGraph') && n.shared.includes('core.database')));
  let s = await runner.start({ workflowId: 'feature', inputs: { source: { text: '订单调研' }, codeQuery: { command: 'tables', table: 'orders' } } });
  s = await reply(runner, s, { points: ['订单'], criteria: ['可查询'], questions: [] });
  s = await reply(runner, s, { blockers: [], notes: [] });
  assert.deepEqual(s.pending.data.codeQuery, direct);
  assert.equal(s.visits.at(-1).steps.codeQuery.children[0].name, 'workflow.codeGraph');
  put('second');
  s = await reply(runner, s, { remaining: 1, checked: ['查询'], sources: ['订单查询.xml'] });
  assert.equal(s.pending.data.codeQuery.statements[0].statement, 'Orders.second');
});

test('数据库仅装、只读查询与 B2 证据，写入请求被拒绝', { skip: process.platform === 'win32' }, async t => {
  const p = project(t);
  await p.install('database-query');
  assert.equal(fs.existsSync(p.onDisk('.docnexus')), false);
  assert.equal(fs.existsSync(path.join(p.skills, 'workflow')), false);
  const config = { default_connection: 'dev', connections: { dev: { driver: 'mysql', host: 'localhost', user: 'test', database: 'orders', password_env: 'QUERY_UNIT_TEST_PWD' } } };
  fs.writeFileSync(path.join(p.skills, 'database-query/config.json'), JSON.stringify(config));
  const bin = p.onDisk('clients');
  fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, 'mysql'), `#!/usr/bin/env node
const { DatabaseSync } = require('node:sqlite');
if (!process.argv.includes('--init-command=SET SESSION TRANSACTION READ ONLY')) process.exit(4);
const db = new DatabaseSync(':memory:');
db.exec("CREATE TABLE orders(id,token); INSERT INTO orders VALUES (1,'private-value')");
db.exec('PRAGMA query_only=ON');
const q = db.prepare(process.argv.at(-1)), rows = q.all();
console.log(Object.keys(rows[0]).join('\\t'));
for(const row of rows) console.log(Object.values(row).join('\\t'));
`, { mode: 0o755 });
  const env = { ...process.env, QUERY_UNIT_TEST_PWD: 'fixture', PATH: bin + path.delimiter + process.env.PATH };
  const sql = 'SELECT id, token FROM orders';
  const direct = await p.script('database-query/scripts/query.mjs', ['--format', 'json', sql], env);
  assert.deepEqual(direct.rows, [['1', '******']]);
  assert.match((await p.cli(['doctor', '--offline'])).stdout, /dev：mysql/);
  await p.install('workflow,code-graph', withLocalDocNexus());
  await exec('git', ['init', '-q', '-b', 'main'], { cwd: p.root });
  await exec('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '--allow-empty', '-qm', 'baseline'], { cwd: p.root });
  const assembly = path.join(repo, 'examples/query-tools/investigation.mjs');
  // 经可安装的 CLI 跨进程传入环境，直接访问数据库配置的只有查询单元。
  const file = p.onDisk('workflow-run/tmp/query-input.json');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const flow = async (args, input) => {
    fs.writeFileSync(file, JSON.stringify(input));
    return JSON.parse((await p.cli(['flow', ...args, '--assembly', assembly, '--input', file], env)).stdout);
  };
  const advance = (s, v) => flow(['reply', '--id', s.id, '--request', s.pending.id], v);
  async function query(statement) {
    let s = await flow(['start', '--workflow', 'bug'], { source: { text: '核对订单' }, databaseQuery: { conn: 'dev', sql: statement } });
    s = await advance(s, { id: 'db', method: 'manual', expected: '成功', actual: '失败', steps: ['查询订单'] });
    return advance(s, { result: 'failed', observed: '失败', reference: 'case/db' });
  }
  const s = await query(sql);
  assert.deepEqual(s.pending.data.databaseQuery.rows, direct.rows);
  assert.equal(s.pending.data.databaseQuery.readonly, true);
  assert.equal(s.visits.at(-1).steps.databaseQuery.children[0].name, 'core.database');
  assert.ok(!JSON.stringify(s).includes('private-value'));
  config.connections.dev.readonly = false;
  fs.writeFileSync(path.join(p.skills, 'database-query/config.json'), JSON.stringify(config));
  const denied = await query('DELETE FROM orders');
  assert.equal(denied.status, 'blocked');
  assert.match(denied.reason, /只读/);
});

test('可见性覆盖作用于所有已管理拷贝，子集安装可收起和恢复入口；非法声明在改动前失败', async t => {
  const p = project(t);
  const names = ['nacos-config', 'database-query', 'code-graph'];
  await p.cli(['--copy', '--envs', 'claude,qwen', '--skills', names.join(','), '--yes', '--skip-db']);
  const listed = () => p.cli(['tools']).then(result => JSON.parse(result.stdout).map(tool => tool.id));
  assert.deepEqual(await listed(), [...names].sort());
  const policy = p.onDisk('workflow-run/capabilities.json');
  fs.mkdirSync(path.dirname(policy), { recursive: true });
  const bases = ['.claude/skills', '.qwen/skills'];
  const file = (base, name, local) => path.join(p.root, base, name, local);
  fs.writeFileSync(file(bases[1], 'nacos-config', 'config.json'), '{"connections":{}}');
  fs.appendFileSync(file(bases[1], 'nacos-config', 'SKILL.md'), '\n自定义说明\n');
  fs.writeFileSync(policy, JSON.stringify({ 'nacos-config': { standalone: { visibleToAgent: 'false' } } }));
  await assert.rejects(p.cli(['--copy', '--envs', 'claude', '--skills', 'code-graph', '--yes']), /visibleToAgent/);
  assert.ok(fs.existsSync(file(bases[0], 'nacos-config', 'SKILL.md')));
  fs.writeFileSync(policy, JSON.stringify(Object.fromEntries(names.map(id => [id, { standalone: { visibleToAgent: false } }]))));
  await p.cli(['--copy', '--envs', 'claude', '--skills', 'code-graph', '--yes']);
  assert.deepEqual(await listed(), []);
  for (const base of bases) for (const id of names) {
    assert.ok(!fs.existsSync(file(base, id, 'SKILL.md')));
    assert.ok(fs.existsSync(file(base, id, 'capability.mjs')));
  }
  assert.equal(fs.readFileSync(file(bases[1], 'nacos-config', 'config.json'), 'utf8'), '{"connections":{}}');
  const backups = p.onDisk('workflow-run/tmp/upgrade-backup');
  assert.ok(fs.readdirSync(backups).some(stamp => fs.readFileSync(path.join(backups, stamp, bases[1], 'nacos-config/SKILL.md'), 'utf8').includes('自定义说明')));
  fs.writeFileSync(policy, '{}');
  await p.cli(['upgrade']);
  assert.deepEqual(await listed(), [...names].sort());
  for (const base of bases) for (const id of names) assert.ok(fs.existsSync(file(base, id, 'SKILL.md')));
});
