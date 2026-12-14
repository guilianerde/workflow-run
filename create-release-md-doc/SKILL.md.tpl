---
name: create-release-md-doc
description: "根据 Git 分支差异、可选 PRD 和技术方案生成 Markdown 上线方案，涵盖部署顺序、配置变更、验证和回滚。用户调用 /create-release-md-doc、明确要求编写发布或部署方案，或要求根据样例创建和调整上线方案模板时使用。"
---

# Create Release MD Doc

**开工能力**：先运行 `node <skills>/workflow/scripts/resolve.mjs status`，按 `<skills>/workflow/references/capabilities.md` 选择本轮能力与模板；同一项目链路复用已有快照，失败统一按该规则处理。

对比开发分支与主分支的 diff，按项目自己的上线方案模板生成 Markdown。模板不随 skills 提供：第一次使用时请用户给一份团队现有的上线方案作样例来创建（按工作流模板指引）。技术方案回答「怎么开发」，上线方案回答「怎么上线」。

## Command Format

```
/create-release-md-doc <devBranch> <mainBranch> [--prd <pageId|url>] [--tech <path>]
```

- 两个分支都必填；用户只给一个时问另一个，不要默认 `master`。`--prd` / `--tech` 不能替代分支参数。
- `<mainBranch>` 用户没给但 `workflow/profile.json` 有 `main_branch` 时，可提出用它作为基线并请用户确认。
- `--tech <path>`：显式指定技术方案 Markdown，复用经核对的接口表 / 服务表 / DDL / 表名。没传时按 Step 2 查找同需求、同分支的技术方案，有匹配项就在引用中标注「自动关联」。用户说不用就跳过技术方案；dev 产物仍独立查询。
- `--prd`：Confluence PRD 的 pageId 或 URL，依赖 wiki 连接。

## 运行

核对开发分支与基线，按 `<skills>/workflow/references/requirements.md` 确认需求名并绑定开发分支。只维护模板时按 `<skills>/workflow/references/templates.md` 操作。

在项目根运行 `node <skills>/workflow/scripts/flow.mjs start --context-only --workflow release --input -`。输入 `{"branch":"开发分支","base":"基线分支"}`，可选 `prd` 为页面地址或编号字符串，可选 `tech` 为技术方案路径。用户明确不用技术方案时传 `tech:false`，省略时自动查找。

只执行本步的 `pending.prompt` 和 `pending.guides`，按 `pending.data` 核对依据。使用 `flow.mjs reply --context-only --id <运行ID> --request <待办ID> --input -` 交回 JSON。查询仅使用本步获准的能力。已有运行用 `flow.mjs context --id <运行ID>` 续接。缺少模板时按模板指引取得用户确认并补齐，用 `flow.mjs retry --context-only --id <运行ID>` 恢复。

完成后读取 `outputs.artifact`，按[交付指引](references/delivery.md)展示文档。对外发布和知识写入分别取得授权。

## Red Flags — STOP

- 不在 git 仓库；dev 分支不存在
- 只给了一个分支，或只给了 `--prd` / `--tech`
- 单层 diff > 500 个文件且无法再过滤 → 请用户缩小范围
- 正在编造灰度 / 回滚策略而没有标「待人工确认」
