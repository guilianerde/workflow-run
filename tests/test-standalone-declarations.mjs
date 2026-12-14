import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { projectCapabilities, publishedTools } from '../workflow/lib/capability-units.mjs';
import { loadRunner } from '../workflow/core/index.mjs';

test('结构声明、项目发布和调用契约在同一进程重新装配时生效', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'standalone-contract-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const base = path.join(root, '.agents/skills');
  const sample = path.join(base, 'sample');
  fs.mkdirSync(sample, { recursive: true });
  const install = (dir, id) => {
    fs.writeFileSync(path.join(dir, 'skill.json'), JSON.stringify({ name: path.basename(dir), capability: { module: 'capability.mjs' } }));
    fs.writeFileSync(path.join(dir, 'capability.mjs'), `
      const text = {id:'text',version:1,validate: x => typeof x === 'string'};
      export default {id:${JSON.stringify(id)},version:1,inputs:{value:text},outputs:{value:text},run(ctx,x){return {status:'ok',outputs:x}}};`);
  };
  install(sample, 'echo');
  fs.writeFileSync(path.join(sample, 'guide.md'), '返回输入');
  const guide = { intent: '回声', guide: 'guide.md' };
  const declare = spec => fs.writeFileSync(path.join(sample, 'standalone.mjs'), 'export default ' + JSON.stringify(spec));
  const file = path.join(root, 'workflow-run/assembly.mjs');
  fs.mkdirSync(path.dirname(file));
  const publish = spec => fs.writeFileSync(file, 'export const standalone = ' + JSON.stringify(spec));
  const read = () => projectCapabilities(root, { base });
  assert.deepEqual(await publishedTools(root), []);
  publish(['sample']);
  await assert.rejects(() => loadRunner(root), /缺少 standalone.mjs/);
  for (const [spec, error] of [[null, /standalone.mjs/], [{ ...guide, intent: '' }, /intent/],
    [{ ...guide, guide: '../outside' }, /guide/], [{ ...guide, supported: true }, /standalone.mjs/]]) {
    declare(spec);
    await assert.rejects(read, error);
    await assert.rejects(() => loadRunner(root), error);
  }
  declare(guide);
  for (const [spec, error] of [[{}, /名称数组/], [['sample', 'sample'], /重复发布/], [['missing'], /未安装/]]) {
    publish(spec);
    await assert.rejects(read, error);
  }
  publish(['sample']);
  assert.equal((await publishedTools(root, {id:'sample'})).instructions, '返回输入');
  await assert.rejects(() => publishedTools(root, {id:'sample', inputs:{value:0}}), /不符合/);
  assert.deepEqual(await publishedTools(root, {id:'sample', inputs:{value:'x'}}), {value:'x'});
  publish([]);
  await assert.rejects(() => publishedTools(root, {id:'sample', inputs:{value:'x'}}), /没有公开/);
  const other = path.join(base, 'other');
  fs.mkdirSync(other);
  install(other, 'echo');
  await assert.rejects(read, /标识重复/);
  fs.writeFileSync(path.join(other, 'capability.mjs'), 'export default {id:"other",run(){},inputs:{x:{}},outputs:{}}');
  await assert.rejects(read, /无效契约/);
  install(other, 'other');
  fs.appendFileSync(path.join(other, 'capability.mjs'), 'export const standalone = {supported:false};');
  await assert.rejects(read, /迁移到 standalone.mjs/);
});
