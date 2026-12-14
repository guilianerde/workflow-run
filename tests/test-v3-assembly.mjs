import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { builtins, compileAssembly, contract, createRunner, defineCapability, defineNode, defineStep, defineWorkflow, editAssembly, loadRunner } from '../workflow/core/index.mjs';

const bin = fileURLToPath(new URL('../bin/workflow-run.mjs', import.meta.url));
function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'assembly-v3-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  function write(name, data) {
    const f = path.join(root, 'workflow-run', name);
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, data);
  }
  function cli(args, input) {
    const r = spawnSync(process.execPath, [bin, ...args], { cwd: root, input: JSON.stringify(input), encoding: 'utf8',
      env: { ...process.env, WORKFLOW_RUN_ADMIN: '1' } });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout;
  }
  return { root, write, cli };
}

const text = contract('word', s => typeof s === 'string');
const values = { value: text };
const ok = (outputs = {}) => ({ status: 'ok', outputs });
const unit = (id, run = () => ok(), rest = {}) => ({ id, version: 1, inputs: {}, outputs: {}, run, ...rest });
function core(steps) {
  return { workflows: [{ id: 'sample', inputs: {}, entry: 'A',
    nodes: [{ key: 'A', use: { id: 'one', version: 1, goal: 'echo', inputs: {}, outputs: {}, steps, accept: () => ({ pass: true }) } }],
    transitions: [{ id: 'done', from: 'A', to: '$end' }] }] };
}
const echo = unit('echo', (_, input) => ok(input), { inputs: values, outputs: values });
const copy = (id, input) => ({ id, use: echo, from: { value: input } });
const waiting = unit('waiting', () => ({ status: 'wait', request: { recipient: 'host', prompt: 'answer' } }),
  { reply: text, resume: () => ok() });
const start = (runner, inputs = {}) => runner.start({ workflowId: 'sample', inputs });

function aliases() {
  const graph = core([copy('left', 'node.value'), copy('right', 'node.alias'), copy('tail', 'right.value'),
    { id: 'gate', after: ['tail'], use: unit('gate', (_, i) => i.value === 'old' ? { status: 'failed', reason: 'revise' } : ok(),
      { inputs: values }), from: { value: 'node.value' } }]);
  const flow = graph.workflows[0], a = flow.nodes[0];
  flow.inputs = values;
  a.use.inputs = { value: text, alias: text };
  a.use.outputs = { first: text, last: text };
  a.from = { value: 'run.input.value', alias: 'run.input.value' };
  a.use.expose = { first: 'left.value', last: 'tail.value' };
  return graph;
}

test('修改入口值同步所有同源端口，重建下游，拒绝冲突修订及已固定的来源', async t => {
  const { root } = fixture(t);
  const graph = aliases();
  const runner = createRunner({ root, core: graph });
  const before = await start(runner, { value: 'old' });
  assert.equal(before.status, 'blocked');
  await assert.rejects(runner.retry({ id: before.id, inputs: { value: 'one', alias: 'two' } }), /冲突/);
  const after = await runner.retry({ id: before.id, inputs: { value: 'new' } });
  assert.equal(after.status, 'completed', after.reason);
  assert.deepEqual(after.outputs, { first: 'new', last: 'new' });
  assert.equal(after.visits[0].bindings.alias.version, 1);
  assert.notEqual(after.visits[0].steps.tail.id, before.visits[0].steps.tail.id);
  for (const source of ['start', 'earlier']) {
    const g = aliases(), flow = g.workflows[0];
    if (source === 'start') g.hooks = [{ ...copy('snapshot', 'run.input.value'), on: 'run.start' }];
    else {
      flow.entry = 'P';
      flow.nodes.unshift({ key: 'P', from: { value: 'run.input.value' },
        use: { id: 'prior', version: 1, goal: 'first', inputs: values, outputs: {}, steps: [], accept: () => ({ pass: true }) } });
      flow.transitions.push({ id: 'next', from: 'P', to: 'A' });
    }
    const r = createRunner({ root, core: g });
    const s = await start(r, { value: 'old' });
    await assert.rejects(r.retry({ id: s.id, inputs: { value: 'new' } }), /返工|重新启动/);
    assert.equal(r.status(s.id).inputs.value, 'old');
  }
});

