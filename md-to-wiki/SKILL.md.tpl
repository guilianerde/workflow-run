---
name: md-to-wiki
description: "将本地 Markdown 转换为 Confluence XHTML，校验或经用户确认发布到已有 Wiki 页面。用户调用 /md-to-wiki，或明确要求将 Markdown 文件发布、上传、同步到 Wiki 或 Confluence 时使用。阅读或总结远程页面属于文档问答。"
---

# MD to Wiki

**开工能力**：先运行 `node <skills>/workflow/scripts/resolve.mjs status`，按 `<skills>/workflow/references/capabilities.md` 选择本轮能力与模板；同一项目链路复用已有快照，失败统一按该规则处理。

把本地 Markdown 转成 Confluence Storage Format（严格 XHTML），校验后写入**已有**的 wiki 页面。

## GATE — 未配置则禁止启动（最高优先级）

执行任何步骤前，先读本 skill 目录下的 `wiki-config.json`：

- 文件缺失、`enabled` 不是 `true`、或 `wiki.base_url` 为空 → **立即停止**，回复：
  `wiki 连接未配置：重跑 workflow-run 补配，或填写 <skill目录>/wiki-config.json（enabled: true，并填 base_url / api_token）。`
  不做转换、不上传、不调用任何 wiki API。

## Command Format

```
/md-to-wiki <mdPath> [pageId|url] [--title <title>] [--banner <bannerMdPath>] [--no-banner] [--validate-only]
```

| 参数 | 说明 |
|---|---|
| `<mdPath>` | 本地 Markdown 路径（必填） |
| `[pageId\|url]` | 纯数字 pageId，或含 `pageId=` 的 URL（用 `[?&]pageId=(\d+)` 提取）。文档发布过时可省略：用文档里的发布记录（见 Step 0） |
| `--title` | 更新后的页面标题；不传保留原标题 |
| `--banner` | 顶部 info 宏的内容来源（小 md 片段）；不传且没有 `--no-banner` 时，把正文第一个 `>` 引用块移到顶部 info 宏 |
| `--no-banner` | 不加顶部 info 宏 |
| `--validate-only` | 只转换并校验，不上传 |

不适用：目标不是 Confluence；目标页面不存在（本 skill 只更新已有页面，创建页面需用户另行授权）。

## 运行

只校验时直接执行 `node <skillDir>/scripts/md-to-wiki.mjs <mdPath> workflow-run/tmp/md-to-wiki/<唯一名称>.html [--banner <路径>] [--no-banner]`，报告 XML 校验结果后结束。

发布时在项目根运行 `node <skills>/workflow/scripts/flow.mjs start --context-only --workflow wiki --input -`，输入 `{"mdPath":"技术方案.md","pageId":"123","channel":"rest"}`。使用 Wiki MCP 时传 `channel:"mcp"`。可选 `title`、`banner`、`noBanner` 对应上述参数。已有页面记录可以省略 pageId。

按当前 `pending.prompt`、`pending.guides` 和 `pending.data` 处理待办。用户待办展示目标标题、链接、当前版本和覆盖范围，收到本人答复后才提交。使用 `flow.mjs reply --context-only --id <运行ID> --request <待办ID> --input -` 交回 JSON。中断时先用 `flow.mjs context --id <运行ID>` 核实状态，外部结果不明时先核对页面和版本。完成后交付 `outputs.receipt`，用户拒绝时说明已取消发布。

## Red Flags — STOP

- GATE 未通过；markdown 文件不存在；pageId 解析不出且文档没有发布记录
- wiki 未连接，或 REST 返回 401 / 403；目标页面不存在或无权限
- XML 良构校验失败
- 用户没有确认覆盖目标页面

## 参考

- `references/upload.md`：通道 A / B 的调用细节与验证
- `references/troubleshooting.md`：转换脚本说明、XHTML 规则、校验命令、常见错误

典型串联：`create-tech-md-doc` / `create-release-md-doc` 生成 `workflow-run/docs/requirements/<需求名>/<项目名>/` 下的 md → 本 skill 发布。
