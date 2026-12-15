# workflow-run — 项目级 Agent Skills

为 Codex、Claude Code、豆包办公、Qwen Code 和 WorkBuddy 安装项目级 skills，覆盖开发、代码审查、只读查询和文档交付。开发、审查、文档生成与 Wiki 发布共用 V3 运行器。

## 全景架构

打开 [workflow-run 全景架构图](docs/architecture.html)，可以从全局组件关系看完整系统：

- 入口与 Skill 编排：`workflow` 路由，`dev`、`devQ`、`project-review` 和各查询 / 文档 Skill 的接入方式
- 开发流程图覆盖功能开发 F1–F8、缺陷修复 B1–B5 和快速开发 Q1–Q4。完整的七条流程见 [V3 接入规范](docs/protocol-v3.md)
- 核心运行器：装配校验、节点推进、步骤执行、验收与出口选择
- 共享能力与外部系统：DocNexus、数据库、CodeGraph、Nacos、Wiki，以及核心 / 流程 / 节点三级作用域
- 状态与证据：运行状态、代码快照、验证、审查、交付与版本化文档的流转

图中的组件可点击跳转到对应章节，悬停或用键盘聚焦会高亮上下游关系。

## 安装

需要 **Node.js >= 22.13** 与 npm。请在业务项目根目录执行安装命令，Windows 安装和升级使用管理员终端。

```bash
# 完整工作流每台机器先安装一次 DocNexus
npm install -g @rowansenne/docnexus@1

# Codex：非交互安装，暂不配置数据库
npx @rowansenne/workflow-run@latest --envs codex --yes --skip-db

# 交互选择环境、配置数据库，并接入 CodeGraph
npx @rowansenne/workflow-run@latest --with-codegraph
```

完整工作流在业务 Git 项目内绑定 `workflow-run/docnexus/`，并导入缺失的默认文档模板。安装后重新打开代理会话，通过 `/workflow profile` 填写项目画像，使用 `/workflow status` 检查状态。

