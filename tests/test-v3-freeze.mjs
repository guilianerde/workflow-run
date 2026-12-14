import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { builtins, compileAssembly, contract, createRunner, createWorkflow, defineNode, editAssembly, loadRunner } from '../workflow/core/index.mjs';

const repo = fileURLToPath(new URL('..', import.meta.url));
function project(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'v3-freeze-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const home = path.join(root, 'workflow-run');
  fs.mkdirSync(home);
  const file = name => path.join(home, name);
  const write = (name, body) => {
    fs.mkdirSync(path.dirname(file(name)), { recursive: true });
    fs.writeFileSync(file(name), body);
  };
  const cli = (...args) => spawnSync(process.execPath, [path.join(repo, 'bin/workflow-run.mjs'), ...args],
    { cwd: root, encoding: 'utf8', env: { ...process.env, WORKFLOW_RUN_ADMIN: '1' } });
  return { root, home, file, write, cli };
}
const flag = contract('decision', value => typeof value === 'boolean');
const outputs = { pass: flag };
const result = pass => ({ status: 'ok', outputs: { pass } });
const unit = (id, run = () => result(true)) => ({ id, version: 1, inputs: {}, outputs, run });
function gate() {
  const check = { id: 'check', use: unit('verify', () => result(false)) };
  const node = { id: 'gate', version: 1, goal: 'check', inputs: {}, outputs, steps: [check],
    expose: { pass: 'check.pass' }, accept: out => ({ pass: out.pass }),
    shared: [{ id: 'local', use: unit('local') }] };
  const hook = { id: 'log', on: 'node.enter', use: unit('log') };
  const position = { key: 'A', use: node };
  const flow = { id: 'job', inputs: {}, hooks: [hook], entry: 'A', nodes: [position],
    shared: [{ id: 'report', use: unit('report') }], transitions: [{ id: 'done', from: 'A', to: '$end' }] };
  return { node, hook, flow, position, core: { workflows: [flow], shared: [{ id: 'audit', use: unit('audit') }] } };
}

test('V3 输出只能由节点自己的步骤提供，钩子成功不能替代节点检查', async t => {
  const { root } = project(t);
  const { core, position, node } = gate();
  const r = await createRunner({ root, core }).start({ workflowId: 'job' });
  assert.equal(r.status, 'blocked');
  assert.equal(r.visits[0].steps.log.outputs.pass, true);
  assert.equal(r.visits[0].steps.check.outputs.pass, false);
  position.expose = { pass: 'log.pass' };
  assert.throws(() => compileAssembly(core), /A.*expose/);
  delete position.expose;
  node.expose = { pass: 'log.pass' };
  assert.throws(() => compileAssembly(core), /未知来源 log.pass/);
});

test('钩子按声明层级授权，禁止引用下层能力、私有步骤、指引及发起返工', async t => {
  const { root } = project(t);
  for (const [level, name] of [['core','workflow.report'], ['core','node.local'], ['workflow','node.local']]) {
    const { core, flow, hook } = gate();
    if (level === 'core') core.hooks = flow.hooks.splice(0);
    hook.uses = [name];
    assert.throws(() => compileAssembly(core), /未知共享能力/);
  }
  const { core, flow, hook, node } = gate();
  hook.uses = ['core.audit', 'workflow.report'];
  assert.doesNotThrow(() => compileAssembly(core));
  hook.use.inputs = outputs;
  const startup = { id: 'begin', on: 'run.start', use: unit('begin') };
  hook.from = { pass: 'run.start.begin.pass' };
  flow.hooks.push(startup);
  assert.doesNotThrow(() => compileAssembly(core));
  core.hooks = [startup];
  flow.hooks = [hook];
  assert.doesNotThrow(() => compileAssembly(core));
  core.hooks = [{ ...hook, uses: [] }];
  flow.hooks = [startup];
  assert.throws(() => compileAssembly(core), /未知来源/);
  core.hooks = [];
  flow.hooks = [hook];
  hook.from = { pass: 'check.pass' };
  assert.throws(() => compileAssembly(core), /私有步骤/);
  delete hook.from;
  hook.use.inputs = {};
  hook.after = ['check'];
  assert.throws(() => compileAssembly(core), /私有步骤/);
  delete hook.after;
  node.rules = [{ id: 'private', version: 1, kind: 'check', check: () => ({ pass: true }) }];
  hook.rules = ['node.private'];
  assert.throws(() => compileAssembly(core), /未注册/);
  delete hook.rules;
  hook.use.run = () => ({ status: 'rework', reason: 'no', evidence: { pass: false } });
  flow.hooks = [hook];
  assert.match((await createRunner({ root, core }).start({ workflowId: 'job' })).reason, /钩子/);
});

test('返工证据由节点先验，转移条件只能读取公开数据', async t => {
  const { root } = project(t);
  const { core, flow, node } = gate();
  node.steps.push({ id: 'decide', after: ['check'], use: unit('decide', () =>
    ({ status: 'rework', reason: 'retry', evidence: { pass: false } })) });
  flow.nodes.push({ key: 'B', use: { id: 'repair', version: 1, goal: 'fix', inputs: {}, outputs: {}, steps: [], accept: () => ({ pass: true }) } });
  let seen;
  flow.transitions.push({ id: 'retry', from: 'A', to: 'B', on: 'rework', when: ctx => {
    seen = ctx;
    return !ctx.evidence.pass;
  } }, { id: 'doneB', from: 'B', to: '$end' });
  assert.throws(() => compileAssembly(core), /acceptRework/);
  const start = () => createRunner({ root, core }).start({ workflowId: 'job' });
  node.acceptRework = () => false;
  assert.match((await start()).reason, /返工证据/);
  assert.equal(seen, undefined);
  node.acceptRework = ({ step, steps, evidence }) => step === 'decide' && !steps.log && steps.check.pass === evidence.pass;
  assert.equal((await start()).status, 'completed');
  assert.deepEqual(Object.keys(seen).sort(), ['evidence','history','inputs','outputs']);
});

