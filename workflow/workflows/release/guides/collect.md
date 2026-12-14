### Step 2 — 采集 diff 并抽取事实

可按需读 `<skills>/workflow/references/document-sources.md`。优先读查询返回的 `delivery.md` 和 `requirement.md`，用交付配置、SQL、未验证项及需求 AC 制定发布和回归清单；需要核对遗留风险、覆盖缺口时读 `review.md`，需要了解已落地的发布顺序、兼容或迁移约束时读 `plan.md`。

按 `<skills>/create-release-md-doc/references/diff-collection.md` 用三点 `<main>...<dev>` 分层采集本次变更。技术方案（`--tech` 或自动关联）提供候选事实，按本次 diff 和相关代码逐项核对；无法核实的写「待补充」。有 `prd_context` 时做 PRD 对齐校验。


读 `workflow/profile.json`：发布平台、Region、配置中心、定时任务注解、是否需要数据评审都取自这里；未配置的写「待填写」，**不要沿用其他项目的取值**。
用 `flow.mjs call` 调用 `workflow.knowledge`，输入 `{"query":"本次变更的模块和主题"}`，查看以往上线方案沉淀的风险、回滚要点与技术方案沉淀；相关的在文档对应章节引用 `workflow-run/docnexus/library/<path>`（见 `<skills>/workflow/references/docnexus.md`「按分类参考知识库」）。
