## 独立正式报告

依据 `findings` 与 `comparison.uncovered` 写正文，保持各项复核状态和覆盖范围一致。将非空 `requiredEvidence` 原样附在正文末尾，不能放进注释或代码块。

新审查由 `flow.mjs` 保存每轮待办。R7 按下文 Output Template 生成草稿，使用入口所属 Skill 的 report.md 模板，按 `<skills>/workflow/references/templates.md` 解析。元信息填本轮实际分支、深度和审查方式，DocNexus 先写「未询问」。用 `node <skills>/workflow/scripts/lint-doc.mjs <草稿> --skill project-review --facts` 核对事实，未确认事项单列。向运行器提交 `{"text":"完整报告 Markdown"}`。运行器核对快照和覆盖记录，按需求归档并返回路径。不要手工创建另一份审查运行或重复 finalize。交付后按第 8、9 步处理。

## Output Template

按 `<skills>/workflow/references/templates.md`「文档模板的两部分」读取报告模板。遵守要求区，只用内容区生成正文。无标记的模板沿用旧格式，边界有误时先修复。报告结构以模板为准，包括元信息（审查范围、对比分支、审查方式、参考产物、DocNexus）、结论摘要、与上次审查对比（复审时）、严重问题（带触发条件与复核列）、一般问题、优化建议、需求对照（有方案时）、配置清单（如有）、影响面、未覆盖与待确认。某一节没有内容写「无」，不要删标题。

> 灵活模式：单文件 / 小改动只在对话里回复时，可以直接列 findings，不必套完整模板；但每个结论必须指向真实文件+行号并引用代码，不得用"应该/大概"下结论，CRITICAL / HIGH 按用户选择复核。落盘的报告一律用模板。
