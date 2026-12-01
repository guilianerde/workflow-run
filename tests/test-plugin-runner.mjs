import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createRunner, builtins, compileAssembly, contract } from '../workflow/core/index.mjs';
import { selectTransition } from '../workflow/core/assembly.mjs';
import { snapshot, verification } from '../workflow/flows/modules.mjs';
import { quotaDecision } from '../scripts/codex-quota-retry.mjs';
import { withLocalDocNexus } from './helpers/docnexus-pkg.mjs';

const repo = fileURLToPath(new URL('..', import.meta.url));
const rootFor = t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'workflow-graph-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
};
function git(root, ...args) {
  const p = spawnSync('git', args, { cwd: root, encoding: 'utf8' });
  assert.equal(p.status, 0, p.stderr);
}
function installWorkflow(root) {
  const p = spawnSync(process.execPath, [path.join(repo, 'bin/workflow-run.mjs'), '--project-root', root,
    '--envs', 'codex', '--skills', 'workflow', '--yes', '--skip-db'], {
    env: { ...withLocalDocNexus(), WORKFLOW_RUN_ADMIN: '1' }, encoding: 'utf8',
  });
  assert.equal(p.status, 0, p.stdout + p.stderr);
  return root;
}
function project(t) {
  const root = installWorkflow(rootFor(t));
  git(root, 'init', '-q', '-b', 'main');
  fs.writeFileSync(path.join(root, 'value'), 'broken');
  fs.writeFileSync(path.join(root, 'check.cjs'), "process.exit(require('node:fs').readFileSync('value','utf8') === 'fixed' ? 0 : 1)");
  git(root, 'add', 'value', 'check.cjs');
  git(root, '-c', 'user.name=Example', '-c', 'user.email=example@example.test', 'commit', '-qm', 'baseline');
  return root;
}
const current = s => s.visits.at(-1);
const ok = outputs => ({ status: 'ok', outputs });
const text = contract('text', x => typeof x === 'string');
const unit = (id, run = () => ok({})) => ({ id, inputs: {}, outputs: {}, run });
function simple(steps, extensions = {}) {
  const def = { id: 'work', goal: 'work', inputs: {}, outputs: {}, accept: () => ({ pass: true }), steps, ...extensions };
  return { workflows: [{ id: 'custom', inputs: {}, entry: 'N', nodes: [{ key: 'N', use: def }], transitions: [{ id: 'finish', from: 'N', to: '$end' }] }] };
}
const send = (runner, state, reply) => runner.reply({ id: state.id, requestId: state.pending.id, reply });