test('SDK 直接构造、编辑器、同步门面和项目装配均拒绝改写已有身份', async t => {
  const { root, write } = project(t);
  const source = builtins.workflows.find(f => f.id === 'feature');
  const first = source.nodes[0];
  const changed = { ...first, use: { ...first.use, goal: 'changed' } };
  const bad = { ...builtins, workflows: [{ ...source, nodes: source.nodes.with(0, changed) }] };
  const conflict = /requirement-intake.*定义冲突/;
  assert.throws(() => compileAssembly(bad), conflict);
  assert.throws(() => createRunner({ root, core: bad }), conflict);
  assert.throws(() => createWorkflow({ root, assembly: bad }).flows, conflict);
  assert.throws(() => editAssembly({ ...builtins }).workflow('feature').replaceNode('F1', changed), conflict);
  write('assembly.mjs', `export default core => {
    const f = core.workflows.find(f => f.id === 'feature');
    const first = f.nodes[0];
    return { ...core, workflows: [{ ...f, nodes: f.nodes.with(0, { ...first, use: { ...first.use, goal: 'changed' } }) }] };
  }`);
  await assert.rejects(loadRunner(root, { workflowId: 'feature' }), conflict);
});

test('四类定义可独立注册、挂载、撤回和再次挂载，注册本身不执行', async t => {
  const { root } = project(t);
  const base = { ...builtins }, api = editAssembly(base);
  let hits = 0;
  const tool = api.registerCapability(unit('local-flag', () => { hits++; return result(true); }));
  const use = api.registerStep(unit('local-check', async ctx => ({ status: 'ok', outputs: await ctx.call('node.flag', {}) })));
  const node = api.registerNode({ ...gate().node, id: 'my-gate', steps: [{ id: 'check', use, uses: ['node.flag'] }],
    shared: [{ id: 'flag', use: tool }] });
  const job = api.registerWorkflow({ ...gate().flow, nodes: [{ key: 'A', use: node }] });
  const open = () => createRunner({ root, core: base });
  assert.equal(open().definitions().some(f => f.id === 'job'), false);
  assert.equal(hits, 0);
  for (let count = 1; count <= 2; count++) {
    api.addWorkflow(job);
    const state = await open().start({ workflowId: 'job' });
    assert.equal(state.status, 'completed', state.reason);
    assert.equal(hits, count);
    api.removeWorkflow(job.id);
    await assert.rejects(open().start({ workflowId: job.id }), /未知流程/);
  }
  assert.throws(() => api.registerNode({ ...node, version: 2 }), /定义冲突/);
  assert.throws(() => api.registerCapability({ ...tool, run: () => result(false) }), /定义冲突/);
});

test('只撤回项目流程不删除任何源码，完整校验仍检查停用定义和无主目录', async t => {
  const { home, write, file, cli } = project(t);
  fs.cpSync(path.join(repo, 'examples/extensions/workflow-run'), home, { recursive: true });
  const source = fs.readFileSync(file('assembly.mjs'), 'utf8');
  for (const line of ["api.removeWorkflow('labels');", '']) {
    write('assembly.mjs', source.replace('  return core;', '  ' + line + '\n  return core;'));
    const validation = cli('validate');
    assert.equal(validation.status, 0, validation.stderr);
    assert.equal(JSON.parse(validation.stdout).workflows.includes('labels'), !line);
    assert.ok(fs.existsSync(file('workflows/labels/nodes/format/steps/convert/step.mjs')));
  }
  write('assembly.mjs', source.replace('api.addWorkflow(workflow);', ''));
  const check = cli('validate');
  assert.equal(check.status, 0, check.stderr);
  assert.equal(JSON.parse(check.stdout).workflows.includes('labels'), false);
  const node = 'workflows/labels/nodes/format/node.mjs';
  write(node, fs.readFileSync(file(node), 'utf8').replace('apply.text', 'wrong.text'));
  assert.match(cli('validate').stderr, /wrong.text/);
});

test('同进程重新装配识别子模块版本与传递依赖，CLI 与 SDK 拒绝同一旧待办', async t => {
  const { root, home, write, file, cli } = project(t);
  fs.cpSync(path.join(repo, 'examples/extensions/workflow-run'), home, { recursive: true });
  const dir = 'workflows/labels/nodes/format/';
  const step = dir + 'steps/convert/step.mjs';
  write(step, `import { prompt } from './word.mjs';
    export default ({defineStep}, normalize) => defineStep({ id:'convert',version:1,inputs:normalize.inputs,outputs:normalize.outputs,
      run:() => ({status:'wait',request:{recipient:'host',prompt}}), reply:normalize.outputs.text,
      resume:(_, data, text) => ({status:'ok', outputs:{text}}) });`);
  const word = dir + 'steps/convert/word.mjs';
  write(word, "export const prompt = 'one';");
  const load = () => loadRunner(root, { workflowId: 'labels' });
  const start = runner => runner.start({ workflowId:'labels', inputs:{ text:'demo' } });
  const a = await start(await load());
  assert.equal(a.pending.prompt, 'one');
  write('workflows/sibling/workflow.mjs', "throw new Error('unrelated import');");
  assert.equal((await load()).context(a.id).pending.id, a.pending.id);
  fs.rmSync(file('workflows/sibling'), { recursive: true });
  write(word, "export const prompt = 'two';");
  const next = await loadRunner(root, { validateAll: true });
  assert.throws(() => next.context(a.id), /原装配/);
  const b = await start(next);
  assert.equal(b.pending.prompt, 'two');
  assert.equal(cli('flow', 'context', '--id', b.id).status, 0);
  const nodeFile = dir + 'node.mjs';
  write(nodeFile, fs.readFileSync(file(nodeFile), 'utf8').replace(/version: \d+/, 'version: 20'));
  const upgraded = await load();
  assert.equal(upgraded.definitions()[0].nodes[0].version, 20);
  await assert.rejects(upgraded.reply({ id: b.id, requestId: b.pending.id, reply: 'OK' }), /原装配/);
  assert.match(cli('flow','context','--id',b.id).stderr, /原装配/);
  assert.equal(upgraded.status(b.id).status, 'waiting_host');
});