test('拒绝非法引用、无法结束的循环、同身份冲突及不同校验器', () => {
  const graph = aliases(), flow = graph.workflows[0];
  flow.nodes[0].use.steps[0].from.value = 'node.value..typo';
  assert.throws(() => compileAssembly(graph), /node.value/);
  const missing = aliases();
  missing.workflows[0].nodes[0].use.steps.splice(1, 1);
  assert.throws(() => compileAssembly(missing), /tail.*right.value/);
  const loop = core([]);
  loop.workflows[0].transitions[0].to = 'A';
  assert.throws(() => compileAssembly(loop), /结束/);
  assert.throws(() => compileAssembly(core([{ id: 'one', use: unit('tool') },
    { id: 'two', use: unit('tool', () => ok({ value: 'x' }), { outputs: values }) }])), /tool/);
  const conflict = aliases();
  conflict.workflows[0].inputs = { value: contract('word', Number.isInteger) };
  assert.throws(() => compileAssembly(conflict), /word/);
});

test('仅业务失败与可选规则可按 continue 跳过，契约和强制检查不可绕过', async t => {
  const { root } = fixture(t);
  for (const [mandatory, expected] of [[false, 'completed'], [true, 'blocked']]) {
    const graph = core([{ id: 's', use: unit('s'), onError: 'continue', rules: ['core.no'] }]);
    graph.rules = [{ id: 'no', version: 1, mandatory, kind: 'check', check: () => ({ pass: false, reason: 'no' }) }];
    const s = await start(createRunner({ root, core: graph }));
    assert.equal(s.status, expected);
    assert.equal(s.visits[0].steps.s.status, 'failed');
  }
  const graph = core([{ id: 's', use: unit('s', () => ok({ extra: 'wrong' })), onError: 'continue' }]);
  assert.equal((await start(createRunner({ root, core: graph }))).status, 'blocked');
});

test('恢复核对当前流程的配置和指引，不受无关流程及入口注释影响', async t => {
  const { root, write } = fixture(t);
  const graph = core([{ id: 'ask', use: waiting, guides: ['core.read'] }]);
  graph.guides = [{ id: 'read', version: 1, file: 'read.md' }];
  write('guides/read.md', 'old');
  const open = () => createRunner({ root, core: graph });
  const s = await start(open());
  const other = core([]).workflows[0];
  other.nodes[0].use.id = 'other-node';
  graph.workflows.push({ ...other, id: 'other' });
  assert.equal(open().context(s.id).pending.id, s.pending.id);
  write('guides/read.md', 'new');
  assert.throws(() => open().context(s.id), /装配/);
  write('guides/read.md', 'old');
  graph.workflows[0].nodes[0].use.steps[0].use = { ...waiting, config: { policy: 'changed' } };
  assert.throws(() => open().context(s.id), /装配/);
});

test('CLI 经管道完整输出长指引', t => {
  const { root, write, cli } = fixture(t);
  fs.cpSync(fileURLToPath(new URL('../examples/protocol-v3/workflow-run', import.meta.url)), path.join(root, 'workflow-run'), { recursive: true });
  write('guides/inspect.md', 'x'.repeat(320000));
  const s = JSON.parse(cli(['flow','start','--workflow','inspection','--context-only','--input','-'], { file: 'app.mjs' }));
  assert.equal(s.pending.guides[0].text.length, 320000);
});

test('项目布局校验核对注册归属，忽略注释并拒绝跨节点私有引用', async t => {
  const { root, write } = fixture(t);
  write('workflows/ghost/workflow.mjs', 'export default {}');
  await assert.rejects(loadRunner(root), /ghost.*未注册/);
  write('assembly.mjs', "// import './workflows/ghost/private.mjs'\nexport default c=>c");
  fs.renameSync(path.join(root, 'workflow-run/workflows/ghost'), path.join(root, 'workflow-run/workflows/bug'));
  await loadRunner(root);
  write('workflows/bug/nodes/bug-cause/node.mjs', "import '../bug-reproduction/private.mjs'");
  await assert.rejects(loadRunner(root), /私有/);
});

