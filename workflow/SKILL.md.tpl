---
name: workflow
description: "处理 /workflow 命令、项目画像、集成状态、PR/MR 描述、工作流效果报告、按需求浏览本地工作流产物和工作流模板。通过项目已发布的工具查询数据库、远程配置，或追踪具体代码改动、符号、消息主题的调用方及影响范围。外部 Wiki 或 Confluence 页面摘要、普通架构分析、README 示例解释、代码修改、测试和 Git 操作由当前会话直接处理。仅当用户实际调用 /dev 或 $dev、明确要求完整开发流程或续接已授权的 dev 运行时，才路由到 dev。"
---

# Workflow

先识别用户要做的事。普通分析、外部页面摘要、命令示例解释、代码修改、测试和 Git 操作直接处理，不做流程探测、绑定或启动。仅在实际调用 `/dev`、`$dev` 或明确要求完整开发流程时转交 `dev`。已有文档或运行记录不能代替用户授权。

在项目根运行 `node <skills>/workflow/scripts/<脚本>`。只读取本次请求对应的指引。

| 请求 | 操作 |
| --- | --- |
| `/workflow` 未给具体任务 | 按[能力地图](references/routing.md)展示已安装入口及状态 |
| `/workflow status` | 按[状态](references/status.md)展示环境和运行进度 |
| `/workflow resume [运行id]` | 用 `flow.mjs list` 和 `flow.mjs context --id <运行id>` 核对目标，按[当前待办](references/graph-runner.md)续接。旧需求运行才读[旧运行说明](references/runs.md) |
| `/workflow profile` | 按[项目画像](references/profile.md)维护项目事实，不写凭据 |
| `/workflow template` | 按[模板指引](references/templates.md)起草、校验，用户确认后写入 |
| `/workflow report`、`/workflow view`、PR 或 MR 描述 | 读[本地报告与视图](references/routing.md#本地报告与视图) |
| 独立查询 | 用 `resolve.mjs tools` 列出项目已发布的工具，只取目标工具的 `tools <单元名>` 指引，按命名输入用 `tools <单元名> --input <JSON文件或->` 调用 |
| 审查、生成技术或上线方案、发布 Wiki 等 | 按[能力地图](references/routing.md)进入对应 Skill |

状态、画像和文档操作复用 `resolve.mjs status` 快照，依赖缺失按[能力探测](references/capabilities.md)处理。流程内只用当前 `pending.capabilities`，待用户决定时先取得本人答复。已完成运行只展示结果。提交、推送、创建 PR、发布和写入知识库须有对应授权。

普通聊天的辅助文件默认放 `workflow-run/other/`，源码、已有文件和用户指定路径沿用原位置。正式文档按[需求归档规则](references/requirements.md)处理。
