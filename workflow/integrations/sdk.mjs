// 同步 SDK 接收显式声明，和项目装配一样保留已注册身份，禁止复制后改写。
import path from 'node:path';
import { checkSources } from '../core/validation/layout.mjs';
import { builtins } from '../assembly.mjs';
import { definitions } from '../core/registry/identity.mjs';
import { createRunner as runner } from '../core/runtime/runner.mjs';
import { compileAssembly as compile, copyDeclarations } from '../core/assembly/index.mjs';
import { editAssembly as edit } from '../core/assembly/edit.mjs';

const edited = new WeakMap();
function registered(core) {
  const registry = edited.get(core) ?? definitions();
  // 只保留内置模块 ID。未加入本次装配的流程不占用数据契约身份。
  registry.reserve(builtins);
  registry.check(copyDeclarations(core));
  return registry;
}

export function editAssembly(core) {
  const registry = registered(core);
  edited.set(core, registry);
  return edit(core, registry);
}

export function compileAssembly(core, options) {
  registered(core);
  checkSources(path.resolve(options?.root ?? process.cwd(), 'workflow-run'));
  return compile(core, options);
}

export function createRunner(options) {
  registered(options.core);
  checkSources(path.resolve(options.root ?? process.cwd(), 'workflow-run'));
  return runner(options);
}