test('默认 feature 实际从 F1 到 F8，读取 Wiki、合并依赖、正常循环、批准、测试并交付', async t => {
  const root = project(t);
  const runner = createRunner({ root, core: builtins });
  const check = [process.execPath, 'check.cjs'];
  let s = await runner.start({ workflowId: 'feature', inputs: { source: { wikiUrl: 'https://wiki.example/pages/12' }, check } });
  assert.equal(s.pending.data.url, 'https://wiki.example/pages/12');
  s = await send(runner, s, { text: '按编号查询订单', source: s.pending.data.url, version: '3' });
  assert.equal(s.pending.data.prd.version, '3');
  const first = s.pending.id;
  const draft = { points: ['按编号查询'], criteria: ['命中返回订单'], questions: [] };
  s = await send(runner, s, draft);
  assert.deepEqual(s.pending.data.draft, draft);
  assert.ok(s.pending.data.rules.version);
  assert.deepEqual(Object.keys(current(s).steps), ['entryLog','wiki','understand','rules','review']);
  const repeated = await runner.reply({ id: s.id, requestId: first, reply: draft });
  assert.equal(repeated.pending.id, s.pending.id);
  await assert.rejects(runner.reply({ id: s.id, requestId: first, reply: { ...draft, criteria: [] } }));
  s = await send(runner, s, { blockers: [], notes: ['符合本版规则'] });
  const firstF2 = current(s).id;
  s = await send(runner, s, { remaining: 1, checked: ['有单'], sources: ['fixture'] });
  assert.equal(current(s).key, 'F2');
  assert.notEqual(current(s).id, firstF2);
  assert.equal(current(s).inputs.progress.remaining, 1);
  s = await send(runner, s, { remaining: 0, checked: ['有单','无单'], sources: ['fixture'] });
  for (const key of ['F3','F4']) {
    assert.equal(current(s).key, key);
    const id = current(s).id;
    s = await send(runner, s, { text: '# ' + key + ' 文档' });
    assert.equal(s.status, 'waiting_user');
    s = await send(runner, s, { confirmed: true });
    const file = s.visits.find(v => v.id === id).outputs.artifact.path;
    assert.match(fs.readFileSync(path.join(root, file), 'utf8'), /文档/);
  }
  assert.equal(current(s).key, 'F4A');
  s = await send(runner, s, { basis: '内部查询优化，调用约定相同', changes: [] });
  const integration = s.visits.at(-2);
  assert.equal(integration.outputs.outcome, 'not_applicable');
  assert.equal(integration.steps.loadTemplate.status, 'skipped');
  assert.equal(integration.steps.draftPlan.status, 'skipped');
  assert.equal(s.pending.data.integrationPlan, undefined);
  fs.writeFileSync(path.join(root, 'value'), 'fixed');
  s = await send(runner, s, '实现查询');
  assert.equal(current(s).key, 'F7', s.reason);
  assert.equal(s.pending.data.verification.exitCode, 0);
  s = await send(runner, s, { blockers: [], notes: ['已审查真实变更'] });
  assert.equal(current(s).key, 'F8');
  s = await send(runner, s, { choice: 'deliver' });
  assert.equal(s.status, 'completed', s.reason);
  assert.deepEqual(s.visits.map(v => v.key), ['F1','F2','F2','F3','F4','F4A','F5','F6','F7','F8']);
  assert.equal(Object.keys(s.start.steps).length, 1);
  assert.match(fs.readFileSync(path.join(root, s.outputs.delivery.path), 'utf8'), /实现查询/);
});

test('默认 bug 的同一真实检查先失败，B4 带证据返工 B3，修复后再次验证再交付', async t => {
  const root = project(t), runner = createRunner({ root, core: builtins });
  let check = [process.execPath, 'check.cjs'];
  if (process.platform === 'win32') {
    fs.writeFileSync(path.join(root, 'regression.bat'), `@"${process.execPath}" check.cjs\r\n`);
    check = ['regression'];
  }
  let s = await runner.start({ workflowId: 'bug', inputs: { source: { text: '检查失败' }, check } });
  s = await send(runner, s, { id: 'original', actual: 'broken', expected: 'fixed', steps: ['run check'] });
  assert.equal(s.pending.data.verification.exitCode, 1);
  s = await send(runner, s, { cause: '值不正确', evidence: 'value', scope: 'read' });
  s = await send(runner, s, '第一次尝试');
  assert.equal(current(s).key, 'B3');
  assert.match(current(s).incoming.reason, /退出码 1/);
  assert.equal(current(s).incoming.evidence.reproductionId, 'original');
  assert.ok(s.visits.find(v => v.key === 'B3').supersededBy);
  fs.writeFileSync(path.join(root, 'value'), 'fixed');
  s = await send(runner, s, '修正值');
  assert.equal(current(s).key, 'B5', s.reason);
  assert.equal(s.pending.data.verification.exitCode, 0);
  s = await send(runner, s, { blockers: [], notes: ['检查已转绿'] });
  s = await send(runner, s, { choice: 'deliver' });
  assert.equal(s.status, 'completed', s.reason);
  assert.deepEqual(s.visits.map(v => v.key), ['B1','B2','B3','B4','B3','B4','B5']);
});

test('检查命令无法启动时在 B1 受阻，不生成复现证据', async t => {
  const runner = createRunner({ root: project(t), core: builtins });
  const check = ['workflow-run-missing-check-fixture'];
  let s = await runner.start({ workflowId: 'bug', inputs: { source: { text: '检查命令不存在' }, check } });
  s = await send(runner, s, { id: 'missing', expected: '可执行', actual: '无法启动', steps: ['执行检查'] });
  assert.equal(s.status, 'blocked');
  assert.equal(current(s).key, 'B1');
  assert.match(s.reason, /无法启动检查命令 .*workflow-run-missing-check-fixture.*ENOENT.*PATH/);
  assert.equal(current(s).steps.reproduce.outputs, undefined);
  assert.deepEqual(s.transitions, []);
});