快速开发可单独选装 `--skills devQ`，只带上 `devq` 技能和公共运行器。在有初始提交的 Git 项目里输入 `/devQ 修正订单列表的空状态文案` 即可开始。[独立安装与入口](docs/installation.md#单独安装-devq)

也可在 `--skills` 中按需选择 Nacos、数据库或代码图谱。仅安装查询工具时默认跳过 DocNexus，数据库连接可稍后配置。[查询工具安装与配置](docs/installation.md#单独安装查询能力和切换独立入口)

```bash
npx @rowansenne/workflow-run@latest --envs codex --skills "nacos-config,database-query,code-graph" --yes --skip-db
```

## 在代理里使用

以下输入放在代理对话中，分支、路径、连接名和页面 ID 按项目替换。

| Skill | 示例 |
| --- | --- |
| workflow | `/workflow resume` 继续流程；`/workflow view` 查看需求文档 |
| dev | `/dev 订单导出支持按渠道筛选`；`/dev --bug 导出订单时重复返回数据` |
| devq | `/devQ 修正订单列表的空状态文案，并验证空列表` |
| project-review | `用 project-review 审查当前分支相对 main 的改动` |
| code-graph | `用 code-graph 查看 OrderService.exportOrders 的调用入口` |
| database-query | `用 database-query 查询 test 连接：SELECT id, status FROM orders LIMIT 10` |
| nacos-config | `用 nacos-config 读取测试环境 order-test.yaml 中的 order.timeout` |
| create-tech-md-doc | `/create-tech-md-doc feature/order-export main` |
| create-release-md-doc | `/create-release-md-doc feature/order-export main` |
| md-to-wiki | `/md-to-wiki "技术方案.md" 123456`（需配置 wiki 和已有目标页面） |

- **功能开发（`/dev`，F1–F8）**：理解需求 → 核对业务场景 → 确认需求与方案 → 按需生成联调方案 → 实现 → 验证 → 审查 → 选择修复或交付。
- **缺陷修复（`/dev --bug`，B1–B5）**：复现故障并记录失败证据 → 定位根因和影响范围 → 修复 → 用原用例复验 → 审查并选择修复或交付。

- **快速开发（`/devQ`，Q1–Q4）** 明确任务 → 实现改动 → 逐项验证 → 审查与交付。范围变化回 Q1，修复回 Q2，保存同一个运行 ID。
- **独立正式审查（`project-review`，R1–R7）** 确定范围 → 建立需求对照 → 精读差异 → 检查清单 → 分析影响 → 复核 → 归档报告。单文件问答无需建运行。[审查启动与续接](workflow/references/graph-runner.md#独立正式审查)

用户显式选择要启动的流程。普通修改、测试和提交请求直接处理。会话中断后可用 `/workflow resume <运行ID>` 查看并处理保存的待办。

更多示例：[流程、模板与审查](docs/workflows.md#代理命令示例) · [数据库、CodeGraph、Nacos 与 wiki](docs/integrations.md)。

## 在终端运行流程

在已安装完整工作流的项目根目录，将 `{"source":{"text":"订单导出支持按渠道筛选"}}` 保存为 `request.json`，然后执行以下命令。缺陷修复将 `--workflow feature` 改为 `--workflow bug`，并在 `source.text` 中填写故障现象。

```bash
npx @rowansenne/workflow-run@latest flow definitions
npx @rowansenne/workflow-run@latest flow start --workflow feature --input request.json
npx @rowansenne/workflow-run@latest flow show --id "<运行ID>"
```

用启动命令返回的 `id` 替换 `<运行ID>`。运行状态和待办保存在 `workflow-run/runs/<运行ID>/state.json`。按 `pending` 返回的要求准备 JSON 答复，用 `flow reply` 提交。状态为 `running` 时用 `flow continue`，阻塞原因解决后用 `flow retry`。[运行协议与完整命令](workflow/references/graph-runner.md)

### 项目代码规范

在业务项目根执行 `npx @rowansenne/workflow-run standards infer` 只读查看已有编码习惯和检查工具。用 `standards init` 生成草稿，编辑后通过 `standards preview` 审阅，再用 `standards approve --confirm <摘要>` 锁定版本。已确认的规范可以在项目装配中注册，供开发与审查共用。[项目规范管理与接入](docs/project-standards.md) · [示例装配](examples/standards/workflow-run/assembly.mjs) · [启用代码风格检查](examples/code-style/workflow-run/assembly.mjs)

### 扩展流程和查询能力

[V3 核心接入规范](docs/protocol-v3.md) 已于 2026-12-13 正式冻结。使用 `npx @rowansenne/workflow-run validate` 校验接入。V3 要求可执行模块显式声明版本。升级前完成已有图运行，或保留原版本和装配用于续接。参见 [V3 接入规范](docs/protocol-v3.md) 和 [示例装配](examples/protocol-v3/workflow-run/assembly.mjs)。

[全局共享能力开发指引](docs/global-shared-capabilities.md)介绍作用域选择、步骤授权和发布前复核，附可运行的项目示例。

[四类模块接入示例](examples/extensions/workflow-run/assembly.mjs)涵盖新增流程、节点、步骤与项目自有能力。用 `flow definitions` 查看步骤绑定和授权。

[节点是流程复用的最小业务单元](docs/protocol-v3.md#模块边界)。项目可在 `workflow-run/assembly.mjs` 中调整流程、替换完整节点和连接出口。步骤、授权和验收由节点定义维护。公共定义升级对全部引用生效，局部定制创建新节点 ID。查询步骤可以按输入条件执行，将结果作为当轮诊断或验收的依据。[Nacos 节点示例](examples/query-tools/assembly.mjs) · [数据库与代码图谱示例](examples/query-tools/investigation.mjs)

查询能力通过 workflow 统一发现和调用。项目在 `workflow-run/assembly.mjs` 里具名导出 `standalone` 名称数组，默认空。用 `workflow-run tools` 查看已发布工具，`workflow-run tools nacos-config --input request.json` 调用。流程内按步骤的 `uses` 授权。[独立入口配置与迁移](docs/installation.md#单独安装查询能力和切换独立入口)

## 常用维护命令

以下命令在终端、业务项目根执行：

```bash
npx @rowansenne/workflow-run@latest upgrade                 # 升级 skills，保留用户配置
npx @rowansenne/workflow-run@latest doctor --offline        # 本地自检
npx @rowansenne/workflow-run@latest view --open             # 打开本地文档视图
npx @rowansenne/workflow-run@latest seed-templates --update # 补入模板并更新未定制的旧默认模板
```

团队共享 `.agents/skills/`、画像和流程产物；本机连接、凭据及 `profile.local.json` 不提交。更新 DocNexus 前阅读[项目绑定与迁移说明](docs/docnexus-integration-plan.md)。

全部子命令与安装参数见[安装与升级](docs/installation.md#子命令)，提交边界和模板定制见[团队指南](docs/team-guide.md)。

## 文档

[安装与升级](docs/installation.md) · [工作流与命令](docs/workflows.md) · [外部能力集成](docs/integrations.md) · [团队指南](docs/team-guide.md) · [维护与发布](docs/development.md) · [更新记录](CHANGELOG.md)

[全景架构图](docs/architecture.html) · [分步安装教程](docs/full-install.html)

架构演进：[整体开发目标](docs/workflow-control-roadmap.md) · [第一阶段方案](docs/workflow-core-phase-one.md) · [第一阶段实施报告](docs/workflow-core-phase-one-report.md) · [流程、节点、执行步骤与共享能力架构设计](docs/workflow-node-plugin-architecture.md) · [能力单元实施方案](docs/query-capability-unit-plan.md)
