---
name: dev
description: "Explicitly requested dev workflow for feature development or bug fixing, from requirements and planning through implementation, verification, review and delivery. Invoke only when the user issues /dev or $dev, explicitly asks to start/use the dev skill or the full development workflow (按 dev 流程 / 启动完整开发工作流), or explicitly resumes a previously authorized dev run. Ordinary analysis, questions, code edits, refactors, bug fixes, tests, Git commits/pushes, or mentions and quoted examples of dev do not authorize this workflow. Do the requested ordinary task directly without starting dev."
---

# Dev

把需求或缺陷按用户明确选择的流程推进到可交付。`/dev <需求 | PRD>` 为功能开发，`/dev --bug <现象>` 为缺陷修复；`$dev` 或明确要求「按 dev 流程」「启动完整开发工作流」同样可进入。
新运行使用已安装的代码运行器。宿主执行运行器发来的具体待办，运行器选择下一节点。

## 触发边界（先于所有流程步骤）

- **仅显式进入**：用户实际调用 `/dev` / `$dev`、点选 dev skill，或明确要求使用 dev / 完整开发工作流。讨论 dev、引用文档或命令示例、改写本 skill 的规则，都不是启动指令。
- **普通任务直接处理**：分析代码、解释问题、提供建议、实现 / 修改 / 修复 / 重构、运行测试、代码提交 / 推送等请求本身不触发 dev；不因任务复杂、文件多、涉及配置或分支已有需求绑定而升级为 dev。不要为这些任务主动询问是否开启 dev。
- **未获流程授权时**：即使本文件已被自动加载，也只处理当前普通任务，不运行 dev 的开工探测、需求命名、bind / start / save / finalize，不生成 requirement / plan / review / delivery 或流程反馈。其他被用户明确要求的独立 skill 按其规则执行。
- **已启动流程的续接**：同一任务此前已获 dev 授权，可按保存阶段继续，不要求每条消息重复 `/dev`；用户只问分析、只要求提交代码或指定当前独立操作时，仅处理该请求，不重启流程、重做前置步骤或自行推进阶段。新会话仅发现旧运行或旧产物，不等于恢复授权；用户明确要求继续该 dev 运行时才恢复。

## 启动或续接代码流程

已获授权的新任务使用 `node <skills>/workflow/scripts/flow.mjs start --context-only --workflow feature --input -`，缺陷使用 `--workflow bug`。标准输入传 `{"source":{"text":"用户的原始需求"}}` 或带 `wikiUrl` 的来源。将返回的运行 ID 用于后续命令。

续接已授权的代码流程时，用 `flow.mjs list` 找到运行，再用 `flow.mjs context --id <runId>` 取得当前待办。仅在恢复原需求 `meta.json` 中的旧运行，或此前已获同意的旧快速通道时，读取[历史运行指引](references/legacy-runs.md)。

按 `pending.recipient` 处理当前的 `pending.prompt`、`pending.guides` 和 `pending.data`。宿主待办按契约执行。用户待办先展示本轮材料，取得用户本人答复。用 `flow.mjs reply --context-only --id <runId> --request <requestId> --input -` 提交答复。`running` 用 `flow.mjs continue --context-only --id <runId>` 推进，`blocked` 时按 `reason` 处理。

宿主待办需要查询时，按需读取 `pending.capabilities` 中对应能力的指引，用 `flow.mjs call --id <runId> --request <requestId> --name <当前限定名> --input -` 提交命名输入，从 `outputs` 取结果。出现子待办时，先处理子待办，再答复原步骤。命令和恢复细节见[代码流程运行协议](../workflow/references/graph-runner.md)。

## 执行边界

- 不直接写库、不改凭据文件；SQL 只生成脚本。安装新依赖、提交、推送、改写历史、删除分支、发布或写入知识库须有用户授权。
- 不改无关代码；现有代码结论引用真实文件和行号，测试没跑不能说通过。
- 普通聊天的辅助文件默认放 `workflow-run/other/`，不绑定需求、不登记运行；源码、已有文件和用户指定路径沿用原规则。
