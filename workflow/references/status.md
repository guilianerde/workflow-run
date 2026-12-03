# `/workflow status` 输出

独立工具目录来自 `resolve.mjs tools`（亦即 `status.standalone`）。列表仅包含目标安装环境公开的能力单元。用 `resolve.mjs tools <单元名>` 按需取得调用指引。

先运行 `node <skills>/workflow/scripts/flow.mjs list` 查看项目中的代码流程，再用 `show --id <运行id>` 查看本轮节点、实际挂载顺序、等待对象及最近一次转移。启动与答复命令见[运行协议](graph-runner.md)。以下分支阶段和需求产物视图也适用于旧运行。

复用开工时 `resolve.mjs status` 的输出，并运行 `node <skills>/workflow/scripts/artifacts.mjs`（当前分支的产物进度），`artifacts.mjs` 的 `execution` 给出当前运行、历史、阶段、已完成步骤、waiting_for、reason 和完成时间；没有运行时说明暂无可恢复状态，不根据文档齐全推断已完成。前者按 capabilities.md 读取本轮能力快照，展示 ready / blockers，再展示画像、wiki 配置、DocNexus（含缺失模板）、代码图谱、数据库连接（只给连接名、driver、是否只读，不含凭据），再据此填写下表。wiki MCP 脚本探测不到，需你自己看当前环境有没有 wiki 相关工具。

```
# Workflow 状态

| 能力 | 状态 | 说明 / 如何启用 |
|---|---|---|
| 项目画像 | ✅ / ⚠️ 部分字段为空 | <空字段>；运行 /workflow profile |
| wiki | ✅ / ❌ | 填写 md-to-wiki/wiki-config.json 或接入 wiki MCP |
| DocNexus（必装） | ✅ / ❌ 阻塞 | 缺失运行 npx @rowansenne/workflow-run 修复；缺模板按 templates.md；无默认模板降级 |
| 数据库 | ✅ / ❌ | 重跑 `npx @rowansenne/workflow-run` 补配 |
| 代码图谱 | ✅ / ⚠️ 已装未建索引 / ❌ | 重跑 npx @rowansenne/workflow-run 并加 --with-codegraph；已装 codegraph 但没有 .codegraph/ 时提示用户自己运行 codegraph init |

## 当前分支 <分支>
运行：<id / 暂无记录> ｜ 状态：<进行中 / 等待用户 / 受阻 / 已完成 / 已取消> ｜ 当前阶段：<stage>
已完成步骤：<steps 中 completed 的名称> ｜ 完成时间：<completed_at / —>
等待 / 阻塞：<waiting_for / reason / 无>
产物收尾：<pending_finalization 的种类与恢复命令 / 无> ｜ 代码证据：<freshness / 暂未记录>
| 环节 | 产物 | wiki |
|---|---|---|
| 方案 / 交付说明 / 审查报告 / 技术方案 / 上线方案 | <path 或「—」> | <pageId vN 或「未发布」> |

下一步：<artifacts.mjs 的 next>

想看这套工作流的效果（审查发现与修复率、需求澄清、沉淀与复用）：/workflow report
```

探测只读文件、只看命令是否存在，**不输出任何凭据内容**（密码、token 一律不回显）。