test('Windows 检查可直接使用 npm 和批处理入口，保留参数边界', { skip: process.platform !== 'win32' }, async t => {
  const root = rootFor(t);
  git(root, 'init', '-q', '-b', 'main');
  git(root, '-c', 'user.name=Example', '-c', 'user.email=example@example.test', 'commit', '--allow-empty', '-qm', 'baseline');
  const folder = '工具 & checks';
  fs.mkdirSync(path.join(root, folder));
  fs.writeFileSync(path.join(root, 'args.cjs'), 'console.log(JSON.stringify(process.argv.slice(2)));\n');
  fs.writeFileSync(path.join(root, 'report-args.cmd'), `@"${process.execPath}" args.cjs %*\r\n`);
  fs.writeFileSync(path.join(root, folder, 'report-args.bat'), `@"${process.execPath}" args.cjs %*\r\n`);

  const verify = verification('test.check');
  const change = snapshot({ root, runInputs: {} });
  const args = ['two words', 'c&d', '"quoted"&keep', 'C:\\settings dir\\', '%PATH%', '!literal!^'];
  for (const file of ['report-args', path.join(folder, 'report-args'), path.join(root, folder, 'report-args.bat')]) {
    const check = [file, ...args];
    const result = await verify.run({ root, runInputs: { check } }, { change });
    assert.equal(result.status, 'ok', result.reason);
    assert.deepEqual(result.outputs.verification.command, check);
    assert.deepEqual(JSON.parse(result.outputs.verification.stdout), args);
  }

  const result = await verify.run({ root, runInputs: { check: ['npm', '--version'] } }, { change });
  assert.equal(result.status, 'ok', result.reason);
  assert.match(result.outputs.verification.stdout, /^\d+\.\d+\.\d+/);

  await assert.rejects(verify.run({ root, runInputs: { check: ['report-args', 'first\nsecond'] } }, { change }),
    /无法启动检查命令 .*EINVAL.*已解析到 .*report-args\.cmd/);
});

test('同一个内置审查节点在不同流程中按装配返回不同位置', async t => {
  const review = builtins.workflows.find(f => f.id === 'feature').nodes.find(n => n.key === 'F7').use;
  const revision = { id: 'revision', goal: '接收返工证据', inputs: {}, outputs: {}, steps: [], accept: () => ({ pass: true }) };
  const workflows = ['F5', 'B3'].map(destination => ({
    id: 'route-' + destination, entry: 'Review', inputs: review.inputs,
    nodes: [
      { key: 'Review', use: review, from: { change: 'run.input.change', verification: 'run.input.verification' }, expose: { review: 'review.review' } },
      { key: destination, use: revision },
    ],
    transitions: [
      { id: 'approved', from: 'Review', to: '$end' },
      { id: 'stale', from: 'Review', to: destination, on: 'rework',
        when: ({ evidence, inputs }) => evidence.result === 'stale' && evidence.changeDigest === inputs.change.digest },
      { id: 'finish', from: destination, to: '$end' },
    ],
  }));
  const runner = createRunner({ root: project(t), core: { workflows } });
  const inputs = {
    change: { digest: 'old', summary: '待审变更' },
    verification: { method: 'command', changeDigest: 'old', command: ['node', '--version'], exitCode: 0, result: 'passed' },
  };
  for (const destination of ['F5', 'B3']) {
    const state = await runner.start({ workflowId: 'route-' + destination, inputs });
    assert.equal(state.status, 'completed', state.reason);
    assert.deepEqual(state.visits.map(v => v.key), ['Review', destination]);
    const receipt = state.visits[0].steps.review.control;
    assert.equal(Object.hasOwn(receipt, 'target'), false);
    assert.deepEqual(current(state).incoming.evidence, receipt.evidence);
    assert.equal(current(state).incoming.reason, receipt.reason);
  }
});