test('项目按目标加载，未选流程的实现不执行，完整校验仍会加载', async t => {
  const { root, home, write } = project(t);
  fs.cpSync(path.join(repo, 'examples/extensions/workflow-run'), home, { recursive: true });
  write('workflows/labels/workflow.mjs', "throw new Error('labels loaded');");
  const runner = await loadRunner(root, { workflowId: 'bug' });
  assert.deepEqual(runner.definitions().map(f => f.id), ['bug']);
  await assert.rejects(loadRunner(root, { validateAll: true }), /labels loaded/);
});

test('冻结 V3 公开 SDK 与装配编辑器边界，卸载最后一条流程仍是合法的空装配', async t => {
  const sdk = await import('../workflow/core/index.mjs');
  assert.equal(builtins.protocol, 3);
  assert.deepEqual(Object.keys(sdk).sort(), [
    'WORKFLOW_ERROR_CODES', 'WorkflowError', 'builtins', 'compileAssembly', 'contract', 'createRunner',
    'createWorkflow', 'defineCapability', 'defineCore', 'defineGuide', 'defineHook', 'defineNode', 'defineRule',
    'defineStandalone', 'defineStep', 'defineWorkflow', 'editAssembly', 'incoming', 'loadRunner',
  ]);
  const { root } = project(t);
  const { core } = gate();
  const editor = editAssembly(core);
  assert.deepEqual(Object.keys(editor).sort(), [
    'addWorkflow', 'mount', 'registerCapability', 'registerNode', 'registerStep', 'registerWorkflow',
    'removeWorkflow', 'replaceCapability', 'replaceWorkflow', 'unmount', 'workflow',
  ]);
  assert.deepEqual(Object.keys(editor.workflow('job')).sort(), [
    'addNode', 'addTransition', 'mount', 'removeNode', 'removeTransition', 'replaceCapability',
    'replaceNode', 'replaceTransition', 'setEntry', 'unmount',
  ]);
  editor.removeWorkflow('job');
  assert.deepEqual(createRunner({ root, core }).definitions(), []);
  assert.throws(() => editor.registerNode({ ...gate().node, id: 'invalid', expose: { pass: 'log.pass' } }), /未知来源/);
});

test('只修改其他流程的私有实现不影响等待，独立能力依赖更新会切换执行版本', async t => {
  const { root, write, file } = project(t);
  const assembly = `import left from './workflows/left/workflow.mjs';
    import right from './workflows/right/workflow.mjs';
    export default (core, api) => {
      const reply = api.contract('reply', s => typeof s === 'string');
      api.addWorkflow(left(api, reply)); api.addWorkflow(right(api, reply)); return core;
    };`;
  const source = id => `export default (api, reply) => {
    const task = api.defineStep({id:'${id}.task', version:1, inputs:{}, outputs:{}, reply,
      run:()=>({status:'wait',request:{recipient:'host',prompt:'${id}'}}),
      resume:()=>({status:'ok', outputs:{}})});
    const use = api.defineNode({id:'${id}-node',version:1,goal:'${id}',inputs:{},outputs:{},
      steps:[{id:'task',use:task}],accept:()=>({pass:true})});
    return api.defineWorkflow({id:'${id}',entry:'A',inputs:{},nodes:[{key:'A',use}],
      transitions:[{id:'end',from:'A',to:'$end'}]});
  }`;
  write('assembly.mjs', assembly);
  write('workflows/left/workflow.mjs', source('left'));
  write('workflows/right/workflow.mjs', source('right'));
  const runner = await loadRunner(root);
  const a = await runner.start({ workflowId: 'left' });
  const b = await runner.start({ workflowId: 'right' });
  write('workflows/right/workflow.mjs', source('right').replace("prompt:'right'", "prompt:'changed'"));
  const current = await loadRunner(root);
  assert.equal(current.context(a.id).pending.id, a.pending.id);
  assert.throws(() => current.context(b.id), /原装配/);
  assert.equal((await current.start({ workflowId: 'right' })).pending.prompt, 'changed');
  write('capabilities/echo/capability.mjs', `import { answer } from './answer.mjs';
    export default api => api.defineCapability({id:'echo',version:1,inputs:{},outputs:{text:api.contract('string', x => typeof x === 'string')},
      run:()=>({status:'ok',outputs:{text:answer}})});`);
  write('capabilities/echo/standalone.mjs', "export default {intent:'echo',guide:'guide.md'};");
  write('capabilities/echo/guide.md','echo');
  fs.appendFileSync(file('assembly.mjs'), "\nexport const standalone = ['echo'];");
  const { publishedTools } = await import('../workflow/lib/capability-units.mjs');
  for (const text of ['first', 'second']) {
    write('capabilities/echo/answer.mjs', `export const answer = '${text}';`);
    assert.deepEqual(await publishedTools(root, { id: 'echo', inputs: {} }), { text });
  }
});

test('按目标加载和完整校验同样保留未选中的内置节点、步骤、能力 ID', async t => {
  const { root, write } = project(t);
  for (const [node, step, tool] of [['bug-cause','custom.step','custom.tool'],
    ['custom-node','bug.diagnose','custom.tool'], ['custom-node','custom.step','glossary']]) {
    write('assembly.mjs', `export default (core, api) => {
      const unit = id => ({id, version: 1, inputs:{}, outputs:{}, run:()=>({status:'ok',outputs:{}})});
      const use = api.defineNode({ id:'${node}', version:1, goal:'custom', inputs:{}, outputs:{},
        steps:[{id:'task',use:unit('${step}')}],shared:[{id:'tool',use:unit('${tool}')}],accept:()=>({pass:true}) });
      api.addWorkflow({id:'custom',entry:'A',nodes:[{key:'A',use}],inputs:{},transitions:[{id:'end',from:'A',to:'$end'}]});
      return core;
    }`);
    await assert.rejects(loadRunner(root, { workflowId: 'custom' }), /定义冲突/);
    await assert.rejects(loadRunner(root, { validateAll: true }), /定义冲突/);
  }
});

