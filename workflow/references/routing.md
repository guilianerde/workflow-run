# 能力地图

只列出项目已安装的入口和 `resolve.mjs tools` 实际返回的独立工具。无具体任务时再按[状态指引](status.md)展示当前项目状态。请求已明确时直接交给对应入口。缺少目标 Skill 时给出 `npx @rowansenne/workflow-run --skills <名称>` 补装命令。

| 用户意图 | 入口 |
| --- | --- |
| 实际调用 `/dev`、`$dev` 或明确要求完整开发流程 | `dev`，缺陷修复使用 `/dev --bug` |
| 消息以独立命令词 `/devQ` 开头或点选快速开发 | `devq` |
| 审代码、审分支、合并前检查 | `project-review` |
| 从分支差异生成技术方案 | `create-tech-md-doc`，可带 `--prd` |
| 从分支差异生成上线方案 | `create-release-md-doc`，可带 `--tech` |
| 将本地 Markdown 发布到已有 Wiki 页面 | `md-to-wiki`，按配置校验和上传确认执行 |
| 记住或查找项目约定 | 已接入的 DocNexus 入口，写入须经授权 |

普通请求、文档示例和分支绑定不触发开发流程。开发交付后的文档生成、发布或知识沉淀按用户请求分别处理。只有用户要求继续已授权的运行时才恢复，禁止代答用户决定。

## 本地报告与视图

在项目根用 `node <skills>/workflow/scripts/<脚本>` 执行对应命令。

- `/workflow report` 使用 `report.mjs [--since YYYY-MM-DD]`。原样展示 Markdown，简要指出有依据的修复率、未验证项或沉淀情况。
- `/workflow view` 使用 `view.mjs` 生成按需求浏览的本地静态页面。返回路径，用户要求打开时加 `--open`。产物更新后重新生成。
- PR / MR 描述使用 `pr-desc.mjs [--branch <分支>] [--base <基线>]` 汇总本分支产物或提交记录。生成描述不创建 PR，创建与推送分别取得授权。普通提交请求无需生成描述。

## 终端命令

本 skill 给出的 `node …`、`git …` 命令在 bash、zsh、PowerShell 里写法一样，原样运行即可。构建 / 测试因环境跑不起来（找不到 java、依赖拉不下来）时，用 `node <skills>/workflow/scripts/resolve.mjs env --check` 核对画像里的开发环境配置（`toolchain`）在本机是否存在，把 `resolved` 与 `current` 给用户看。需要自己写其他终端命令时，先看本机的系统和终端：`node <skills>/workflow/scripts/resolve.mjs env`（安装时记录，一次对话查一次就够；`resolve.mjs profile` / `status` 的输出里也带着 `env`）。按输出的 `os`、`shell`、`note` 写命令，不要再用 `uname`、`$PSVersionTable`、`ver` 之类去探测。
