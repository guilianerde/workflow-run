# 七条内置流程的共享能力盘点

## 项目可选的代码风格检查

[core.codeStyleCheck](../workflow/capabilities/code-style-check/capability.mjs) 由项目通过 [withCodeStyle](project-standards.md#5-在开发与审查中启用代码风格检查) 显式挂载，默认装配统计保持不变。启用全部四条流程时，F6、Q3、B4、R3 各增加一个已授权的自动检查步骤。前三者在原有验证完成后各增加一个证据核对步骤。七条流程共 80 个业务步骤，其中 21 个获授权，共 24 处授权。tech、release、wiki 不使用该能力。

## 默认装配与第二批只读能力

2026-12-15 按 `compileAssembly(builtins)` 的业务步骤和授权清单统计，7 条流程、38 个节点位置、73 个业务步骤。17 个步骤共获得 20 处授权，包含全局、流程和节点三级。全局共享能力共 6 项。下方保留首批试点与最初盘点（`3c8c8b4`）的历史数据。

| 新增挂载 | 唯一授权位置 | 输入和结果 |
| --- | --- | --- |
| [core.requirementLookup](../workflow/capabilities/requirement-lookup/capability.mjs) | R1.lookup、T0.prepare、L0.prepare | 接收 `branch`，返回 `binding`。唯一匹配时仅包含状态、分支、需求名、相对目录和基线。 |
| [core.wikiPageRead](../workflow/capabilities/wiki-page-read/capability.mjs) | F1.wiki | 按数字字符串 `pageId` 读取项目配置站点的正文、ID、标题、链接和版本。已有文字需求时跳过。 |
| [core.wikiPageInfo](../workflow/capabilities/wiki-page-info/capability.mjs) | W0.inspect | 同样按 `pageId` 查询，仅请求元信息，返回 ID、标题、链接和版本。 |

三项能力均只授权自动步骤，未独立发布。R1.scope 仍仅允许预览代码快照。F1.wikiHost 在缺少 REST 连接时接收宿主原文，W0.identify 在 MCP 通道只接收四个元信息字段。这两个待办都没有共享查询权限。上传、确认、归档和关联运行仍由原业务流程控制。F5 和 Q2 继续共用[开工基线与路径差异函数](../workflow/shared/evidence.mjs)，宿主不能自行替换比较基线。

### 处理异常与升级

- [需求归属](../workflow/lib/requirement-read.mjs)只检查当前项目。`matched` 表示唯一匹配，`unbound` 表示未绑定，`ambiguous` 表示同分支绑定多个需求。配置不可用、项目内存在无法确认分支的元数据（含缺失、损坏或分支列表无效）或命中记录的名称、基线格式无效时返回 `invalid`。后三种状态均阻止继续。先核对项目配置和各需求目录的 `meta.json`，再重试查询步骤。R1 回复及 R7、T4、L4 归档前从磁盘重新核对。原有管理命令的 `find()` 行为保留。
- [Wiki 身份检查](../workflow/shared/wiki-page.mjs)接受数字页面 ID 或含编号的完整 HTTP(S) 链接。配置站点后，链接须与站点同源且位于配置路径内。路径与查询参数中的页面编号须一致。REST 不跟随重定向，请配置最终站点地址。MCP 目标回执链接须含页面编号。沿用 Markdown 发布记录时也检查其中的站点与编号。需要改目标时显式提供新目标并重新确认。
- 升级前已启动的 feature、project-review、tech、release、wiki 运行应保留原装配续接，或在新装配重新启动。项目扩展请保留内置挂载。新增授权、损坏绑定、跨站链接、回执和宿主隔离可用 `node --test tests/test-shared-reads.mjs tests/test-upload.mjs` 复验。

## 首批试点

两项只读能力通过[内置装配](../workflow/assembly.mjs)挂载，不独立发布。七个步骤各新增一项授权。试点后 70 个业务步骤中有 12 个获得授权，共 15 处授权。使用项目装配时，若需增加全局能力，请保留内置挂载。覆盖整个 `core.shared` 会使依赖这些能力的步骤无法装配。

| 挂载名 | 授权位置 | 输入和结果 |
| --- | --- | --- |
| [core.templateRead](../workflow/capabilities/template-read/capability.mjs) | F4A.loadTemplate、T3.load、L3.load | 步骤固定传入已登记的 `skill` 与模板 `id`，返回 `template` 的来源、相对路径、正文与摘要。禁止文件路径和软链接重定向。F4A 保留原格式检查与输出，未选择生成时跳过。T4/L4 归档前直接[重新读取](../workflow/shared/template.mjs) |
| [core.codeSnapshot](../workflow/capabilities/code-snapshot/capability.mjs) | F5.snapshot、B3.snapshot、Q2.recordChange、R1.scope | `branch` 默认当前工作分支，`base` 默认 HEAD，可传 `exclude` 数组。返回 `snapshot`，包含分支、基线、提交、合并基点、范围、文件数与摘要，不含代码正文。R1 待办可预览，正式取证时按合并后的范围重新采集 |

仅 R1.scope 的宿主待办新增可见能力。其他六处由步骤内部调用。开启试点前的六条相关流程如已有运行，请保留原装配续接。wiki 无新增授权。代码验证、审查归档和交付前的实时核对继续使用当前工作区。

### 试点验收记录

2026-12-14，macOS arm64。Node.js 24.21.0 全量 421 项，420 通过、0 失败、1 项 Windows 专属测试跳过。协议专项 54 项通过。Node.js 22.13.0 协议和试点专项共 57 项通过。内置装配、三个示例项目和内置 ID 索引均通过。与冻结标签 `baseline/workflow-v3-2026-12-14` 比对，核心目录和接入规范无变化。

运行记录验证了七处步骤调用。覆盖未授权待办、缺模板重试、跳过联调、起草后改模板、未跟踪文件、排除范围、错分支和 R1 预览后代码变化。复验入口为 `npm test`，其中 `tests/test-shared-pilots.mjs` 覆盖授权清单和能力边界。

## 试点前盘点

**建议先提取已登记模板读取，再验证工作区快照查询。** 两者都有独立的查询结果，可以按步骤授权。对于命令执行、写入和正式归档，先保留现有实现。共用一段代码与允许宿主独立发起该操作是两个决策。

## 基线装配

用 [SDK](../workflow/core/index.mjs) 的 `compileAssembly(builtins)` 统计每个节点执行计划中没有 `on` 的步骤，逐项核对 `services`。不含项目定制、[查询工具示例](../examples/query-tools/investigation.mjs)和运行时调用次数。下表的数字依次表示节点位置、业务步骤、获得能力授权的步骤。

| 流程 | 数量 | 当前授权 | 值得复用的操作 | 业务节点保留的判断 |
| --- | --- | --- | --- | --- |
| [feature](../workflow/workflows/feature/workflow.mjs) | 9 / 25 / 2 | F1 understand 用 core.knowledge、node.glossary，rules 用 workflow.reviewRules | F1 读 Wiki，F4A 读模板，F5 识别新增改动，F6 采集检查结果 | 需求与方案确认、联调对象和场景、无改动理由、逐项验收、交付风险 |
| [bug](../workflow/workflows/bug/workflow.mjs) | 5 / 11 / 0 | 无 | B1/B4 检查结果，B3 代码快照 | 故障是否复现、根因、原断言与复验是否一致、是否返工 |
| [devQ](../workflow/workflows/devQ/workflow.mjs) | 4 / 8 / 0 | 无 | 启动基线、Q2 改动路径、Q3 检查结果 | 任务单和范围、越界后重新定范围、环境与实现失败的区分、Q4 交付决定 |
| [project-review](../workflow/workflows/project-review/workflow.mjs) | 7 / 8 / 1 | R2 understand 用 workflow.knowledge | R1 范围快照、需求绑定查询、R7 归档实现 | 审查深度与排除项、覆盖和发现复核、报告与结构化证据一致性 |
| [tech](../workflow/workflows/tech/workflow.mjs) | 5 / 6 / 1 | T2 collect 用 workflow.knowledge、workflow.documentSources | T0 提交范围、T2 取材、T3 模板读取、T4 归档实现 | 需求来源和缺失原因、技术事实取舍、技术方案自检和发布条件 |
| [release](../workflow/workflows/release/workflow.mjs) | 5 / 6 / 1 | L2 collect 同 T2 | L0 提交范围、L2 取材、L3 模板读取、L4 归档实现 | 技术方案指定、自动关联或跳过、上线风险与发布前依据复核 |
| [wiki](../workflow/workflows/wiki/workflow.mjs) | 3 / 6 / 0 | 无 | W0 查询目标页信息、校验站点和页面身份 | 源文档归属、转换、覆盖确认、上传、回执和本地写回 |
| 合计 | 38 / 70 / 5 | 8 处授权 | | |

38 个位置对应 38 个节点 ID，70 个业务步骤使用 69 个实现 ID。F5 和 B3 共用 `change.snapshot`。不同 ID 的定义也在共用工厂和函数，例如 [tech 与 release 的流程工厂](../workflow/shared/document-flow.mjs)。目前没有发现应当直接合并的完整节点。若将来输入、验收、返工和发布责任完全一致，再复用同一节点 ID。

## 哪些操作值得按步骤授权

以下名称为候选，不是现有 API。全局挂载只提供候选，使用仍需 `uses`，建议默认不独立发布。若步骤仅需在内部完成计算，优先调用已有公共函数。

| 优先顺序 | 建议边界 | 依据与限制 |
| --- | --- | --- |
| 1. 已登记模板读取 | 按模板用途查找已登记的模板，返回来源、相对路径、正文和摘要。仅授权 F4A.loadTemplate、T3.load、L3.load | [联调方案](../workflow/workflows/feature/nodes/integration-plan/node.mjs)与[方案文档](../workflow/shared/document-flow.mjs)都执行解析、读取、摘要计算。沿用[现有模板登记](../workflow/scripts/resolve.mjs)，不接受任意文件路径。若各步骤只能读取自己的模板，按用途绑定不同能力实例，避免开放全部模板。联调格式、生成条件与发布时复核留在原步骤 |
| 2. 工作区快照查询 | 以目标分支、基线和排除范围为输入，返回提交、合并基点、文件数和摘要。先对照 F5、B3、Q2、R1 | [工作区快照](../workflow/lib/code-snapshot.mjs)包含未提交文件。R1 需要保留审查范围。T0/L0 只比较两个提交，不能直接替换。开工前后路径差异继续用[基线函数](../workflow/shared/evidence.mjs)，由节点判定无改动或越界 |
| 后续候选：需求绑定查询 | 按分支读取需求标识和目录，供 R1、T0、L0 使用 | 现有 [find](../workflow/lib/requirement-read.mjs) 已可复用。若不需要宿主单独查询，保持函数即可。W0 按文件反查后关联运行，包含写入，不合并 |
| 后续候选：Wiki 只读查询 | 共用站点与页面身份核对，按用途区分正文和元信息 | [F1](../workflow/workflows/feature/nodes/requirement-intake/node.mjs)需要原文、来源和版本，[W0](../workflow/workflows/wiki/nodes/target/node.mjs)只需目标页元信息。优先共用[校验函数](../workflow/shared/wiki-page.mjs)，避免为查标题授权正文或上传 |

## 已经复用，保留当前层级

- **知识检索**。[全局装配](../workflow/assembly.mjs)仅挂载 `core.knowledge`，默认采用 dev 的知识范围。[知识能力工厂](../workflow/capabilities/knowledge/capability.mjs)还为审查、技术方案和上线方案分别绑定 Skill。直接合并会改变查询分类。F1 的词义查询和需求评审规则目前没有第二个使用方。
- **文档取材**。T2/L2 已复用 [document-sources](../workflow/capabilities/document-sources/capability.mjs)。[取材适配器](../workflow/integrations/document-sources.mjs)识别特定流程、位置、需求和分支，维持流程级授权。若未来提供通用产物查询，先分开产物定位和业务来源选择。
- **启动检查**。[五条流程](../workflow/shared/preflight.mjs)要求 DocNexus，feature 还采集开工基线。devQ 单独采集工作区，wiki 在 W0 核对目标。启动依赖由各自钩子决定。bug 虽有启动依赖，但没有步骤授权知识查询，后续可单独核对该依赖的业务必要性。
- **命令检查和代码规范**。[检查函数](../workflow/shared/modules.mjs)已供 F6、B1、B4、Q3 使用。B1 期待观察到原故障，B4 要求同一断言恢复，Q3 要区分环境失败。维持受控调用，不把任意命令执行开放给宿主。若以后需要单独运行检查，优先按项目已确认的检查项 ID 调用。[项目规范](project-standards.md)继续决定哪些检查必须执行。
- **验收和审查**。F6 与 Q3 共用覆盖契约和判定函数，F7、B5、R4 共用[审查任务构造](../workflow/shared/review.mjs)。失败后补证、修复、重新划定范围等由节点决定，返工路线归流程。
- **文件写入与发布**。F3、F4、F4A、F8、B5 共用运行内文档写入。R7、T4、L4 共用[正式归档](../workflow/shared/archive.mjs)，附带需求绑定、版本和中断恢复。W2 是[外部发布](../workflow/workflows/wiki/nodes/publish/node.mjs)，还需用户确认及回执核对。三者不能用一个通用写文件操作替代。

## 试点验收场景

1. 先只试模板读取。对比 F4A、T3、L3 迁移前后的正文、来源、路径与摘要，保留原公开输出。验证未登记模板、缺失文件、越界路径、未经授权步骤和跳过联调场景。
2. 验证在起草后替换模板，T4/L4 仍能发现变化。运行器[会复用已完成的子调用](../workflow/core/runtime/operations.mjs)，发布前须重新读取当下版本。R7 的代码快照及 W2 的目标页版本也须在执行写入时核对。
3. 对照快照查询的工作区、未跟踪文件、排除项、开工前已有改动及分支变化。核验新增授权是否会让[宿主调用](../workflow/core/runtime/runner.mjs)获得超出步骤所需的权限。若调用者仅需要内部辅助逻辑，保留函数实现。