test('四类项目模块使用公开入口，安装和升级保留项目能力，独立发布与共享授权互不影响', async t => {
  const { root, write, cli } = fixture(t);
  const example = fileURLToPath(new URL('../examples/extensions/workflow-run', import.meta.url));
  fs.cpSync(example, path.join(root, 'workflow-run'), { recursive: true });
  const assembly = fs.readFileSync(path.join(example, 'assembly.mjs'), 'utf8');
  const run = () => JSON.parse(cli(['flow','start','--workflow','labels','--context-only','--input','-'], { text: ' ok ' }));
  assert.equal(JSON.parse(cli(['validate'])).protocol, 3);
  cli(['--skills', 'devQ', '--envs', 'codex', '--yes', '--copy']);
  assert.deepEqual(run().outputs, { text: 'OK' });
  assert.deepEqual(JSON.parse(cli(['tools', 'normalize', '--input', '-'], { text: ' ok ' })), { text: 'OK' });
  cli(['upgrade']);
  assert.equal(fs.readFileSync(path.join(root, 'workflow-run/assembly.mjs'), 'utf8'), assembly);
  const unpublished = assembly.replace("['normalize']", '[]');
  write('assembly.mjs', unpublished);
  assert.deepEqual(JSON.parse(cli(['tools'])), []);
  assert.deepEqual(run().outputs, { text: 'OK' });
  const nodePath = 'workflows/labels/nodes/format/node.mjs';
  const format = fs.readFileSync(path.join(example, nodePath), 'utf8');
  write(nodePath, format.replace("uses: ['node.normalize']", "uses: []"));
  assert.match(run().reason, /不可见/);
  write(nodePath, format);
  write('assembly.mjs', assembly);
  const state = await loadRunner(root);
  const plan = state.definitions().at(-1).nodes[0].plan;
  assert.deepEqual(plan.at(-1).uses, ['node.normalize']);
  assert.deepEqual(plan.at(-1).guides, ['step.convert']);
  assert.deepEqual(plan[0].guides, []);
  write('capabilities/unused/capability.mjs', "throw new Error('unrelated capability imported')");
  assert.deepEqual(run().outputs, { text: 'OK' });
  write('capabilities/unused/standalone.mjs', "export default {intent:'unused',guide:'help.md'};");
  write('capabilities/unused/help.md', 'usage');
  write('assembly.mjs', assembly.replace("['normalize']", "['normalize','unused']"));
  assert.deepEqual(JSON.parse(cli(['tools'])).map(item => item.id), ['normalize', 'unused']);
  assert.deepEqual(run().outputs, { text: 'OK' });
  await assert.rejects(loadRunner(root, { validateAll: true }), /unrelated capability/);
});

test('节点定义管理步骤、顺序和授权，流程只替换整个节点及重连出口', async t => {
  const { root } = fixture(t);
  const graph = core([]), api = editAssembly(graph);
  const flow = api.workflow('sample');
  assert.equal(flow.node, undefined);
  const log = [];
  const cap = defineCapability(unit('service', () => { log.push('call'); return ok(); }));
  const base = graph.workflows[0].nodes[0].use;
  const invoke = defineStep(unit('invoke', async ctx => ok(await ctx.call('node.tool', {}))));
  const local = defineNode({ ...base, id: 'local', shared: [{ id: 'tool', use: cap }], steps: [
    { id: 'record', use: invoke, uses: ['node.tool'], after: ['setup'] },
    { id: 'setup', use: unit('setup', () => { log.push('setup'); return ok(); }), order: 200 },
  ] });
  flow.replaceNode('A', { key: 'A', use: local });
  const execute = async () => {
    const s = await start(createRunner({ root, core: graph }));
    assert.equal(s.status, 'completed', s.reason);
    return s.visits.map(v => v.key);
  };
  assert.deepEqual(await execute(), ['A']);
  assert.deepEqual(log, ['setup', 'call']);
  api.mount('tool', cap);
  const global = defineNode({ ...base, id: 'global', steps: [
    { id: 'record', use: unit('invokeGlobal', async ctx => ok(await ctx.call('core.tool', {}))), uses: ['core.tool'] },
  ] });
  flow.replaceNode('A', { key: 'A', use: global });
  flow.addNode({ key: 'B', use: base });
  flow.replaceTransition('done', { id: 'done', from: 'A', to: 'B' });
  flow.addTransition({ id: 'finish', from: 'B', to: '$end' });
  assert.deepEqual(await execute(), ['A', 'B']);
  assert.deepEqual(log, ['setup', 'call', 'call']);
  flow.removeNode('B');
  assert.throws(() => compileAssembly(graph), /转移端点/);
  flow.removeTransition('finish');
  flow.replaceTransition('done', { id: 'done', from: 'A', to: '$end' });
  assert.deepEqual(await execute(), ['A']);
  assert.throws(() => flow.removeNode('B'), /未注册/);
  api.replaceCapability('tool', unit('replacement'));
  assert.deepEqual(await execute(), ['A']);
  assert.deepEqual(log, ['setup', 'call', 'call', 'call']);
  api.unmount('tool');
  assert.throws(() => compileAssembly(graph), /core.tool/);
  flow.replaceNode('A', { key: 'A', use: base });
  assert.deepEqual(await execute(), ['A']);
});

