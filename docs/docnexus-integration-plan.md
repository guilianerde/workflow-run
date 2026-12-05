# DocNexus 项目绑定与迁移

本项目支持 DocNexus 1.x 全局 CLI，验证基线为 `@rowansenne/docnexus@1.0.1`、Node 22.13+。**每个业务项目的知识库固定在 `workflow-run/docnexus/`**。以下两种 Git 托管方式共用这个目录、同一套模板和查询入口。

| 项目选择 | 绑定 | 知识与模板的版本管理 |
| --- | --- | --- |
| 随业务 Git 提交（新项目默认） | `--use-host-git` | 业务 Git 跟踪 `workflow-run/docnexus/`。 |
| 项目有独立知识仓库 | `--git-remote <知识仓库地址>` | 同一位置是独立克隆。上游保护外层 Git 的忽略规则，`docnexus sync` 会提交并推送，按项目授权执行。 |

## 安装和登记

每台机器安装一次全局 CLI。在业务 Git 项目根运行完整安装，安装器为新项目登记固定目录，链接所选宿主，补齐缺失的模板。

```sh
npm install -g @rowansenne/docnexus@1
npx @rowansenne/workflow-run --envs codex --yes --skip-db
```

需要指定团队项目 ID 或独立知识仓库时，在安装 workflow-run 前选择以下一条命令。`orders` 是示例 ID，独立仓库的远端由团队提供。

```sh
docnexus init --name orders --knowledge-dir workflow-run/docnexus --use-host-git --agent none
```

```sh
docnexus init --name orders --knowledge-dir workflow-run/docnexus --git-remote <知识仓库地址> --agent none
```

业务仓库提交绑定文件 `.docnexus.json`。每台机器的登记表默认为 `~/.docnexus/projects.json`。新机器克隆项目后按原 ID、原 Git 模式和固定目录登记，再运行 workflow-run。已有本机登记时，`docnexus init --name orders --bind --agent none` 只适用于登记位置和 Git 归属都匹配的工作区。同一 ID 已指向另一个检出目录时，先核对本机登记，避免读到另一个项目的数据。

`workflow-run init` 和 `upgrade --with-docnexus` 处理项目接入。更新全局程序时单独执行上述 npm 命令。仅安装 `devQ`、Nacos、数据库或代码图谱时，可直接使用各自的工具。

## 运行与宿主入口

- `docnexus --project-root . --json status` 提供项目 ID、Git 模式和实际目录。适配器校验业务根、知识库、文档库和内部目录。绑定缺失、指向外部、与本地标记冲突或本机尚未登记时，错误会随预检或工具命令返回。
- 全局模式下，文档位于 `workflow-run/docnexus/library/`，草稿、索引和事务数据在 `workflow-run/docnexus/.docnexus/`。模板入库使用 CLI 返回的草稿文件位置。`knowledge.mjs` 和文档引用使用项目相对路径，F4A 根据用户选择读取联调模板并记录内容摘要。
- 全局官方 Skills 来自 `docnexus skills sync` 返回的目录。项目为选中的 Claude、Codex/豆包、Qwen、WorkBuddy 建立入口。`uninstall` 清理本工具管理的入口与说明段，保留既有官方入口、全局 CLI、项目绑定与知识。
- `docs-repo` 管理 `workflow-run/` 中的需求产物。需要同时使用独立文档仓库和独立知识仓库时，**先在业务根登记独立知识仓库，再接入文档仓库**。文档仓库须给 `docnexus/` 留出位置，安装器将它加入该文档仓库的 Git 排除规则。上游拒绝从业务根向已经属于另一个 Git 仓库的目录首次登记。全局 `host` 项目转换外层文档仓库会改变知识的 Git 归属，安装器会提示先迁移。已有本地 format 7 的团队文档仓库可继续使用。

## 已有 format 7 项目

`.docnexus/project.json` 中 `format_version=7` 且 `output_dir=workflow-run` 的项目继续使用项目内 CLI。已有锁文件的新机器可执行 `npm ci --prefix ./.docnexus` 恢复运行依赖，并用该本地 CLI 的 `init --output-dir workflow-run --agent none` 恢复 Skills。显式设置 `DOCNEXUS_PKG` 可从指定离线包初始化本地模式。安装或升级遇到布局冲突时，保留原有文件并报告位置。

团队决定切至全局模式后，按以下顺序操作。

1. 在业务根记录旧库的文档数量、记录 ID、团队模板的内容哈希和未完成草稿。备份整个 `workflow-run/docnexus/`、根下的 `.docnexus/`（含草稿、配置和依赖清单）及旧宿主入口。确认备份可读后，将旧的 `.docnexus/project.json` 移到备份处，保存旧库的 Git 历史。
2. **随业务 Git 管理**时，使用上面的 `--use-host-git` 命令原地登记已有知识目录。该目录需属于业务 Git，且无独立 `.git`。**使用独立知识仓库**时，先将已备份的旧目录移开，让上游把指定远端克隆到同一个 `workflow-run/docnexus/`。逐项核对并恢复旧库的 `library/`、`records/`、`impacts/` 与 `categories.md`。远端已有同名记录时先解决内容归属。未完成草稿在原环境或备份中保留，按原内容重新预览后处理。
3. 运行 `docnexus index sync`、`docnexus doctor --json` 和 `docnexus status`。核对项目 ID、Git 模式和目录，对照旧记录 ID、文档数量及定制模板哈希，并实际召回一篇已知知识。
4. 运行 `npx @rowansenne/workflow-run upgrade --with-docnexus` 刷新入口和缺失模板，再运行 `npx @rowansenne/workflow-run doctor --offline`。保留备份至业务验收完成。提交或推送知识按团队原有授权执行。
5. 若需回退，保存迁移后新增的内容，移开新的业务绑定，恢复之前备份的本地标记、知识目录和入口，再执行本地模式的自检。保留独立仓库和本机登记供核对。
