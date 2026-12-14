# 交付与后续

交付路径和摘要，列出引用的开发产物与版本。previous 非空时展示旧版归档位置。独立文档仓库的提交提示按 requirements.md 处理。

### Step 5 — 后续（都需要用户同意）

- 发布到 wiki：`/md-to-wiki <文档路径> [pageId]`（发布过的文档有发布记录，可省略 pageId）。
- 模板回写：用户对生成的文档做了结构性调整（新增 / 删除 / 重排章节、改表格列）时，问要不要同步回模板：按 `<skills>/workflow/references/templates.md`「模板随知识库更新」提议同步回模板。
- 要上线：`/create-release-md-doc <dev> <main> --tech <文档路径>` 复用本文档的事实。
- 沉淀到 DocNexus：列出值得长期记住的决策、约定、配置 / 依赖变化、风险，**有值得记的才询问用户**，没有就跳过；同意后按 DocNexus 入口 skill `docnexus` 的 capture 流程写入，分类用 `node <skills>/workflow/scripts/resolve.mjs category create-tech-md-doc` 的结果作为调用方显式分类封存（见 `<skills>/workflow/references/docnexus.md`「写入 DocNexus 的分类」），并回报 `workflow-run/docnexus/library/<path>`。只沉淀确认过的事实，不沉淀「待补充」「待人工确认」的推断。
