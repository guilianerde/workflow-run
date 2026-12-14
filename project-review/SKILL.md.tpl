---
name: project-review
description: "Review source code (any language; Java/Spring, Go, TypeScript, Python, etc.) for bugs, correctness, missing fields, null-safety, concurrency, exception handling, resource leaks and security issues (style only when asked). Use when the user asks to review code, review a branch/PR/MR against another branch (e.g. compare `main`), check a class/method/entity for missing fields or bugs, compare two classes to see whether a converter/mapper (DTO ↔ VO ↔ Entity, BeanUtils/MapStruct) drops or mismaps fields, verify changes before merge, or wants a structured code audit with an actionable findings report. Trigger phrases: 帮我审代码 / 审这个分支 / 这个类这段代码有没有问题 / 还缺哪些字段 / 是不是漏字段了 / 对照一下两个类 / 转换方法漏没漏字段 / review this branch / compare with main / code review / 影响面分析. Reports findings only and does not change code unless asked. Not for implementing or fixing (dev), reviewing the wording of a document, or generating tech/release docs."
---

# Code Review

只审查用户指定的范围，引用真实文件、行号和触发条件。未经要求不改业务代码。独立审查复用 `resolve.mjs status` 的环境快照，依赖缺失按[能力探测](../workflow/references/capabilities.md)处理。普通分析与草稿默认放在 `workflow-run/other/`，用户指定路径优先。

- 单文件、小改动或只要对话结论时，按需读[审查方法](references/review-method.md)和[复核规则](references/verification.md)。直接给出发现和未覆盖范围，不绑定需求、不创建运行。
- 已在开发流程内时，使用当前 F7 或 B5 的待办和答复格式。收到旧版审查交接包时读[交接约定](references/reporting.md)。两种情况都不另开审查运行。
- 独立正式报告使用下述代码流程。仅恢复旧需求中的 `kind=review` 运行时读[旧运行说明](references/reporting.md)。

## 独立正式审查

在目标工作分支按[需求归档规则](../workflow/references/requirements.md)核对并绑定需求。在项目根执行 `node <skills>/workflow/scripts/flow.mjs start --context-only --workflow project-review --input -`，传入 `{"task":"用户原始审查请求"}`。恢复时用 `flow.mjs context --id <runId>`。

按 `pending.prompt`、`pending.guides` 和 `pending.data` 执行。查询仅用 `pending.capabilities` 列出的限定名，用 `flow.mjs call --id <runId> --request <requestId> --name <限定名> --input -` 传入命名输入。缺少依据时标明未核实。涉及用户选择时先取得本人答复。用 `flow.mjs reply --context-only --id <runId> --request <requestId> --input -` 交回本步 JSON，受阻或中断按[运行协议](../workflow/references/graph-runner.md)恢复。

完成后向用户完整交付 `outputs.report.path` 中的报告，说明未覆盖项及旧版归档位置。按[报告交付后续](references/reporting.md)第 8、9 步处理可选沉淀和运行反馈，写入知识库前须取得授权。