test('旧插件回执的 target 仅供查看，证据须唯一匹配一个返工出口', async t => {
  const legacy = unit('legacy.review', ({ runInputs }) => ({
    status: 'rework', target: 'Plan', reason: '需要修订', evidence: { finding: runInputs.finding },
  }));
  const core = simple([{ id: 'review', use: legacy }]);
  const flow = core.workflows[0];
  flow.inputs = { finding: text };
  for (const [key, finding] of [['Plan', 'design'], ['Fix', 'code']]) {
    flow.nodes.push({ key, use: { id: key, goal: key, inputs: {}, outputs: {}, steps: [], accept: () => ({ pass: true }) } });
    flow.transitions.push(
      { id: 'revise-' + key, from: 'N', to: key, on: 'rework', when: ({ evidence }) => [finding, 'both'].includes(evidence.finding) },
      { id: 'finish-' + key, from: key, to: '$end' },
    );
  }
  const runner = createRunner({ root: rootFor(t), core });
  const start = finding => runner.start({ workflowId: flow.id, inputs: { finding } });
  const selected = await start('code');
  assert.equal(selected.status, 'completed', selected.reason);
  assert.deepEqual(selected.visits.map(v => v.key), ['N', 'Fix']);
  assert.equal(selected.visits[0].steps.review.control.target, 'Plan');
  for (const [finding, message] of [['both', /出口冲突/], ['unknown', /出口未匹配/]]) {
    const state = await start(finding);
    assert.equal(state.status, 'blocked');
    assert.match(state.reason, message);
    assert.deepEqual(state.visits.map(v => v.key), ['N']);
    assert.deepEqual(state.transitions, []);
  }
});

test('挂载校验、独立步骤排序、三层作用域与条件出口', async t => {
  const trace = [];
  const step = (id, order, after = []) => ({ id, order, after, use: unit(id, () => { trace.push(id); return ok({}); }) });
  const build = () => simple([step('review', 1, ['understand','rules']), step('understand', 2), step('rules', 1)]);
  const core = build();
  const runner = createRunner({ root: rootFor(t), core });
  assert.equal((await runner.start({ workflowId: 'custom' })).status, 'completed');
  assert.deepEqual(trace, ['rules','understand','review']);
  const cycle = build(); cycle.workflows[0].nodes[0].use.steps[1].after = ['review'];
  assert.throws(() => compileAssembly(cycle), /依赖环/);
  const bad = build(); bad.shared = [{ id: 'x', use: unit('x'), order: 10 }];
  assert.throws(() => compileAssembly(bad), /order/);
  const unavailable = build(); unavailable.workflows[0].nodes[0].use.steps[0].uses = ['workflow.x'];
  assert.throws(() => compileAssembly(unavailable), /workflow.x/);
  const def = createRunner({ root: rootFor(t), core: builtins }).definitions();
  assert.deepEqual(def[0].nodes[0].shared, ['core.knowledge','workflow.reviewRules','node.glossary']);
  assert.deepEqual(def[0].nodes[1].shared, ['core.knowledge','workflow.reviewRules']);
  assert.deepEqual(def[1].nodes[0].shared, ['core.knowledge']);
  const e = flag => ({ id: flag, from:'N', to:'N', when: c => c[flag] });
  const edges = [e('a'),e('b')];
  assert.throws(() => selectTransition(edges,'N',{a:true,b:true}), /冲突/);
  assert.throws(() => selectTransition(edges,'N',{a:false,b:false}), /未匹配/);
  assert.equal(selectTransition([...edges,{id:'otherwise',from:'N',to:'$end'}],'N',{a:false,b:false}).id, 'otherwise');
});

