// 内置模块与外部装配使用相同的公开声明接口。
export { defineNode } from './contracts/node.mjs';
export { contract, defineCore, defineWorkflow, defineStep, defineCapability,
  defineRule, defineGuide, defineHook, defineStandalone, incoming } from './contracts/index.mjs';