test('模块归属：项目同名目录不能为内置 B2 添加私有步骤指引，安装前即拒绝', async t => {
  const { root, write, cli } = project(t);
  const dir = 'workflows/bug/nodes/bug-cause/';
  write('workflows/bug/workflow.mjs', '');
  write(dir + 'node.mjs', "import './steps/bug.diagnose/step.mjs';");
  write(dir + 'steps/bug.diagnose/step.mjs', "throw new Error('不应执行');");
  write(dir + 'steps/bug.diagnose/guide.md', '错误来源');
  const denied = /bug-cause.*内置.*新 ID/;
  for (const options of [{ workflowId: 'bug' }, { validateAll: true }]) await assert.rejects(loadRunner(root, options), denied);
  assert.throws(() => createRunner({ root, core: builtins }), denied);
  assert.throws(() => compileAssembly(builtins, { root }), denied);
  for (const args of [['validate'], ['--skills','devQ','--envs','codex','--copy','--yes']]) {
    const result = cli(...args);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, denied);
  }
  assert.equal(fs.existsSync(path.join(root, '.agents/skills')), false);
  assert.deepEqual((await loadRunner(root, { workflowId: 'feature' })).definitions().map(f => f.id), ['feature']);
});

test('模块归属：内联步骤不会自动获得其他目录的私有指引，资源不能跨来源声明', async t => {
  const { root, home, file, write } = project(t);
  fs.cpSync(path.join(repo, 'examples/extensions/workflow-run'), home, { recursive: true });
  const dir = 'workflows/labels/nodes/format/';
  const node = fs.readFileSync(file(dir + 'node.mjs'), 'utf8');
  const step = fs.readFileSync(file(dir + 'steps/convert/step.mjs'), 'utf8');
  write(dir + 'node.mjs', node.replace("import convert from './steps/convert/step.mjs';", step.replace('export default ', '')));
  const plan = async () => (await loadRunner(root, { workflowId:'labels' })).definitions()[0].nodes[0].plan.at(-1);
  assert.deepEqual((await plan()).guides, []);
  write(dir + 'node.mjs', "import unused from './steps/convert/step.mjs';\n" + fs.readFileSync(file(dir + 'node.mjs'), 'utf8'));
  assert.deepEqual((await plan()).guides, []);
  write(dir + 'node.mjs', node);
  assert.deepEqual((await plan()).guides, ['step.convert']);
  const { core, node: local } = gate();
  local.guides = [{ id:'bad', version:1, file:'case.md', source:'builtin' }];
  assert.throws(() => createRunner({ root, core }), /指引.*归属|指引.*来源/);
});

test('模块归属：共享节点的独立步骤随定义复用，局部同名目录不能覆盖指引', async t => {
  const { root, home, write, file } = project(t);
  fs.cpSync(path.join(repo, 'examples/extensions/workflow-run'), home, { recursive: true });
  const dir = 'shared/nodes/format/';
  fs.mkdirSync(file('shared/nodes'), { recursive: true });
  fs.renameSync(file('workflows/labels/nodes/format'), file(dir));
  fs.rmSync(file('workflows/labels'), { recursive:true });
  write('assembly.mjs', `import format from './shared/nodes/format/node.mjs';
    export default async (core, api) => {
      const use = format(api, await api.loadCapability('normalize'));
      for (const id of ['left','right']) {
        if (api.workflowId && api.workflowId !== id) continue;
        api.addWorkflow({id, inputs:use.inputs,entry:'A',nodes:[{key:'A',use,from:{text:'run.input.text'}}],
          transitions:[{id:'done',from:'A',to:'$end'}]});
      }
      return core;
    };`);
  write(dir + 'steps/convert/step.mjs', `export default (api, tool) => api.defineStep({
    id:'convert',version:1,inputs:tool.inputs,outputs:tool.outputs,reply:tool.inputs.text,
    run:()=>({status:'wait',request:{recipient:'host',prompt:'ok'}}),
    resume:(_,data,text)=>({status:'ok',outputs:{text}}) });`);
  write(dir + 'steps/convert/guide.md', '公共指导');
  const runner = await loadRunner(root, { validateAll: true });
  for (const workflowId of ['left','right']) {
    const s = await runner.start({ workflowId, inputs:{text:'x'} });
    const current = await loadRunner(root, { workflowId });
    assert.deepEqual(current.context(s.id).pending.guides.map(g => g.text), ['公共指导']);
  }
  write('workflows/left/workflow.mjs','');
  write('workflows/left/nodes/format/node.mjs','');
  await assert.rejects(loadRunner(root, { workflowId:'left' }), /归属|重复/);
});

test('依赖边界：语法解析覆盖 JS、重导出、动态字面量与中间模块，并忽略普通文本', async t => {
  const { root, file, write, cli } = project(t);
  const dir = 'workflows/bug/';
  write(dir + 'workflow.mjs', "import './helper.js';");
  write(dir + 'helper.js', `// import '../feature/private.mjs'
    const s = "export * from '../feature/private.mjs'";
    const re = /import '.+'/;
    export const localized = '../feature/private.mjs';`);
  await loadRunner(root, { workflowId:'bug' });
  const install = cli('--skills', 'devQ', '--envs', 'codex', '--copy', '--yes');
  assert.equal(install.status, 0, install.stderr);
  const before = fs.readFileSync(file(dir + 'workflow.mjs'));
  for (const source of [
    "import /* link */ '../feature/private.mjs'",
    "export * from /* link */ '../feature/private.mjs'",
    "export { sample } from '../feature/private.mjs'",
    "const load = () => import(/* link */ '../feature/private.mjs')",
    "const load = () => import(`../feature/private.mjs`)",
    "import '../%66eature/private.mjs?version=1#x'",
    "import '../fea\\u0074ure/private.mjs'",
  ]) {
    write(dir + 'helper.js', source);
    await assert.rejects(loadRunner(root, { workflowId:'bug' }), /helper\.js.*跨流程.*private\.mjs/, source);
  }
  assert.notEqual(cli('validate').status, 0);
  assert.match(cli('upgrade').stderr, /helper\.js.*跨流程/);
  assert.deepEqual(fs.readFileSync(file(dir + 'workflow.mjs')), before);
  assert.throws(() => createRunner({ root, core: gate().core }), /helper\.js.*跨流程/);
  write(dir + 'helper.js', "export * from '../../bridge.js'");
  write('bridge.js', "export * from './workflows/feature/private.mjs'");
  await assert.rejects(loadRunner(root, { workflowId:'bug' }), /bridge\.js.*私有/);
});