test('嵌套共享调用暂停、恢复、限定作用域，按名调用零次或多次', async t => {
  const counts = [];
  const query = { ...unit('query'), outputs: { value: text }, reply: text,
    run() { counts.push('query'); return { status: 'wait', request: { recipient: 'host', prompt: 'answer' }, checkpoint: 1 }; },
    resume(ctx, inputs, reply, checkpoint) { assert.equal(checkpoint,1); counts.push('query.resume'); return ok({value: reply}); },
  };
  const outer = { ...unit('outer'), outputs: { value: text },
    async run(ctx) { return ok(await ctx.call('core.query', {}, {checkpoint: 'outer'})); },
    resume(ctx, inputs, child, checkpoint) { assert.equal(checkpoint,'outer'); return ok(child.outputs); },
  };
  const caller = { ...unit('caller'), outputs: { value: text },
    async run(ctx) { return ok(await ctx.call('node.outer', {}, {checkpoint: 'caller'})); },
    resume(ctx, inputs, child, checkpoint) { assert.equal(checkpoint,'caller'); return ok(child.outputs); },
  };
  const core = simple([{ id: 'call', use: caller }], { shared: [{id:'outer',use:outer}] });
  core.shared = [{id:'query',use:query},{id:'unused',use:unit('unused',()=>{assert.fail('should not run');})}];
  const root = rootFor(t);
  let runner = createRunner({ root, core });
  let s = await runner.start({workflowId:'custom'});
  const visit = current(s).id;
  assert.equal(s.status,'waiting_host');
  runner = createRunner({ root, core });
  s = await send(runner,s,'received');
  assert.equal(s.status,'completed', s.reason);
  assert.equal(current(s).id,visit);
  assert.equal(current(s).steps.call.outputs.value,'received');
  assert.deepEqual(counts,['query','query.resume']);
});

test('CLI 加载项目装配，状态可跨进程续接，旧版本不会误跑', t => {
  const root = installWorkflow(rootFor(t));
  const file = path.join(root, 'workflow-run', 'assembly.mjs');
  fs.mkdirSync(path.dirname(file));
  fs.writeFileSync(file, 'export default defaults => ({...defaults, version: 7})\n');
  const invoke = (args, input) => spawnSync(process.execPath,[path.join(repo,'bin/workflow-run.mjs'),'flow',...args,'--root',root],{input: JSON.stringify(input), encoding:'utf8'});
  const p = invoke(['start','--workflow','feature','--input','-'],{source:{text:'hello'}});
  assert.equal(p.status,0,p.stderr);
  const s = JSON.parse(p.stdout);
  assert.equal(s.status,'waiting_host');
  assert.equal(JSON.parse(invoke(['show','--id',s.id]).stdout).pending.id,s.pending.id);
  fs.appendFileSync(file,'// changed\n');
  assert.match(invoke(['continue','--id',s.id]).stderr,/装配版本/);
});

test('真实 Wiki REST 适配器读取一次，项目调整规则加载顺序与同一版评审输入', async t => {
  const root = installWorkflow(rootFor(t));
  const requests = [];
  const server = http.createServer((req, res) => {
    requests.push(req.url);
    res.setHeader('Content-Type','application/json');
    res.end(JSON.stringify({id:'123',title:'订单需求', version:{number:9}, body:{storage:{value:'<p>订单正文</p>'}}}));
  });
  await new Promise((resolve,reject) => { server.once('error',reject); server.listen(0,'127.0.0.1',resolve); });
  t.after(() => new Promise(resolve => server.close(resolve)));
  const url = 'http://127.0.0.1:' + server.address().port;
  const dir = path.join(root,'.agents/skills/md-to-wiki');
  fs.mkdirSync(dir,{recursive:true});
  fs.writeFileSync(path.join(dir,'wiki-config.json'), JSON.stringify({enabled:true,wiki:{base_url:url,api_token:'fixture'}}));
  const local = path.join(root,'workflow-run');
  fs.mkdirSync(local);
  fs.writeFileSync(path.join(local,'assembly.mjs'), `export default core => ({...core, workflows: core.workflows.map(f => f.id !== 'feature' ? f :
    {...f, nodes:f.nodes.map(n => n.key !== 'F1' ? n : {...n, use:{...n.use,steps:n.use.steps.map(s=>s.id === 'rules'?{...s,order:5}:s)}})})})`);
  const { loadRunner } = await import('../workflow/core/index.mjs');
  const runner = await loadRunner(root);
  let s = await runner.start({workflowId:'feature',inputs:{source:{wikiUrl:url+'/pages/viewpage.action?pageId=123'}}});
  assert.equal(s.status,'waiting_host',s.reason);
  assert.equal(s.pending.data.prd.text,'订单正文');
  assert.equal(s.pending.data.prd.version,'9');
  assert.deepEqual(current(s).order.map(item=>item.step),['entryLog','rules','wiki','understand']);
  s = await send(runner, s, {points:[],criteria:['查单'],questions:[]});
  assert.equal(s.pending.data.rules.version, current(s).steps.rules.outputs.rules.version);
  assert.equal(requests.length,1);
});

