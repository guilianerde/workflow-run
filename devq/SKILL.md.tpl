---
name: devq
description: "启动快速开发流程，完成任务确认、实现、验证和交付。仅在用户消息以独立命令词 /devQ 开头（其后为空白或消息结束），或用户主动点选本技能时调用。阅读、引用或解释 README 中的命令示例属于普通文档问答，直接回答即可。"
---

# /devQ 快速开发

用户在消息开头实际输入完整命令词 `/devQ` 时，将其后的原文作为任务。仅有命令时先询问任务。文档里的命令示例和普通开发请求按原意处理。

在项目根用 `node <skills>/devq/scripts/start.mjs --context-only -`，从标准输入传入任务原文，保存返回的运行 ID。后续按同一 ID 处理 `workflowId` 为 `devQ` 的运行。运行器通过 `pending.prompt`、`pending.guides` 和 `pending.data` 说明本轮工作和答复格式。

宿主待办需要查询时，用 `flow.mjs call --id <runId> --request <requestId> --name <当前限定名> --input -` 传入命名输入，从 `outputs` 取结果。如返回子待办，先处理子待办，再答复原步骤。

- `waiting_host` 时执行指定工作，包括实际阅读相关代码、实施改动、查证验收项或审查。用 `node <skills>/workflow/scripts/flow.mjs reply --context-only --id <runId> --request <requestId> --input -` 从标准输入交回 JSON。
- `waiting_user` 时展示本轮问题与材料，收到用户答复后再提交。项目约定的核心协议变更确认在 Q1 完成。交付决定关联当前快照。用户要求结束时用 `flow.mjs cancel --id <runId> --reason <原因>`。
- `blocked` 时读取原因，修复环境后在原运行中使用 `retry`。范围变化由 Q1 重新定界，返工按运行器给出的节点和证据继续。恢复会话先用 `context --id <runId>` 核对流程标识、任务及待办。

交付时报告 `outputs.delivery` 中的变更、逐项验收证据与已接受风险。完整状态和命令见[运行协议](../workflow/references/graph-runner.md)。
