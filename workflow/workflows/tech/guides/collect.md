### Step 2 — 分层采集 diff 并抽取事实

先核对当前待办的 `sources`。按需读 `<skills>/workflow/references/document-sources.md`，查询同需求、同分支已完成 dev 的产物版本。默认读返回的 `requirement.md`、`delivery.md`、`plan.md`；需要核对遗留风险、覆盖缺口时读 `review.md`，需要追溯需求文档未展开的已确认业务决策时读 `clarification.md`。

按 `<skills>/create-tech-md-doc/references/diff-collection.md` 执行：用三点 `<main>...<dev>`，先 `--name-only` 分层列文件，再读具体 diff；实现事实以 diff 和相关代码为准，无法核实的写「待补充」。有 `prd_context` 时做 PRD 对齐校验（同见 `<skills>/create-tech-md-doc/references/prd.md`）。

CodeGraph 是可选增强；未安装时用 diff 精读和代码搜索完成影响面分析，属于正常降级，不记为跳过 Step 2。确有未完成的分析才记录跳过项与原因。


读 `workflow/profile.json`：发布平台、Region、配置中心、定时任务注解、是否需要数据评审都取自这里；未配置的写「待填写」，**不要沿用其他项目的取值**。
用 `flow.mjs call` 调用 `workflow.knowledge`，输入 `{"query":"本次变更的模块和主题"}`，查看以往技术方案沉淀的决策与约定、相关开发沉淀；相关的在文档对应章节引用 `workflow-run/docnexus/library/<path>`（见 `<skills>/workflow/references/docnexus.md`「按分类参考知识库」）。