test('F1 验收受阻后只重取受影响的结果，并拒绝伪造上游端口', async t => {
  const runner = createRunner({root:installWorkflow(rootFor(t)), core:builtins});
  let s = await runner.start({workflowId:'feature',inputs:{source:{text:'draft 1'}}});
  s = await send(runner,s,{points:[],criteria:[],questions:[]});
  s = await send(runner,s,{blockers:[],notes:[]});
  assert.equal(s.status,'blocked');
  const visit = current(s).id, rules = current(s).steps.rules.id, review = current(s).steps.review.id;
  s = await runner.retry({id:s.id,inputs:{source:{text:'draft 2'}}});
  assert.equal(current(s).id,visit);
  assert.equal(s.pending.data.prd.text,'draft 2');
  s = await send(runner,s,{points:[],criteria:['valid'],questions:[]});
  assert.equal(current(s).steps.rules.id,rules);
  assert.notEqual(current(s).steps.review.id,review);
  s = await send(runner,s,{blockers:[],notes:[]});
  s = await send(runner,s,{checked:[],remaining:0,sources:['src']});
  assert.equal(s.status,'blocked');
  await assert.rejects(runner.retry({id:s.id,inputs:{draft:{points:[],criteria:['fake'],questions:[]}}}),/上游/);
});

test('没有权限的共享调用按层失败；共享结果不参与节点流转', async t => {
  const inner = unit('inner',() => ok({}));
  const coreLookup = unit('lookup',async ctx => ok(await ctx.call('node.inner',{})));
  const caller = unit('caller',async ctx => {
    await assert.rejects(ctx.call('core.lookup',{}), /作用域不可见/);
    return ok({});
  });
  const core = simple([{id:'caller',use:caller}],{shared:[{id:'inner',use:inner}]});
  core.shared = [{id:'lookup',use:coreLookup}];
  let s = await createRunner({root:rootFor(t),core}).start({workflowId:'custom'});
  assert.equal(s.status,'completed',s.reason);
  assert.equal(current(s).steps.caller.children[0].status,'failed');
  coreLookup.run = () => ({status:'rework',reason:'invalid',evidence:{example:true}});
  caller.run = async ctx => ok(await ctx.call('core.lookup',{}));
  s = await createRunner({root:rootFor(t),core}).start({workflowId:'custom'});
  assert.equal(s.status,'blocked'); assert.match(s.reason,/仅节点步骤/);
  assert.equal(s.transitions.length,0);
});

test('两个调用方不能重复领取活动运行，取消停止前一次调用的状态提交', async t => {
  let ready, release;
  const started = new Promise(resolve => { ready = resolve; });
  const hold = new Promise(resolve => { release = resolve; });
  const work = unit('work',async ctx => { ready(ctx); await hold; return ok({}); });
  const runner = createRunner({root:rootFor(t), core:simple([{id:'work',use:work}])});
  const first = runner.start({id:'one',workflowId:'custom'});
  const ctx = await started;
  await assert.rejects(runner.continue({id:'one'}),/正在其他调用/);
  const cancelled = runner.cancel({id:'one',reason:'用户取消'});
  assert.equal(cancelled.status,'cancelled');
  assert.equal(ctx.signal.aborted,true);
  release();
  assert.equal((await first).status,'cancelled');
  assert.equal(runner.status('one').transitions.length,0);
});

