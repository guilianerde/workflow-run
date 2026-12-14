import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { builtins, createRunner } from '../workflow/core/index.mjs';
import { codeSnapshot, hash } from '../workflow/lib/code-snapshot.mjs';
import { flowFixture, BRANCH } from './helpers/run-flow.mjs';

test('两个全局试点仅授权指定的七个步骤，其他待办无法调用', async t => {
  const { root } = flowFixture(t);
  const runner = createRunner({ root, core: builtins });
  const grants = name => runner.definitions().flatMap(f => f.nodes.flatMap(n =>
    n.plan.filter(s => s.uses.includes(name)).map(s => n.key + '.' + s.id)));
  assert.deepEqual(grants('core.templateRead'), ['F4A.loadTemplate', 'T3.load', 'L3.load']);
  assert.deepEqual(grants('core.codeSnapshot'), ['F5.snapshot', 'B3.snapshot', 'Q2.recordChange', 'R1.scope']);
  const { id, pending } = await runner.start({ workflowId:'devQ', inputs:{source:{text:'调整订单'}} });
  for (const name of ['core.templateRead','core.codeSnapshot']) {
    await assert.rejects(runner.call({ id, requestId:pending.id, name, inputs:{} }), /不可见/);
  }
});

test('全局快照与原生工作区快照一致，区分未跟踪和排除文件，拒绝错分支', async t => {
  const { root } = flowFixture(t);
  const tool = builtins.shared.find(m => m.id === 'codeSnapshot').use;
  const read = async scope => (await tool.run({ root }, { branch:BRANCH, ...scope })).outputs.snapshot;
  const before = await read({});
  assert.deepEqual(before, codeSnapshot(root, {branch:BRANCH, scope:{base:'HEAD'}}));
  const scope = {base:'main', exclude:['generated/**']};
  const review = await read(scope);
  assert.deepEqual(review, codeSnapshot(root, {branch:BRANCH, scope}));
  fs.mkdirSync(path.join(root,'generated'));
  fs.writeFileSync(path.join(root,'generated/file'), 'new');
  assert.deepEqual(await read(scope), review);
  assert.notEqual((await read({})).digest, before.digest);
  fs.writeFileSync(path.join(root,'app.js'), 'changed');
  assert.notEqual((await read(scope)).digest, review.digest);
  await assert.rejects(async () => tool.run({root}, {branch:'main'}), /实际工作分支/);
  assert.equal(tool.inputs.base.contract.validate('--help'), false);
});

test('模板读取仅允许已登记模板，拒绝路径、未登记项及越界链接', async t => {
  const { root } = flowFixture(t);
  const tool = builtins.shared.find(m => m.id === 'templateRead').use;
  const skill = 'dev', id = 'integration-plan-template.md';
  const dir = path.join(root, 'workflow-run/docnexus/library/templates', skill);
  fs.mkdirSync(dir, {recursive:true});
  const bin = path.join(root,'.docnexus/node_modules/.bin');
  fs.mkdirSync(bin, {recursive:true});
  fs.writeFileSync(path.join(bin, process.platform === 'win32' ? 'docnexus.cmd' : 'docnexus'), '');
  fs.writeFileSync(path.join(root,'.docnexus/project.json'), JSON.stringify({format_version:7,output_dir:'workflow-run'}));
  const text = '# 订单模板';
  fs.writeFileSync(path.join(dir,id),text);
  const read = name => tool.run({root}, {skill,id:name});
  assert.equal(tool.inputs.id.validate('../template.md'), false);
  assert.equal(tool.inputs.skill.validate('../dev'), false);
  await assert.rejects(read('unknown.md'), /没有登记/);
  const result = await read(id);
  assert.deepEqual(result.outputs.template, {path:'workflow-run/docnexus/library/templates/dev/'+id,source:'docnexus',text,digest:hash(text)});
  if (process.platform !== 'win32') {
    fs.unlinkSync(path.join(dir,id));
    fs.symlinkSync(path.join(root,'app.js'),path.join(dir,id));
    await assert.rejects(read(id), /越界/);
  }
});