test('同版本的已确认规则内容改变，旧请求不能按新命令继续', async t => {
  const { root, cli, write } = fixture(t);
  write('assembly.mjs', `export default (core, api, integrations) => {
    const text = api.contract('word', s => typeof s === 'string');
    const waiting = { id:'ask',version:1,inputs:{},outputs:{},reply:text,
      run:()=>({status:'wait',request:{recipient:'host',prompt:'ok?'}}),
      resume:()=>({status:'ok',outputs:{}}) };
    const done = { id:'end',version:1,inputs:{},outputs:{},run:()=>({status:'ok',outputs:{}}) };
    api.addWorkflow({id:'sample',entry:'A',inputs:{},nodes:[{key:'A',use:{id:'ask',version:1,goal:'test',
      inputs:{},outputs:{},steps:[{id:'ask',use:waiting},{id:'end',use:done,after:['ask']}],accept:()=>({pass:true})}}],
      transitions:[{id:'done',from:'A',to:'$end'}]});
    return integrations.withStandards(core);
  };`);
  write('standards.json', JSON.stringify({ guides: [], rules: ['gate'] }));
  const branch = code => {
    write('rules/gate.json', JSON.stringify({ kind: 'check', mandatory: true, targets: ['sample.A.end'], command: ['node','-e','process.exit(' + code + ')'] }));
    const { digest } = JSON.parse(cli(['standards','preview']));
    assert.equal(JSON.parse(cli(['standards','approve','--confirm',digest])).version, 1);
  };
  branch(3);
  const s = await start(await loadRunner(root));
  fs.renameSync(path.join(root,'workflow-run/standards.lock.json'), path.join(root,'branch-a.json'));
  branch(0);
  const next = await loadRunner(root);
  await assert.rejects(next.reply({ id: s.id, requestId: s.pending.id, reply: 'yes' }), /装配/);
  assert.equal(next.status(s.id).status, 'waiting_host');
});

