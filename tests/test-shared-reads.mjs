import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { builtins, createRunner } from '../workflow/core/index.mjs';
import { flowFixture, BRANCH } from './helpers/run-flow.mjs';
import { bind } from '../workflow/lib/requirements.mjs';
import { archiveVersion } from '../workflow/shared/archive.mjs';

function fixture(t) {
  const f = flowFixture(t);
  function write(name, text) {
    const file = path.join(f.root, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
  }
  write('.docnexus/node_modules/.bin/' + (process.platform === 'win32' ? 'docnexus.cmd' : 'docnexus'), '');
  write('.docnexus/project.json', JSON.stringify({ format_version: 7, output_dir: 'workflow-run' }));
  for (const skill of ['project-review', 'create-tech-md-doc', 'create-release-md-doc']) write('.agents/skills/' + skill + '/skill.json', '{}');
  const runner = createRunner({ root: f.root, core: builtins });
  const start = (workflowId, inputs) => runner.start({ workflowId, inputs });
  const reply = (s, reply) => runner.reply({ id: s.id, requestId: s.pending.id, reply });
  return { ...f, write, runner, start, reply };
}

async function wikiFixture(t) {
  const f = fixture(t);
  const requests = [];
  const server = http.createServer((req, res) => {
    requests.push(req.url);
    res.end(JSON.stringify({ id: '123', title: '需求', version: { number: 7 },
      body: { storage: { value: '<p>需求原文</p>' } } }));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const site = 'http://127.0.0.1:' + server.address().port + '/wiki';
  const config = api_token => f.write('.agents/skills/md-to-wiki/wiki-config.json',
    JSON.stringify({ enabled: true, wiki: { base_url: site, api_token } }));
  config('test-secret');
  f.write('notes.md', '说明');
  return { ...f, site, config, requests,
    feature: wikiUrl => f.start('feature', { source: { wikiUrl } }),
    wiki: (pageId, channel = 'rest') => f.start('wiki', { mdPath: 'notes.md', channel, ...(pageId && { pageId }) }) };
}

test('F1 和 W0 对错误站点、冲突页面 ID 与跨站发布记录在请求前阻断', async t => {
  const f = await wikiFixture(t);
  for (const url of ['https://another.example/pages/123', f.site + '2/pages/123',
    f.site + '/pages/999?pageId=123', f.site + '/view?pageId=123&pageId=999']) {
    for (const start of [f.feature, f.wiki, value => f.wiki(value, 'mcp')]) {
      const s = await start(url);
      assert.equal(s.status, 'blocked', s.reason);
      assert.match(s.reason, /站点|页面|pageId/);
    }
  }
  f.write('notes.md', '<!-- md-to-wiki: pageId=123 url=https://another.example/pages/123 -->\n说明');
  assert.equal((await f.wiki()).status, 'blocked');
  assert.deepEqual(f.requests, []);
});

test('需求查询拒绝歧义和损坏的绑定，归档前重查，不能静默选取另一个需求', async t => {
  const f = fixture(t);
  const lookup = builtins.shared.find(m => m.id === 'requirementLookup').use;
  const read = branch => lookup.run({ root: f.root }, { branch }).outputs.binding;
  assert.deepEqual(read('missing'), { status: 'unbound' });
  assert.deepEqual(read(BRANCH), { status: 'matched', branch: BRANCH, name: f.req.name, dir: f.req.dir, base: 'main' });
  const second = bind(f.root, { branch: BRANCH, name: '订单修改' });
  assert.deepEqual(read(BRANCH), { status: 'ambiguous' });
  const archive = dir => archiveVersion({ root: f.root }, { branch: BRANCH, dir, text: 'test',
    check: () => assert.fail('不能进入写入准备') });
  assert.equal((await archive(second.dir)).status, 'failed');
  for (const [id, input] of [['project-review', { task: '审查' }], ['tech', { branch: BRANCH, base: 'main' }], ['release', { branch: BRANCH, base: 'main' }]]) {
    const s = await f.start(id, input);
    assert.equal(s.status, 'blocked', s.reason);
    assert.match(s.reason, /多个需求/);
  }
  f.write(second.dir + '/meta.json', '{');
  assert.deepEqual(read(BRANCH), { status: 'invalid' });
  assert.deepEqual(read('missing'), { status: 'invalid' });
  assert.equal((await archive(f.req.dir)).status, 'failed');
});

test('新增授权只落到自动步骤，R1 等待回复时禁止改查其他分支并实时复核', async t => {
  const f = fixture(t);
  const grants = name => f.runner.definitions().flatMap(flow => flow.nodes.flatMap(n =>
    n.plan.filter(s => s.uses.includes(name)).map(s => n.key + '.' + s.id)));
  assert.deepEqual(grants('core.requirementLookup'), ['R1.lookup', 'T0.prepare', 'L0.prepare']);
  assert.deepEqual(grants('core.wikiPageRead'), ['F1.wiki']);
  assert.deepEqual(grants('core.wikiPageInfo'), ['W0.inspect']);
  const review = await f.start('project-review', { task: '审查' });
  assert.equal(review.status, 'waiting_host', review.reason);
  assert.deepEqual(review.pending.capabilities.map(item => item.name), ['core.codeSnapshot']);
  assert.equal(review.visits[0].steps.lookup.children[0].name, 'core.requirementLookup');
  await assert.rejects(f.runner.call({ id: review.id, requestId: review.pending.id,
    name: 'core.requirementLookup', inputs: { branch: 'main' } }), /不可见/);
  bind(f.root, { branch: BRANCH, name: '新增绑定' });
  const stopped = await f.reply(review, { base: 'main', depth: '标准', exclude: [] });
  assert.equal(stopped.status, 'blocked');
  assert.match(stopped.reason, /需求绑定/);
});

test('F1 读取正文，W0 只请求元信息，宿主回退与 MCP 待办没有页面查询权限', async t => {
  const f = await wikiFixture(t);
  const url = f.site + '/pages/123';
  const wrong = await f.feature(f.site + '/pages/321');
  assert.equal(wrong.status, 'blocked');
  assert.match(wrong.reason, /回执/);
  assert.equal(f.requests.pop().includes('/321?'), true);
  const intake = await f.feature(url);
  assert.equal(intake.status, 'waiting_host', intake.reason);
  assert.deepEqual(intake.pending.data.prd, { source: url, text: '需求原文', version: '7' });
  assert.equal(intake.visits[0].steps.wiki.children[0].name, 'core.wikiPageRead');
  const tool = builtins.shared.find(m => m.id === 'wikiPageInfo').use;
  const result = await tool.run({ root: f.root }, { pageId: '123' });
  assert.deepEqual(Object.keys(result.outputs.page).sort(), ['id', 'title', 'url', 'version']);
  assert.match(f.requests[0], /body.storage/);
  assert.doesNotMatch(f.requests[1], /body.storage/);
  assert.equal(JSON.stringify([result, intake]).includes('test-secret'), false);
  f.config('');
  const host = await f.feature(url);
  const mcp = await f.wiki(url, 'mcp');
  for (const s of [host, mcp]) {
    assert.equal(s.status, 'waiting_host', s.reason);
    assert.deepEqual(s.pending.capabilities, []);
    for (const name of ['core.wikiPageRead', 'core.wikiPageInfo']) {
      await assert.rejects(f.runner.call({ id: s.id, requestId: s.pending.id, name, inputs: { pageId: '999' } }), /不可见/);
    }
  }
  assert.equal((await f.feature('https://elsewhere.example/pages/123')).status, 'blocked');
  assert.equal((await f.reply(host, { text: '其他页面', source: url + '4', version: '9' })).status, 'blocked');
  await assert.rejects(f.reply(mcp, { id: '123', title: '需求', url, version: 7, text: '多余正文' }), /wiki-page-info-reply/);
  assert.equal((await f.reply(mcp, { id: '123', title: '错误', url: url + '4', version: 7 })).status, 'blocked');
  assert.equal(f.requests.length, 2);
});