test('进程在外部写入后退出，原操作可核对；不明结果阻塞至提交对应回执', t => {
  const root = rootFor(t);
  const file = path.join(root,'assembly.mjs');
  const command = path.join(repo,'bin/workflow-run.mjs');
  const cli = (args,input) => spawnSync(process.execPath,[command,'flow',...args,'--assembly',file,'--root',root],{input:JSON.stringify(input),encoding:'utf8'});
  for (const canRecover of [true,false]) {
    fs.writeFileSync(file,`import fs from 'node:fs'; import path from 'node:path';
      const m={id:'publish',inputs:{},outputs:{},run(ctx){fs.appendFileSync(path.join(ctx.root,ctx.runId+'.receipt'),ctx.operationId+'\\n');process.exit(23)},
      ${canRecover ? "recover(ctx){if(!fs.readFileSync(path.join(ctx.root,ctx.runId+'.receipt'),'utf8').includes(ctx.operationId)) throw Error('no receipt');return {status:'ok',outputs:{}}}" : ''}};
      export default {workflows:[{id:'job',inputs:{},entry:'N',nodes:[{key:'N',use:{id:'node',goal:'publish',inputs:{},outputs:{},steps:[{id:'publish',use:m}],accept:()=>({pass:true})}}],transitions:[{id:'end',from:'N',to:'$end'}]}]};`);
    const id=canRecover?'recoverable':'unknown';
    assert.equal(cli(['start','--workflow','job','--id',id]).status,23);
    const p=cli(['continue','--id',id]); assert.equal(p.status,0,p.stderr);
    let s=JSON.parse(p.stdout);
    if (!canRecover) {
      assert.equal(s.status,'blocked');
      assert.equal(current(s).steps.publish.status,'uncertain');
      assert.equal(cli(['retry','--id',id]).status,1);
      s=JSON.parse(cli(['reconcile','--id',id,'--operation',current(s).steps.publish.id,'--input','-'],{outputs:{},evidence:id+'.receipt'}).stdout);
    }
    assert.equal(s.status,'completed',s.reason);
    assert.deepEqual(fs.readFileSync(path.join(root,id+'.receipt'),'utf8').trim().split('\n'),[current(s).steps.publish.id]);
  }
});

test('额度恢复条件仅接受原目标的真实额度中断和服务端恢复许可', async () => {
  const id='chosen';
  for(const status of ['paused','active','complete','blocked','budgetLimited']) {
    let calls=0;
    const result=await quotaDecision(async()=>{calls++;return {goal:{threadId:id,status}};},id);
    assert.equal(result.action,'none');assert.equal(calls,1);
  }
  for(const allowed of [null,false,true]) {
    const probe=async method=>method==='thread/goal/get'?{goal:{threadId:id,status:'usageLimited',updatedAt:45}}:
      {ordinaryUsageAllowed:allowed,rateLimits:{primary:{usedPercent:100,resetsAt:1}}};
    assert.equal((await quotaDecision(probe,id)).action,allowed===true?'resume':'wait');
  }
  const results=[{goal:{threadId:id,status:'usageLimited',updatedAt:45}},{ordinaryUsageAllowed:true},{goal:{threadId:id,status:'paused',updatedAt:46}}];
  assert.equal((await quotaDecision(async()=>results.shift(),id)).action,'none');
});

test('普通多出口按条件只走实际分支，汇合端口绑定到所选生产者的访问轮次',async t=>{
  const choice=contract('choice',v=>['left','right','both','neither'].includes(v));
  const source = { id:'get',inputs:{choice},outputs:{choice},run:(_ctx,args)=>ok(args) };
  const start = {id:'split',goal:'选择',inputs:{choice},outputs:{choice},steps:[{id:'get',use:source,from:{choice:'node.choice'}}],accept:()=>({pass:true})};
  const producer = label => ({id:label,goal:label,inputs:{},outputs:{value:text},steps:[{id:'make',use:{...unit(label,()=>ok({value:label})),outputs:{value:text}}}],accept:()=>({pass:true})});
  const merge = {id:'merge',goal:'汇合',inputs:{value:text},outputs:{value:text},steps:[{id:'use',use:{id:'copy',inputs:{value:text},outputs:{value:text},run:(_ctx,args)=>ok(args)},from:{value:'node.value'}}],accept:()=>({pass:true})};
  const flow = {id:'paths',entry:'S',inputs:{choice},nodes:[
    {key:'C',use:merge,expose:{value:'use.value'}},{key:'R',use:producer('right'),expose:{value:'make.value'}},
    {key:'L',use:producer('left'),expose:{value:'make.value'}},{key:'S',use:start,from:{choice:'run.input.choice'},expose:{choice:'get.choice'}},
  ],transitions:[
    {id:'r',from:'S',to:'R',when:({outputs})=>['right','both'].includes(outputs.choice)},
    {id:'l',from:'S',to:'L',when:({outputs})=>['left','both'].includes(outputs.choice)},
    {id:'join-left',from:'L',to:'C',bind:{value:'L.value'}},{id:'join-right',from:'R',to:'C',bind:{value:'R.value'}},
    {id:'end',from:'C',to:'$end'},
  ]};
  const runner=createRunner({root:rootFor(t),core:{workflows:[flow]}});
  for(const val of ['left','right','both','neither']) {
    const s=await runner.start({workflowId:'paths',inputs:{choice:val}});
    if(val==='both'||val==='neither') {
      assert.equal(s.status,'blocked');assert.deepEqual(s.visits.map(v=>v.key),['S']);assert.deepEqual(s.transitions,[]);
    } else {
      assert.equal(s.status,'completed');assert.equal(s.outputs.value,val);
      assert.equal(current(s).bindings.value.visitId,s.visits[1].id);
      assert.deepEqual(s.visits.map(v=>v.key),['S',val==='left'?'L':'R','C']);
    }
  }
});