test('依赖边界：流程不能导入私有步骤，步骤不能直接或经公共文件导入能力', async t => {
  const { root, home, write, file, cli } = project(t);
  fs.cpSync(path.join(repo, 'examples/extensions/workflow-run'), home, { recursive: true });
  const dir = 'workflows/labels/';
  const step = dir + 'nodes/format/steps/convert/step.mjs';
  const load = () => loadRunner(root, {workflowId:'labels'});
  for (const [where, statement, pattern] of [
    [dir + 'workflow.mjs', "import './nodes/format/steps/convert/step.mjs'", /私有/],
    [step, "import '../../../../../../capabilities/normalize/capability.mjs'", /convert.*ctx\.call/],
    [step, "import '../../../../../../capabilities/normalize/standalone.mjs'", /standalone/],
    [step, "import './internal.js'", /ctx\.call/],
    [step, "import '../../../../../../shared/bridge.js'", /ctx\.call/],
  ]) {
    const original = fs.readFileSync(file(where), 'utf8');
    if (statement.includes('internal')) write(path.dirname(step) + '/internal.js', "export * from '../../../../../../capabilities/normalize/capability.mjs';");
    if (statement.includes('bridge')) write('shared/bridge.js', "export {default} from '../capabilities/normalize/capability.mjs';");
    write(where, original + '\n' + statement);
    await assert.rejects(load(), pattern);
    write(where, original);
    fs.rmSync(file(path.dirname(step) + '/internal.js'), {force:true});
  }
  assert.deepEqual((await (await load()).start({ workflowId:'labels', inputs:{text:' test '} })).outputs, {text:'TEST'});
  write('capabilities/normalize/capability.mjs', "import './internal.js';");
  write('capabilities/normalize/internal.js', "import '../../workflows/labels/private.mjs';");
  write('query.json', JSON.stringify({text:'ok'}));
  assert.match(cli('tools','normalize','--input','workflow-run/query.json').stderr, /internal\.js.*私有/);
});

test('依赖边界：节点不能借流程公共文件读取兄弟节点，入口不转发私有步骤', async t => {
  const { root, home, write, file } = project(t);
  fs.cpSync(path.join(repo, 'examples/extensions/workflow-run'), home, { recursive:true });
  const flow = 'workflows/labels/';
  const node = flow + 'nodes/format/node.mjs';
  const original = fs.readFileSync(file(node), 'utf8');
  const load = () => loadRunner(root, { workflowId:'labels' });
  write(node, original + "\nimport '../../shared.js';");
  write(flow + 'shared.js', "export {default} from './nodes/other/node.mjs';");
  await assert.rejects(load(), /shared\.js.*私有.*other/);
  write(flow + 'shared.js', "export const prefix = 'ok';");
  assert.equal((await load()).definitions()[0].id, 'labels');
  write(node, original + "\nexport {default as convertStep} from './steps/convert/step.mjs';");
  await assert.rejects(load(), /转发.*私有/);
});

test('依赖边界：内联步骤执行时也不能直接导入能力或执行导入模块的 run', async t => {
  const { root, home, write, file } = project(t);
  fs.cpSync(path.join(repo, 'examples/extensions/workflow-run'), home, { recursive:true });
  const node = 'workflows/labels/nodes/format/node.mjs';
  const original = fs.readFileSync(file(node), 'utf8');
  const cap = '../../../../capabilities/normalize/capability.mjs';
  for (const extra of [
    `const inline = { async run(ctx) { return (await import('${cap}')).default.run(ctx); } };`,
    `import tool from '${cap}'; const inline = {run: ctx => tool.run(ctx)};`,
  ]) {
    write(node, original + '\n' + extra);
    await assert.rejects(loadRunner(root, {workflowId:'labels'}), /ctx\.call/);
  }
});

test('模块归属：另一节点已登记的私有步骤和能力不能为本节点的同名目录提供注册依据', async t => {
  const { root, home, write, file } = project(t);
  fs.cpSync(path.join(repo, 'examples/extensions/workflow-run'), home, { recursive: true });
  const dir = 'workflows/labels/nodes/format/';
  const assembly = fs.readFileSync(file('assembly.mjs'), 'utf8');
  write('assembly.mjs', assembly.replace('api.addWorkflow(workflow);', `
    const unit = id => ({id, version:1, inputs:{}, outputs:{}, run:()=>({status:'ok',outputs:{}})});
    api.registerNode({id:'another', version:1, goal:'check', inputs:{}, outputs:{},
      steps:[{id:'private',use:unit('exclusive')}], shared:[{id:'own',use:unit('own')}], accept:()=>({pass:true})});
    api.addWorkflow(workflow);`));
  for (const entry of ['steps/exclusive/step.mjs', 'capabilities/own/capability.mjs']) {
    write(dir + entry, 'export default {};');
    await assert.rejects(loadRunner(root, { validateAll:true }), /归属不符/);
    fs.rmSync(path.dirname(file(dir + entry)), { recursive: true });
  }
  assert.ok((await loadRunner(root, { validateAll:true })).definitions().some(f => f.id === 'labels'));
});

test('契约身份：同源码的独立校验器和不同阈值闭包均在执行前拒绝，错误定位两个端口', t => {
  const { root } = project(t);
  const threshold = min => contract('threshold', value => value >= min);
  const first = threshold(1);
  for (const min of [1, 10]) {
    const { core, flow, position, node } = gate();
    flow.inputs = { amount: first };
    position.from = { price: 'run.input.amount' };
    node.inputs = { price: threshold(min) };
    for (const open of [() => compileAssembly(core), () => createRunner({ root, core }),
      () => createWorkflow({ root, assembly: core }).flows, () => editAssembly(core)]) {
      assert.throws(open, error => ['threshold@1', 'job.inputs.amount', 'job.A.inputs.price', '复用'].every(s => error.message.includes(s)));
    }
  }
});

