import { createRequire } from 'node:module';
import { defineHook, defineStep, defineGuide } from './core/api.mjs';
import wikiPageInfo from './capabilities/wiki-page-info/capability.mjs';
import wikiPageRead from './capabilities/wiki-page-read/capability.mjs';
import requirementLookup from './capabilities/requirement-lookup/capability.mjs';
import templateRead from './capabilities/template-read/capability.mjs';
import codeSnapshot from './capabilities/code-snapshot/capability.mjs';
import queryKnowledge from './capabilities/knowledge/capability.mjs';
import { ok } from './shared/modules.mjs';

const load = createRequire(import.meta.url);
export const builtinEntries = Object.freeze({
  feature: 'feature', bug: 'bug', devQ: 'devQ', 'project-review': 'projectReview',
  tech: 'tech', release: 'release', wiki: 'wiki',
});
export const styleVariant = id => load(`./workflows/${id}/workflow.mjs`).withStyle;
function readWorkflow(id) {
  if (!Object.hasOwn(builtinEntries, id)) throw new Error('未知流程 ' + id + '，可用：' + Object.keys(builtinEntries).join(', '));
  const flow = load(`./workflows/${id}/workflow.mjs`)[builtinEntries[id]];
  if (flow?.id !== id) throw new Error(id + ' 目录与流程 ID 不一致');
  return flow;
}

export const builtinCore = Object.freeze({
  protocol: 3, version: 3,
  guides: Object.freeze([defineGuide({ id: 'implementation', version: 1, source: 'builtin', file: 'implementation.md' })]),
  shared: Object.freeze([
    Object.freeze({ id: 'knowledge', use: queryKnowledge }),
    Object.freeze({ id: 'templateRead', use: templateRead }),
    Object.freeze({ id: 'codeSnapshot', use: codeSnapshot }),
    Object.freeze({ id: 'requirementLookup', use: requirementLookup }),
    Object.freeze({ id: 'wikiPageInfo', use: wikiPageInfo }),
    Object.freeze({ id: 'wikiPageRead', use: wikiPageRead }),
  ]),
  hooks: Object.freeze([
    defineHook({ id: 'entryLog', on: 'node.enter', order: 0,
      use: defineStep({ id: 'node.log-entry', version: 1, inputs: {}, outputs: {}, idempotent: true, run: () => ok({}) }) }),
  ]),
});

// 内置定义只读。没有项目改写时，按运行选择单一内置流程。
export const builtins = Object.freeze({ ...builtinCore, get workflows() { return Object.freeze(Object.keys(builtinEntries).map(readWorkflow)); } });