test('人工复现的 B4 使用同一用例新轮次的观察，审查期间改码会撤销交付路径',async t=>{
  const root=project(t), runner=createRunner({root,core:builtins});
  let s=await runner.start({workflowId:'bug',inputs:{source:{text:'人工观察颜色'}}});
  s=await send(runner,s,{id:'manual-1',method:'manual',expected:'绿色',actual:'红色',steps:['查看颜色']});
  assert.equal(s.status,'waiting_user');
  s=await send(runner,s,{result:'failed',observed:'红色',reference:'record/1'});
  assert.equal(s.pending.data.verification.method,'manual');
  assert.equal(s.pending.data.verification.exitCode,undefined);
  s=await send(runner,s,{cause:'映射错误',evidence:'color-map',scope:'标签'});
  fs.writeFileSync(path.join(root,'value'),'fixed');
  s=await send(runner,s,'修正颜色');
  assert.equal(s.pending.data.reproduction.id,'manual-1');
  s=await send(runner,s,{result:'passed',observed:'绿色',reference:'record/2'});
  assert.equal(current(s).key,'B5');
  fs.writeFileSync(path.join(root,'value'),'changed-after-review-start');
  s=await send(runner,s,{notes:[],blockers:[]});
  assert.equal(current(s).key,'B3',s.reason);
  assert.equal(current(s).incoming.evidence.result,'stale');
  assert.notEqual(current(s).incoming.evidence.currentDigest,current(s).incoming.evidence.changeDigest);
});

test('同一查询模块可作步骤和共享能力，新增路线只修改装配',async t=>{
  const calls=[];
  const query={id:'lookup',inputs:{},outputs:{value:text},run(ctx){calls.push(ctx.operationId);return ok({value:'item'});}};
  const consumer={...unit('consume'),inputs:{first:text},outputs:{value:text},async run(ctx,args){
    const a=await ctx.call('core.lookup',{}), b=await ctx.call('core.lookup',{});
    return ok({value:[args.first,a.value,b.value].join('+')});
  }};
  const extra=simple([{id:'load',use:query},{id:'consume',use:consumer,from:{first:'load.value'},uses:['core.lookup']}]).workflows[0];
  extra.nodes[0].use.outputs={value:text};extra.nodes[0].expose={value:'consume.value'};
  const core={...builtins,workflows:[...builtins.workflows,extra],shared:[...builtins.shared,{id:'lookup',use:query}]};
  const runner=createRunner({root:rootFor(t),core});
  assert.deepEqual(runner.definitions().map(f=>f.id),['feature','bug','devQ','custom']);
  query.run=()=>{throw new Error('已经编译的运行不能被外部声明对象更改');};
  const s=await runner.start({workflowId:'custom'});
  assert.equal(s.outputs.value,'item+item+item');
  assert.equal(new Set(calls).size,3);
  assert.deepEqual(current(s).steps.consume.children.map(c=>c.id),calls.slice(1));
});