test('单流程启动只加载指定内置流程，历史查询不依赖项目装配', async t => {
  const { root, write, cli } = fixture(t);
  cli(['--envs', 'codex', '--skills', 'devQ', '--copy', '--yes']);
  const installed = path.join(root, '.agents/skills/workflow');
  fs.writeFileSync(path.join(installed, 'workflows/feature/workflow.mjs'), "throw new Error('unrelated feature loaded');");
  const r = spawnSync(process.execPath, [path.join(installed, 'scripts/flow.mjs'), 'start', '--workflow', 'devQ', '--input', '-'],
    { cwd: root, input: JSON.stringify({ source: { text: 'hello' } }), encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const state = JSON.parse(r.stdout);
  assert.equal(state.workflowId, 'devQ');
  write('assembly.mjs', "throw new Error('broken assembly')");
  assert.equal(JSON.parse(cli(['flow','show','--id',state.id])).id, state.id);
  assert.equal(JSON.parse(cli(['flow','list']))[0].id, state.id);
});

test('显式数据端口替代完整入口和启动结果，配置仅用于构建声明', async t => {
  const { root } = fixture(t);
  const graph = core([{ id: 'use', from: { value: 'run.input.value' }, use: unit('use', (ctx, data) => {
    assert.equal('runInputs' in ctx, false);
    assert.equal('startup' in ctx, false);
    assert.equal('incoming' in ctx, false);
    assert.deepEqual(data, { value: 'allowed' });
    return ok();
  }, { inputs: values }) }]);
  graph.workflows[0].inputs = { value: text, secret: text };
  const state = await start(createRunner({ root, core: graph }), { value: 'allowed', secret: 'hidden' });
  assert.equal(state.status, 'completed', state.reason);
});

test('已完成的外部写入不能因为修改上游或指定步骤而再次执行', async t => {
  const { root } = fixture(t);
  let writes = 0;
  const graph = aliases();
  const steps = graph.workflows[0].nodes[0].use.steps;
  steps[2].use = unit('publish', (_, i) => { writes++; return ok(i); }, { inputs: values, outputs: values, writes: true });
  const runner = createRunner({ root, core: graph });
  const state = await start(runner, { value: 'old' });
  assert.equal(state.status, 'blocked');
  await assert.rejects(runner.retry({ id: state.id, inputs: { alias: 'new' } }), /外部写入/);
  await assert.rejects(runner.retry({ id: state.id, step: 'right' }), /外部写入/);
  await assert.rejects(runner.retry({ id: state.id, step: 'tail' }), /外部写入/);
  assert.equal(writes, 1);
  assert.equal(runner.status(state.id).inputs.value, 'old');
});

test('外部写入抛错后保留操作标识，核对前禁止重试', async t => {
  const { root } = fixture(t);
  const graph = core([{ id: 'push', onError: 'continue', use: unit('push', () => { throw new Error('lost receipt'); }, { writes: true }) }]);
  const runner = createRunner({ root, core: graph });
  const state = await start(runner);
  const op = state.visits[0].steps.push;
  assert.equal(op.status, 'uncertain');
  await assert.rejects(runner.retry({ id: state.id }), /核对/);
  const done = await runner.reconcile({ id: state.id, operationId: op.id, outputs: {}, evidence: 'receipt 1' });
  assert.equal(done.status, 'completed');
});

test('注册后只读，不能通过流程编辑器、嵌套对象或复制同 ID 改写节点', async t => {
  const { root, write } = fixture(t);
  const graph = { ...builtins };
  const api = editAssembly(graph);
  const flow = api.workflow('feature');
  const first = graph.workflows.find(f => f.id === 'feature').nodes[0];
  const node = first.use;
  const step = node.steps.find(s => s.id === 'understand');
  assert.equal(flow.node, undefined);
  for (const change of [
    () => node.steps.reverse(), () => step.uses.push('workflow.reviewRules'),
    () => { node.accept = () => ({ pass: true }); }, () => { step.use.run = () => ok(); },
    () => { node.shared[0].use.run = () => ok(); }, () => { first.use = {}; },
    () => { step.from.source = 'run.input.source'; },
  ]) assert.throws(change, TypeError);
  assert.throws(() => flow.replaceNode('F1', { ...first, use: { ...node, version: node.version + 1 } }), /节点 requirement-intake.*定义冲突/);
  assert.throws(() => flow.replaceNode('F1', { ...first, use: { ...node, steps: [] } }), /feature.F1.*新 ID/);
  assert.throws(() => api.replaceCapability('knowledge', { ...graph.shared[0].use, version: 2 }), /模块 knowledge.*冲突/);
  assert.deepEqual(step.uses, ['core.knowledge', 'node.glossary']);
  write('assembly.mjs', `export default core => ({ ...core, workflows: core.workflows.map(f => f.id !== 'feature' ? f :
    { ...f, nodes: f.nodes.map(n => n.key !== 'F1' ? n : { ...n, use: { ...n.use, steps: [] } }) }) })`);
  await assert.rejects(loadRunner(root), /feature.F1.*定义冲突/);
});

test('同一装配拒绝节点漏版本、同 ID 多个版本、不同验收闭包、步骤权限和能力实现冲突', () => {
  const graph = core([{ id: 'act', use: unit('action'), uses: [] }]);
  const flow = graph.workflows[0], node = flow.nodes[0].use;
  const { version, ...unversioned } = node;
  assert.throws(() => defineNode(unversioned), /节点.*version/);
  assert.throws(() => compileAssembly({ workflows: [{ ...flow, nodes: [{ key: 'A', use: unversioned }] }] }), /节点.*version/);
  const accept = pass => () => ({ pass });
  node.accept = accept(true);
  const pair = use => ({ workflows: [flow, { ...flow, id: 'other', nodes: [{ key: 'A', use }] }] });
  for (const changed of [
    { version: version + 1 }, { accept: accept(false) }, { goal: 'other' },
    { steps: [{ ...node.steps[0], order: 8 }] },
  ]) assert.throws(() => compileAssembly(pair({ ...node, ...changed })), /other.A.*节点 one.*sample.A/);
  const other = { ...node, id: 'special', steps: [{ id: 'act', use: { ...node.steps[0].use, uses: [] } }] };
  assert.throws(() => compileAssembly(pair(other)), /模块 action.*冲突/);
  const cap = unit('service');
  assert.throws(() => compileAssembly({ ...graph, shared: [
    { id: 'a', use: cap }, { id: 'b', use: { ...cap, version: 2 } },
  ] }), /模块 service.*冲突/);
});

test('修订公共节点后所有流程使用新版，特异化替换只影响指定位置，可替换和撤回整条流程', async t => {
  const { root } = fixture(t);
  const echoStep = defineStep(unit('echo-value', (_, input) => ok(input), { inputs: values, outputs: values }));
  const inspect = defineStep(unit('inspect-value'));
  function shared(version) {
    return defineNode({ id: 'format', version, goal: 'format', inputs: values, outputs: values, expose: { value: 'copy.value' },
      steps: [{ id: 'copy', use: echoStep, from: { value: 'node.value' } },
        ...(version > 1 ? [{ id: 'inspect', use: inspect, after: ['copy'] }] : [])],
      accept: () => ({ pass: true }) });
  }
  function assemble(use) {
    const graph = { workflows: [] }, api = editAssembly(graph);
    for (const id of ['first', 'second']) {
      api.addWorkflow(defineWorkflow({ id, inputs: values, entry: 'A',
        nodes: [{ key: 'A', use, from: { value: 'run.input.value' } }],
        transitions: [{ id: 'done', from: 'A', to: '$end' }] }));
    }
    return { graph, api };
  }
  const inspectPlans = graph => createRunner({ root, core: graph }).definitions().map(f => f.nodes[0].steps);
  assert.deepEqual(inspectPlans(assemble(shared(1)).graph), [['copy'], ['copy']]);
  const current = shared(2);
  const { graph, api } = assemble(current);
  assert.deepEqual(inspectPlans(graph), [['copy','inspect'], ['copy','inspect']]);
  const compiled = compileAssembly(graph);
  assert.equal(compiled.get('first').locations.get('A').definition, compiled.get('second').locations.get('A').definition);
  const special = defineNode({ ...current, id: 'only-copy', version: 1, steps: [current.steps[0]] });
  const first = graph.workflows[0];
  api.workflow('first').replaceNode('A', { ...first.nodes[0], use: special });
  assert.deepEqual(inspectPlans(graph), [['copy'], ['copy','inspect']]);
  assert.equal(graph.workflows[1].nodes[0].use, current);
  const runner = createRunner({ root, core: graph });
  for (const workflowId of ['first', 'second']) {
    const r = await runner.start({ workflowId, inputs: { value: workflowId } });
    assert.equal(r.status, 'completed', r.reason);
    assert.deepEqual(r.outputs, { value: workflowId });
  }
  api.replaceWorkflow('first', first);
  api.removeWorkflow('second');
  assert.deepEqual(inspectPlans(graph), [['copy','inspect']]);
});

test('独立项目跨流程复用节点，节点指引固定，输入与流程共享能力按各自声明解析', async t => {
  const { root, write } = fixture(t);
  write('shared/nodes/lookup/node.mjs', `export default api => {
    const text = api.contract('term', v => typeof v === 'string');
    const ports = { term: text };
    return api.defineNode({id:'lookup', version:1, goal:'query', inputs:ports, outputs:ports, expose:{term:'ask.term'},
      guides: [api.defineGuide({id:'help', file:'help.md',version:1})],
      steps: [{ id:'ask', uses:['workflow.query'], guides:['node.help'], from:{term:'node.term'},
        use:api.defineStep({id:'ask-term',version:1,inputs:ports,outputs:ports,reply:text,
          async run(ctx, inputs) { const data = await ctx.call('workflow.query',inputs);
            return {status:'wait',request:{recipient:'host',prompt:'verify',data}}; },
          resume:(_,inputs) => ({status:'ok',outputs:inputs}) }) }], accept:()=>({pass:true}) });
  };`);
  write('shared/nodes/lookup/guides/help.md', '同一节点说明');
  const assembly = `import lookup from './shared/nodes/lookup/node.mjs';
    export default (core, api) => {
      const use = lookup(api);
      for (const id of ['left','right']) {
        const query = api.defineCapability({id, version:1, inputs:use.inputs, outputs:use.outputs,
          run:(_, {term}) => ({status:'ok',outputs:{term:id + '-' + term}})});
        api.addWorkflow({id, entry:'A', inputs:use.inputs, shared:[{id:'query',use:query}],
          nodes:[{key:'A',use,from:{term:'run.input.term'}}],
          transitions:[{id:'done',from:'A',to:'$end'}]});
      }
      return core;
    };`;
  write('assembly.mjs', assembly);
  const runner = await loadRunner(root);
  const waits = [];
  for (const workflowId of ['left','right']) {
    const r = await runner.start({ workflowId, inputs: { term: workflowId } });
    assert.equal(r.status, 'waiting_host', r.reason);
    assert.equal(r.pending.guides[0].text, '同一节点说明');
    assert.equal(r.pending.data.term, workflowId + '-' + workflowId);
    assert.deepEqual(r.pending.capabilities.map(c => c.name), ['workflow.query']);
    waits.push(r);
  }
  write('assembly.mjs', assembly.replace('const use = lookup(api);', 'const use = api.defineNode({...lookup(api), version:2});'));
  const updated = await loadRunner(root);
  for (const wait of waits) {
    assert.throws(() => updated.context(wait.id), /装配/);
    assert.equal(updated.status(wait.id).status, 'waiting_host');
  }
});

test('同一流程的两个位置共享节点时，单独授权必须创建新节点，宿主只收到当步权限', async t => {
  const { root } = fixture(t);
  const graph = core([{ id: 'ask', use: waiting, uses: [] }]);
  const shared = graph.workflows[0].nodes[0].use;
  const api = editAssembly(graph);
  api.mount('lookup', unit('lookup'));
  const flow = api.workflow('sample');
  flow.addNode({ key: 'B', use: shared });
  flow.replaceTransition('done', { id: 'done', from: 'A', to: 'B' });
  flow.addTransition({ id: 'end', from: 'B', to: '$end' });
  const steps = [{ ...shared.steps[0], uses: ['core.lookup'] }];
  assert.throws(() => flow.replaceNode('B', { key: 'B', use: { ...shared, steps } }), /节点 one.*冲突/);
  const initial = createRunner({ root, core: graph });
  assert.deepEqual(initial.definitions()[0].nodes.map(n => n.plan[0].uses), [[], []]);
  flow.replaceNode('B', { key: 'B', use: defineNode({ ...shared, id: 'with-lookup', steps }) });
  const runner = createRunner({ root, core: graph });
  const first = await start(runner);
  assert.deepEqual(first.pending.capabilities, []);
  const request = { id: first.id, requestId: first.pending.id };
  await assert.rejects(runner.call({ ...request, name: 'core.lookup', inputs: {} }), /作用域不可见/);
  const second = await runner.reply({ ...request, reply: 'ok' });
  assert.equal(second.visits.at(-1).key, 'B');
  assert.deepEqual(second.pending.capabilities.map(c => c.name), ['core.lookup']);
  assert.equal((await runner.call({ id: first.id, requestId: second.pending.id, name: 'core.lookup', inputs: {} })).status, 'ok');
});