test('契约身份：声明只读，同一校验函数可复用在必需、可选和回执端口，版本不能混接', t => {
  const { root } = project(t);
  const amount = contract('amount', Number.isFinite);
  const next = contract('amount', Number.isFinite, 2);
  assert.equal(Object.isFrozen(amount), true);
  for (const patch of [{ validate: Number.isInteger }, { id: 'other' }, { version: 2 }]) {
    assert.throws(() => Object.assign(amount, patch), TypeError);
  }
  const { core, node, flow, position } = gate();
  flow.inputs = { amount, future: { contract: next, optional: true } };
  node.inputs = { price: { contract: { ...amount }, optional: true } };
  position.from = { price: 'run.input.amount' };
  core.shared[0].use = { ...unit('audit'), reply: contract('amount', Number.isFinite), resume: () => result(true) };
  assert.equal(createRunner({ root, core }).definitions()[0].id, 'job');
  node.inputs = { price: next };
  assert.throws(() => compileAssembly(core), /契约不匹配/);
  node.inputs = { price: contract('price', Number.isFinite) };
  assert.throws(() => compileAssembly(core), /契约不匹配/);
});

test('契约身份：显式注册、未挂载定义及卸载后均检查，失败不占用新身份', () => {
  const core = { workflows: [] };
  const api = editAssembly(core);
  const value = contract('receipt', Number.isInteger);
  const conflict = contract('receipt', Number.isFinite);
  const tool = api.registerCapability({ ...unit('number'), outputs: { value } });
  api.mount('n', tool);
  api.unmount('n');
  const step = { ...unit('waiting'), inputs: { x: contract('x-value', Number.isFinite) },
    reply: conflict, resume: () => result(true) };
  const node = { ...gate().node, id: 'dormant', inputs: { x: conflict } };
  const flow = { ...gate().flow, inputs: { price: conflict } };
  for (const register of [() => api.registerStep(step), () => api.registerNode(node),
    () => api.registerWorkflow(flow), () => api.registerCapability({ ...unit('sleep'), inputs: { x: conflict } })]) {
    assert.throws(register, /receipt@1.*定义冲突/);
  }
  const fixed = api.registerStep({ ...step, inputs: { x: contract('x-value', Number.isInteger) }, reply: value });
  assert.equal(fixed.reply, value);
  assert.deepEqual(core.workflows, []);
});

test('契约身份：核心及流程钩子、节点共享能力、私有步骤的回执使用同一注册表', () => {
  for (const level of ['core', 'workflow', 'node', 'step']) {
    const { core, flow, node, hook } = gate();
    const use = level === 'node' ? node.shared[0].use : level === 'step' ? node.steps[0].use : hook.use;
    if (level === 'core') core.hooks = flow.hooks.splice(0);
    use.reply = contract('decision', Boolean);
    use.resume = () => result(true);
    assert.throws(() => compileAssembly(core), /decision@1.*定义冲突/);
  }
  const api = editAssembly({ workflows: [] });
  const first = gate().flow;
  api.registerWorkflow({ ...first, id: 'one' });
  const second = { ...first, hooks: [{ ...first.hooks[0] }] };
  second.hooks[0].use = { ...unit('another-hook'), reply: contract('decision', Boolean), resume: () => result(true) };
  assert.throws(() => api.registerWorkflow(second), /decision@1/);
});

test('契约身份：完整校验纳入停用流程和未挂载能力，单流程加载不执行其他实现', async t => {
  const { root, write, cli } = project(t);
  write('assembly.mjs', `export default (core, api) => {
    const amount = api.contract('project-limit', Number.isFinite);
    api.registerWorkflow({ id:'offline', entry:'A', inputs:{amount}, nodes:[{key:'A', use:{
      id:'offline-node', version:1, goal:'check', inputs:{}, outputs:{}, steps:[], accept:()=>({pass:true}) }}],
      transitions:[{ id:'end', from:'A', to:'$end' }] });
    return core;
  }`);
  write('capabilities/hidden/capability.mjs', `export default api => api.defineCapability({
    id:'hidden',version:1,inputs:{value:api.contract('project-limit', Number.isInteger)},outputs:{},
    run:()=>({status:'ok',outputs:{}}) });`);
  assert.equal((await loadRunner(root, { workflowId:'bug' })).definitions()[0].id, 'bug');
  await assert.rejects(loadRunner(root, { validateAll:true }), /project-limit@1.*offline/);
  assert.match(cli('validate').stderr, /project-limit@1.*offline/);
});

test('契约身份：跨流程和能力入口共享同一文件，跨项目隔离，升级后不能误续接', async t => {
  const first = project(t), second = project(t);
  const setup = (p, min) => {
    p.write('shared/limit.mjs', 'export const min = ' + min + ';');
    p.write('shared/amount.mjs', `import { min } from './limit.mjs';
      export const amount = Object.freeze({ id:'shared-amount',version:1,validate:v=>v>=min });`);
    p.write('capabilities/echo/capability.mjs', `import { amount } from '../../shared/amount.mjs';
      export default {id:'echo',version:1,inputs:{ amount },outputs:{ amount },run:(_,data)=>({status:'ok',outputs:data})};`);
    p.write('assembly.mjs', `import { amount } from './shared/amount.mjs';
      export default async (core, api) => {
        const echo = await api.loadCapability('echo');
        if (echo.inputs.amount.validate !== amount.validate) throw new Error('共享契约重复加载');
        for (const id of ['east','west']) {
          if (api.workflowId && api.workflowId !== id) continue;
          const step = api.defineStep({id:id+'.check',version:1,inputs:{amount},outputs:{},reply:amount,
            run:()=>({status:'wait',request:{recipient:'host',prompt:'confirm'}}),resume:()=>({status:'ok',outputs:{}})});
          const use = api.defineNode({id:id+'-gate',version:1,goal:'amount',inputs:echo.inputs,outputs:{},
            shared:[{id:'echo',use:echo}],steps:[{id:'check',use:step,from:{amount:'node.amount'}}],accept:()=>({pass:true})});
          api.addWorkflow({id,inputs:{amount},entry:'A',nodes:[{key:'A',use,from:{amount:'run.input.amount'}}],
            transitions:[{id:'done',from:'A',to:'$end'}]});
        }
        return core;
      };`);
  };
  setup(first, 1); setup(second, 10);
  const load = p => loadRunner(p.root, { validateAll: true });
  const [a,b] = await Promise.all([load(first), load(second)]);
  const start = runner => runner.start({workflowId:'east',inputs:{amount:5}});
  const state = await start(a);
  assert.equal(state.status, 'waiting_host');
  await assert.rejects(start(b), /shared-amount/);
  const read = () => first.cli('flow', 'context', '--id', state.id);
  assert.equal(read().status, 0);
  first.write('shared/limit.mjs', 'export const min = 10;');
  const changed = await load(first);
  await assert.rejects(start(changed), /shared-amount/);
  first.write('shared/limit.mjs', 'export const min = 1;');
  first.write('shared/amount.mjs', fs.readFileSync(first.file('shared/amount.mjs'), 'utf8').replace('version:1', 'version:2'));
  const upgraded = await loadRunner(first.root, {workflowId:'east'});
  await assert.rejects(upgraded.reply({id:state.id,requestId:state.pending.id,reply:5}), /原装配/);
  assert.match(read().stderr, /原装配/);
  assert.equal(upgraded.status(state.id).status, 'waiting_host');
  assert.equal((await start(upgraded)).status, 'waiting_host');
});

test('契约身份：自定义装配入口和项目能力导入同一公共定义，未用能力不影响恢复', async t => {
  const { root, home, file, write, cli } = project(t);
  fs.cpSync(path.join(repo, 'examples/extensions/workflow-run'), home, { recursive: true });
  write('shared/label.mjs', "export const text = { id:'label-text', version:1, validate:s => typeof s === 'string' };");
  write('capabilities/normalize/capability.mjs', `import { text } from '../../shared/label.mjs';
    export default {id:'normalize',version:1,inputs:{text},outputs:{text},run:(_,inputs)=>({status:'ok',outputs:inputs})};`);
  const custom = path.join(root, 'custom.mjs');
  fs.writeFileSync(custom, `import { text } from './workflow-run/shared/label.mjs';
    import labels from './workflow-run/workflows/labels/workflow.mjs';
    export default async (core, api) => {
      const tool = await api.loadCapability('normalize');
      api.addWorkflow({...labels(api, tool), inputs:{text}});
      return core;
    };`);
  write('workflows/labels/nodes/format/steps/convert/step.mjs', `export default (api, tool) => api.defineStep({
    id:'convert',version:1,inputs:tool.inputs,outputs:tool.outputs,reply:tool.inputs.text,
    run:()=>({status:'wait',request:{recipient:'host',prompt:'ok'}}),
    resume:(_,data,text)=>({status:'ok',outputs:{text}}) });`);
  const runner = await loadRunner(root, custom);
  const state = await runner.start({workflowId:'labels',inputs:{text:'demo'}});
  assert.equal(state.status, 'waiting_host');
  write('capabilities/unused/capability.mjs', "throw new Error('unused');");
  const read = cli('flow', 'context', '--assembly', 'custom.mjs', '--id', state.id);
  assert.equal(read.status, 0, read.stderr);
  assert.equal(JSON.parse(read.stdout).pending.id, state.pending.id);
});

test('契约身份：独立能力执行前检查自身端口，列出入口时仍不执行模块', async t => {
  const { write, cli } = project(t);
  write('assembly.mjs', "export const standalone = ['count'];");
  write('capabilities/count/standalone.mjs', "export default {intent:'count',guide:'usage.md'};");
  write('capabilities/count/usage.md', '计数');
  write('capabilities/count/capability.mjs', `export default api => {
    const count = () => api.contract('tool-count', n => Number.isInteger(n));
    return {id:'count',version:1,inputs:{n:count()},outputs:{n:count()},run(){throw new Error('执行了错误实现')}};
  };`);
  write('input.json', '{"n":1}');
  assert.equal(JSON.parse(cli('tools').stdout)[0].id, 'count');
  const result = cli('tools', 'count', '--input', 'workflow-run/input.json');
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /outputs.n.*tool-count@1.*inputs.n/);
  assert.doesNotMatch(result.stderr, /执行了错误实现/);
});

test('未挂载节点：声明、显式注册和流程自动登记拒绝相同的内部错误，失败可重试', async t => {
  for (const [change, error] of [
    [{ unexpected: true }, /unexpected/], [{ on: 'node.enter' }, /事件|不支持字段 on/],
    [{ order: Infinity }, /调度/], [{ when: true }, /调度/], [{ onError: 'ignore' }, /调度/],
    [{ after: ['check'] }, /依赖环/], [{ after: ['bad.name'] }, /非法标识/],
    [{ uses: ['node.missing'] }, /未知共享能力/], [{ uses: ['core.a.b'] }, /core.a.b/],
    [{ guides: ['node.missing'] }, /guides/], [{ rules: ['node.missing'] }, /rules/],
    [{ use: { ...unit('verify'), inputs: { x: flag } }, from: { x: 'node.none' } }, /未知来源/],
    [{ use: { ...unit('verify'), inputs: { x: flag } }, from: { x: 'run.start.bad' } }, /未知来源/],
    [{ use: { ...unit('verify'), inputs: { x: contract('number', Number.isFinite) } },
      from: { x: 'check.pass' } }, /契约不匹配/],
  ]) {
    const { node, flow } = gate();
    Object.assign(node.steps[0], change);
    const editor = editAssembly({ workflows: [] });
    for (const attempt of [() => defineNode(node), () => editor.registerNode(node),
      () => editor.registerWorkflow(flow), () => editor.addWorkflow(flow)]) assert.throws(attempt, error);
    editor.registerWorkflow(gate().flow);
  }
  const { root, write } = project(t);
  write('assembly.mjs', `export default (core, api) => {
    api.registerNode({id:'sleeping',version:1,goal:'check',inputs:{},outputs:{},accept:()=>({pass:true}),
      steps:[{id:'s',unexpected:true,use:{id:'sleep',version:1,inputs:{},outputs:{},run(){}}}]});
    return core;
  };`);
  await assert.rejects(loadRunner(root, {validateAll:true}), /sleeping.s.*unexpected/);
});

test('未挂载节点：数据和 after 构成的内部环立即报错，钩子与上层能力留到装配解析', () => {
  const { node, core, flow } = gate();
  const editor = editAssembly({ workflows: [] });
  const check = node.steps[0];
  check.use.inputs = { x: flag };
  check.from = { x:'second.pass' };
  node.steps.push({ id:'second', use:unit('another'), after:['check'] });
  assert.throws(() => editor.registerNode(node), /依赖环/);
  check.from = { x:'log.pass' };
  check.after = ['log'];
  check.uses = ['workflow.report', 'core.audit', 'node.local'];
  editor.registerNode(node);
  assert.doesNotThrow(() => compileAssembly(core));
  assert.throws(() => compileAssembly({ ...core, workflows:[{ ...flow, hooks:[] }] }), /未知来源/);
  assert.throws(() => compileAssembly({ ...core, shared:[] }), /未知共享能力/);
});

test('能力指引：已授权用途、路径、内容、增删参与恢复，发布开关独立', async t => {
  const { root, home, file, write, cli } = project(t);
  fs.cpSync(path.join(repo, 'examples/extensions/workflow-run'), home, { recursive:true });
  write('workflows/labels/nodes/format/steps/convert/step.mjs', `export default (api, tool) => api.defineStep({
    id:'convert',version:1,inputs:tool.inputs,outputs:tool.outputs,reply:tool.inputs.text,
    run:()=>({status:'wait',request:{recipient:'host',prompt:'ok'}}),
    resume:(_,data,text)=>({status:'ok',outputs:{text}}) });`);
  const declaration = 'capabilities/normalize/standalone.mjs';
  const guide = 'capabilities/normalize/guides/usage.md';
  const original = fs.readFileSync(file(declaration), 'utf8');
  const body = fs.readFileSync(file(guide), 'utf8');
  const load = () => loadRunner(root, {workflowId:'labels'});
  const start = r => r.start({workflowId:'labels',inputs:{text:'demo'}});
  const runner = await load();
  const state = await start(runner);
  const { id, pending } = state;
  const requestId = pending.id;
  write(guide, body + 'changed');
  assert.throws(() => runner.context(id), /原装配/);
  const changed = await load();
  for (const action of [() => changed.call({id,requestId,name:'node.normalize',inputs:{text:'x'}}),
    () => changed.reply({id,requestId,reply:'YES'}), () => changed.continue({id}),
    () => changed.retry({id}), () => changed.reconcile({id})]) await assert.rejects(action, /原装配/);
  assert.deepEqual(changed.status(id), state);
  assert.equal((await start(changed)).status, 'waiting_host');
  assert.notEqual(cli('flow','context','--id',id).status, 0);
  write(guide, body);
  write('capabilities/normalize/guides/other.md', body);
  for (const spec of [original.replace('规范化标签','新用途'), original.replace('usage.md','other.md')]) {
    write(declaration, spec);
    assert.throws(() => runner.context(id), /原装配/);
    const changedRunner = await load();
    assert.throws(() => changedRunner.context(id), /原装配/);
  }
  write(declaration, original);
  write('assembly.mjs', fs.readFileSync(file('assembly.mjs'),'utf8').replace("['normalize']", '[]'));
  assert.equal((await load()).context(id).pending.id, requestId);
  fs.unlinkSync(file(declaration));
  const removed = await load();
  assert.throws(() => removed.context(id), /原装配/);
  const noGuide = await start(removed);
  write(declaration, original);
  const restored = await load();
  assert.throws(() => restored.context(noGuide.id), /原装配/);
  assert.equal((await restored.reply({id,requestId,reply:'YES'})).status, 'completed');
});

test('能力指引：按流程隔离三层授权和钩子，未授权的已挂载能力不影响恢复', async t => {
  const { root, write } = project(t);
  write('capabilities/tool/capability.mjs', "export default {id:'tool',version:1,inputs:{},outputs:{},run(){}};");
  write('capabilities/tool/standalone.mjs', "export default {intent:'tool',guide:'usage.md'};");
  write('capabilities/tool/usage.md', 'v1');
  write('assembly.mjs', `export default async (core, api) => {
    const use = await api.loadCapability('tool');
    const shared = [{id:'tool',use}];
    const wait = {id:'pause',version:1,inputs:{},outputs:{},reply:api.contract('confirm',Boolean),
      run:()=>({status:'wait',request:{recipient:'host',prompt:'ok'}}),resume:()=>({status:'ok',outputs:{}})};
    const hook = {id:'init',version:1,inputs:{},outputs:{},run:()=>({status:'ok',outputs:{}})};
    const workflows = ['global','local','private','startup','enter','idle'].map(id => {
      const name = {global:'core.tool',local:'workflow.tool',private:'node.tool'}[id];
      const hooks = ['startup','enter'].includes(id) ? [{id:'prepare',use:hook,
        on:id === 'startup' ? 'run.start' : 'node.enter',uses:['workflow.tool']}] : [];
      const node = {id:'unit-'+id,goal:'test',version:1,inputs:{},outputs:{},shared,
        steps:[{id:'pause',use:wait,uses:name ? [name] : []}],accept:()=>({pass:true})};
      return {id,entry:'A',inputs:{},shared,hooks,nodes:[{key:'A',use:node}],
        transitions:[{id:'finish',from:'A',to:'$end'}]};
    });
    return {workflows,shared};
  };`);
  const before = await loadRunner(root);
  const states = [];
  for (const { id } of before.definitions()) states.push(await before.start({workflowId:id}));
  write('capabilities/tool/usage.md', 'v2');
  const after = await loadRunner(root);
  assert.equal(states.length, 6);
  for (const state of states) {
    assert.equal(state.status, 'waiting_host');
    if (state.workflowId === 'idle') assert.equal(after.context(state.id).pending.id, state.pending.id);
    else assert.throws(() => after.context(state.id), /原装配/);
  }
});
