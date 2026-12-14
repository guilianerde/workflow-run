# 代码流程运行协议

内置流程包括 feature、bug、devQ、project-review、tech、release 和 wiki。项目根目录可直接使用 `workflow-run flow`，已安装的 Skill 使用 `node <skills>/workflow/scripts/flow.mjs` 调用同一个运行器。

原有的 `run.mjs start --workflow <id>`、图运行的 `run.mjs show --id <runId>` 和 `reply`、`continue` 也接入同一运行器。已有检查点调用方可以继续使用原来的 `--kind`、`--size` 和需求索引。

```sh
workflow-run flow definitions
workflow-run flow start --context-only --workflow feature --input request.json
workflow-run flow list
workflow-run flow context --id <runId>
workflow-run flow call --id <runId> --request <requestId> --name node.nacos --input query.json
workflow-run flow reply --context-only --id <runId> --request <requestId> --input reply.json
workflow-run flow continue --context-only --id <runId>
workflow-run flow retry --context-only --id <runId> --step <stepId>
workflow-run flow reconcile --context-only --id <runId> --operation <operationId> --input receipt.json
workflow-run flow link --id <runId> --name <需求名>
workflow-run flow cancel --id <runId> --reason "用户取消"
```

`--input -` 从标准输入读 JSON。`request.json` 可写成 `{"source":{"text":"按编号查询订单"},"check":["npm","test"]}`，也可以提供 `source.wikiUrl`。检查命令以程序和参数组成的数组传入，在项目根实际执行。缺少命令时运行器向用户请求。功能验证需要 Git 工作区。缺陷流程先记录复现用例并观察失败，修复后用同一命令复验。

宿主续接使用 `context`，推进命令加 `--context-only`。需要排查完整运行历史时使用 `show --id <runId>`。每个运行有唯一的 `id`。`workflow-run/runs/<id>/state.json` 记录输入、装配版本、访问轮次、步骤实际顺序、共享调用、待办、所选出口和最终输出。运行在第一个钩子或节点执行前落盘。公开文档使用带摘要的路径，文件和版本可从节点输出找到。确定需求名后，`link` 在该需求的 `meta.json` 中登记运行引用。旧需求运行继续使用原来的 [runs.md](runs.md) 协议。

| 当前状态 | 宿主动作 |
| --- | --- |
| `waiting_host` | 按 `pending.prompt` 读取 `pending.data`，执行这项工作，将符合 `pending.contract` 的 JSON 值交回原 `requestId`。字符串答复也是 JSON 字符串 |
| `waiting_user` | 向用户展示当前版本的文档、测试命令或交付选项，取得实际答复后提交 |
| `running` | 使用 `continue` 继续就绪工作。长循环在转移边界交还控制权 |
| `blocked` | 查看 `reason` 和本轮调用记录。修复原因后用 `retry`。可指定要重新取得结果的步骤，或用 `--input` 修订由流程入口直接传入的节点字段 |
| `completed`、`cancelled` | 查看输出和历史记录。重复送达的同一回执仅确认已处理的结果 |

运行器自己检查答复契约、版本和轮次。需要并发控制的写命令可以附 `--expect-revision`。同一待办提交相同答复可以安全重试。`run.start` 每次运行一次，等待后恢复沿用原 `visitId`，循环或返工重入创建新 `visitId`。外部写入声明 `writes: true`，完成后禁止通过重试重复提交。外部操作取得 `context.operationId`，可声明 `idempotent: true` 或提供 `recover` 核对中断前的副作用。结果不明确的操作会停下并报告其标识。

核对外部回执后，可通过 `reconcile` 仅对这一笔状态为 `uncertain` 的操作提交 `{"evidence":"实际回执引用","outputs":{...}}`。人工复现的缺陷在 B1 用例中声明 `method: "manual"`，B1 和 B4 均向用户收取当轮代码版本对应的观察及证据引用。

## V3 待办与规则

V3 运行使用显式端口。修订入口字段会同步当前节点的所有同源绑定并使相关证据失效。若启动或已完成的节点依赖该字段，先按流程返工或重新启动。用 `flow definitions` 查看每个节点的 `plan`、数据来源与授权。历史运行只能用原运行器和装配续接。

项目装配保存后先运行 `workflow-run validate`。当前节点的执行步骤通过 `pending.guides` 返回本步所需的名称、版本和正文，通过 `pending.rules` 返回适用规则及已取得的结论。按当前 `pending.prompt` 和 `pending.data` 执行。调用权限以 `pending.capabilities` 为准，已发布的独立工具另由项目目录管理。

遇到 `pending.contract = "rule-evidence"`，逐项核实 kind 为 agent 的规则。回复以限定名为键，例如 `{"workflow.coverage":{"pass":true,"evidence":"tests/order.mjs 第 12 行覆盖空输入"}}`。记录可核实依据，缺失时补齐，未通过时返回 false 和具体原因。修复后在原运行中 retry。规则待办与业务待办使用各自的 requestId。用户决定仍由本人作出。

## 功能开发和缺陷修复的证据

- F2 跨批次合并场景与来源。F3 展示需求正文和完整的 `criteria`，默认采用 F1 的验收项。修改验收项时在起草回复中同时返回新的非空且不重复的 `criteria` 数组。
- F5 对比开工前已有改动。没有新变化时，向用户单独核对是否无需改动。仅在用户确认后提交 `{"confirmed":true,"reason":"已有实现符合需求的依据"}`。否则提交 `{"confirmed":false}`，再用 `retry --step implement` 重新实施。F5 和 F8 会核对已批准的需求与方案摘要，变化后回到 F3 或 F4。
- F6 回归和适用的联调检查完成后，按 `verifyCriteria` 返回数组。例如 `[{"criterion":"退款中可见","result":"passed","evidence":"订单回放记录 T-12 显示退款中"}]`。逐条使用已确认的原文，每项恰好一条。失败回到 F5，缺项或未验证留在当前待办，交付说明包含逐项依据。
- 命令式缺陷复现需要 B1 的 `identify` 和 B4 的 `assertion` 核对同一用例。按本轮输出确认断言实际执行，提交 `{"kind":"target","reproductionId":"order-1","file":"orders.test.js","assertion":"assert.equal(total, 2)","evidence":"本次断言的实际观察"}`。内联命令用 `<inline>`。环境故障或无效用例分别提交 `kind` 为 `environment` 或 `invalid` 的对象，写明 `evidence`。修复环境后重试原命令步骤，不能将缺少脚本当作业务故障。人工复现继续使用用户观察与引用。

## 技术方案、上线方案与 Wiki

用 `flow start --context-only --workflow <流程> --input -` 创建运行。每步均用同一运行 ID 续接。

| 流程 | 启动输入 | 步骤与产物 |
| --- | --- | --- |
| tech | `{"branch":"feature/order","base":"main","prd":"123"}` | T0 核对分支与需求，T1 读取可选 PRD，T2 核对事实，T3 读模板和起草，T4 自动归档 tech-doc.md |
| release | `{"branch":"feature/order","base":"main","tech":"技术方案.md"}` | L0–L4 复用文档流程，支持可选 prd 和 tech。归档 release-doc.md |
| wiki | `{"mdPath":"技术方案.md","pageId":"123","channel":"rest"}` | W0 取得当前页面，W1 转换校验，W2 由用户确认，发布并核对下一版本，写回源文档 |

文档流程先按目标分支绑定需求。T1、L1 的 PRD 回复只能包含 `summary` 或 `skipped` 其中一种。可用时保留 `version` 字符串。T2、L2 的 `sources` 来自只读能力 `workflow.documentSources`，可再通过 `flow call` 查询该能力或 `workflow.knowledge`。L0 的 `tech` 可为指定路径、明确跳过的 `false`，省略则查找同需求同分支的技术方案。L4 检查所选版本，变更后回 L0 重新取材。模板缺失时按团队模板流程补齐并重试。提交或模板发生变化会回到首节点重新核对。发布后向用户交付 `outputs.artifact.path`，已有历史文件时提供 previous 路径。

W0 查页与写入需求关联分步执行。W2 检查站点、页面、标题和下一版本，待办包含 `readOnly:true` 时只能读回核对并更正回执，禁止重新上传。

Wiki 的 channel 可选 rest 或 mcp，后者由宿主读取页面、执行已授权的上传并返回页面回执。已有发布记录可省略 pageId。用户拒绝时返回 `outputs.receipt.declined`。遇到外部写入结果不明时先读回页面并核对版本与正文，再按操作标识 reconcile。单独校验 Markdown 仍使用转换脚本，见 md-to-wiki 入口。

## 独立正式审查

安装 `project-review`，在实际工作分支绑定需求后，用 `flow start --workflow project-review --context-only --input -` 传入 `{"task":"审查当前分支相对 main 的改动"}`。以同一个图运行 ID 查询、答复和续接。对话审查、开发运行内的 F7 和 B5 不另开此流程。

| 节点 | 当前工作和答复 |
| --- | --- |
| R1 | 确认工作区基线与深度，返回 `{"base":"main","exclude":[],"depth":"标准"}`。可用 `core.codeSnapshot` 预览当前分支的摘要，输入可选的 `branch`、`base` 和 `exclude`。预览不替代答复。收到答复后运行器合并画像排除项，重新采集代码快照并固定文件范围。 |
| R2 | 根据改动查阅约定与需求，返回依据摘要字符串。仅此步默认授权 `workflow.knowledge`，输入 `{"query":"改动主题"}`。 |
| R3 | 按分批计划精读差异。返回 `{summary,reviewed,uncovered}`，每个应审路径须登记且只登记一次。 |
| R4 | 按适用清单检查，回复 `{blockers,notes}` 字符串数组，运行器为每项阻塞问题生成稳定编号。 |
| R5 | 核对实际受影响的调用方，返回影响面与证据字符串。 |
| R6 | 按 `review.candidates` 逐项复核。保留编号，确认或待确认项提供定位和摘要，排除项提交 `{id,verification:"excluded",reason}`。没有候选和新发现时可返回 `[]`。 |
| R7 | 把非空的 `requiredEvidence` 原样放到报告末尾并提交 `{"text":"报告正文"}`。代码或基线变化时回 R1。成功后读取 `outputs.report`，交付正式报告。 |

图运行负责进度。R7 发布时按 `context.flowId` 关联需求中的归档记录，复用现有交接、模板校验与 finalize。遇到其他未结束的独立审查时先核对该记录，禁止挪用。草稿不合格时重试 `draft`。正式报告写入中断时，`retry` 用已保存的草稿和原操作标识恢复 `publish`，若此时快照已变则保留原收尾待办，先核对再决定恢复或中止。已有的旧审查按 [runs.md](runs.md) 续接。

## 功能开发 F4A 联调方案

F4 确认并保存实施方案后进入 F4A。运行器按以下顺序处理，F5 从本轮 F4 取得实施方案，并在已生成联调方案时取得 `integrationPlan` 文件引用。

| 步骤 | 输入与回执 |
| --- | --- |
| `assessImpact` | 根据已确认的 F4 正文、F3 需求及实际接口和调用方返回 `{basis,changes:[{interface,change,audiences}]}`。运行器为本轮清单依次分配 `C1`、`C2` 等编号。纯内部变更用空数组和判断依据。仍需用户澄清时返回 `{question}`，用户以字符串答复后在原轮次继续。 |
| `askGeneration` | 有对接影响时向用户展示变化和对接方。用户选本次跳过时返回 `{"choice":"skip"}`。生成用 `{"choice":"generate","audiences":["前端"]}`，选全部时可省略 `audiences`。 |
| `loadTemplate` | 确认生成后读取 DocNexus 中的 `dev/integration-plan-template.md`。缺失时保留用户选择，按提示补导入后在原运行执行 `retry`。 |
| `draftPlan` | 根据团队模板编写 Markdown。以 `{text,scenarios:[{audience,changeIds,action,expected}]}` 交回场景，操作和预期取自正文。正文列出接口或事件原名。每个所选对接方的每项变更至少关联一个场景，例如履约系统的一次回放可覆盖 `["C1","C2"]`。旧格式省略 `changeIds` 时，仅在该方恰有一项变更时自动关联。 |
| `savePlan` | 记录 `not_applicable`、`declined` 或 `generated`。生成时记录文件、F4 方案与模板版本，保存所选的变更和编号为 `S1`、`S2` 等的场景。向用户展示 `artifact.path`。 |

评估或起草时发现 F4 契约互相矛盾，可以返回 `{conflict,evidence}`，分别说明冲突和具体依据。功能开发流程按本轮 F4 版本返回 F4 修订，确认新版后重新评估。升级前启动的运行使用创建时的装配续跑。

生成方案后，F6 的 `verifyIntegration` 在回归检查通过后核对场景。宿主按本版方案的每个场景编号提交一条结果。以下回执记录了一项实测通过和一项待对方联调。

```json
[
  {"scenarioId":"S1","result":"passed","evidence":"订单契约测试 refund-status 读取到 REFUNDING，测试记录 #127"},
  {"scenarioId":"S2","result":"pending","reason":"履约团队需在联调环境回放退款事件，确认暂停派单"}
]
```

实测失败用 `failed` 并附 `evidence`。F6 携失败证据回 F5，修复后的代码重新验证。待对方联调的场景可以随交付移交。F8 的确认材料和交付说明列出方案链接、逐项实测证据及仍待对方联调的原因。选择跳过或无对接影响时，F6 仍需完成回归和逐项验收。

## devQ 快速开发

`/devQ <任务>` 和终端的 `workflow-run /devQ "<任务>"` 直接创建 `workflowId=devQ` 的运行。也可用 `flow start --workflow devQ --input request.json`。开工时记录分支、起始提交和已有改动。任务、验证记录和交付结果保存在该运行的 `state.json`。

| 节点 | 执行步骤与回执 |
| --- | --- |
| Q1 明确任务 | `inspectContext` 读取请求及相关代码，宿主答复实际文件和现状。`defineTask` 产出 `{goal,scope,criteria,check}`。范围以项目相对文件或以 `/` 结尾的目录表示，验收条件逐条命名，检查命令采用参数数组。人工检查以 `manual` 说明操作。宿主可返回 `{question}`，用户澄清后在原轮次定稿。 |
| Q2 实现改动 | `implement` 执行任务后交回改动摘要。需要扩大范围时可交回 `{scopeChange: "原因"}`。`recordChange` 对比开工基线，记录变更路径和当前代码快照。越界时回 Q1，请用户重新定界或结束运行。 |
| Q3 验证结果 | `runChecks` 执行任务单的命令或收取人工观察。检查失败时，宿主据实际输出区分环境和实现问题。环境故障在本节点 `retry`，实现错误回 Q2。`verifyCriteria` 收取每项条件的结果和证据，缺项在本轮补齐。 |
| Q4 审查与交付 | `reviewChange` 审查实际变更与逐项证据。`confirmDelivery` 将摘要、快照、检查与遗留项交用户选择。`deliver` 完成，`repair` 携原因回 Q2，`rescope` 携新目标回 Q1。交付时逐项记录明确接受的阻塞风险。 |

每次返工仍使用原运行 ID，按新快照重验。确认期间代码变化会回 Q2。用户结束任务用 `flow cancel --id <运行ID> --reason <原因>`。

## 项目装配

默认从项目的 `workflow-run/assembly.mjs` 加载受信任的 ESM，也可用 `--assembly <文件>` 指定。默认导出核心定义，或导出接收内置装配并返回新定义的函数。

节点是流程复用的最小业务单元。流程操作完整节点、公开输入连接和出口。节点的 `expose` 独占输出映射，挂载位置只接收 `key, use, from`。步骤、顺序、授权和验收归节点所有。公共节点升级后所有位置统一使用新定义。仅一个位置需要不同的行为时，以新 ID 声明节点，通过 `api.workflow(id).replaceNode(key, position)` 替换整个位置。注册后的声明只读。同一次装配不能将一个节点 ID 用于多个版本或不同定义。

项目入口先按 `api.workflowId` 选择目标，再动态导入相关模块。该字段未设置时提供完整装配。可用 `registerWorkflow`、`registerNode`、`registerStep`、`registerCapability` 只注册定义，挂载自动登记所引用模块。移除挂载保留注册和源码。核心钩子只能使用核心资源，流程钩子只能使用核心与流程资源，两者均不能读取私有步骤或提出返工。

用 `flow definitions` 核对节点位置 `key` 与定义 `module`、`version`，再查看各节点的 `plan`。改动涉及当前运行的装配摘要时，保留原装配和运行器续接旧待办。

| 挂载 | 调用规则 |
| --- | --- |
| `core.workflows`、`workflow.nodes`、`node.steps` | 按流程标识启动，从 `entry` 进入节点。步骤按数据依赖 `from`、先后关系 `after`、就绪优先级 `order` 调度 |
| `core.shared`、`workflow.shared`、`node.shared` | 统一使用 `{ id, use }`。步骤可以 `await context.call('core.knowledge', { query })`。结果返回调用方。`uses` 显式授权，省略时没有可调用的共享能力 |
| `core.hooks`、`workflow.hooks` | 通过 `on: 'run.start'` 或 `on: 'node.enter'` 自动调度 |
| `workflow.transitions` | 以 `{ id, from, to, when? }` 声明出口，`to: '$end'` 表示完成。允许多个出口、回边和自环。多个条件同时满足时停在当前节点。返工边另声明 `on: 'rework'` 和证据条件 |

节点步骤用 `{ status: 'rework', reason, evidence }` 提交返工。节点 `acceptRework({inputs,step,steps,reason,evidence})` 返回 true 后，运行器评估当前位置的全部返工出口，沿唯一匹配本轮证据的边进入下一轮。转移条件只能读取 `inputs, outputs, evidence, history`。零个或多个匹配时，运行留在当前节点并记录原因。1.0.0 插件回执中的 `target` 仍可在步骤记录中查看，实际去向取自流程声明的 `to`。升级前已启动的内置流程，用创建它时的运行器和装配版本续跑。

节点声明 `id, version, goal, inputs, outputs, steps, accept`。可执行模块声明 `id, version, inputs, outputs, run`。契约包含 `id, version, validate`，可选输入包装为 `{ contract, optional: true }`。模块返回 `ok` 和命名输出、`failed` 和原因、`wait` 和待办，或由节点步骤提交带证据的 `rework`。发出待办的模块提供 `resume(context, inputs, reply, checkpoint)` 和答复契约 `reply`。项目应为闭包或外部实现依赖的变更更新模块或装配的 `version`。

## 装配查询能力单元

`loadRunner(root)` 加载项目的 ESM。装配函数使用 `assemble(core, api, integrations)`。`api.loadCapability` 按名称从项目能力目录或安装目录加载实现。`integrations.withQueryNode` 以新 `nodeId` 构造带条件查询和证据验收的节点，返回已接好端口的流程。使用 `api.replaceWorkflow` 注册返回值。节点自己的 `shared` 随节点声明。

将随 npm 包分发的 `examples/query-tools/assembly.mjs` 复制为项目的 `workflow-run/assembly.mjs` 可启用 B2 的 Nacos 示例。也可用 `flow --assembly` 指定装配文件。以下为缺陷流程的启动输入。

```json
{"source":{"text":"核对订单开关"},"nacosFlag":{"conn":"test","dataId":"flags.json","key":"pay.enabled"}}
```

省略 `nacosFlag` 时 B2 跳过查询。提供它时，运行记录的 `visits[].steps.nacosFlag.children` 给出 `node.nacos` 操作和结果，`diagnose` 收到相同的证据。修复连接后运行 `flow retry --id <运行ID>` 可重试。另一个 `examples/query-tools/investigation.mjs` 示例注册 `core.database` 和功能开发的 `workflow.codeGraph`。缺陷流程可传 `databaseQuery: { "conn": "test", "tables": ["orders"], "indexes": true }`，功能开发可传 `codeQuery: { "command": "tables", "table": "orders" }`。

项目在 `workflow-run/assembly.mjs` 中具名导出 `standalone` 数组发布独立工具。通过 `resolve.mjs tools [单元名]` 按需发现和读取指引，使用 `tools <单元名> --input <JSON文件或->` 独立调用。发布与流程内的 `uses` 单独配置。

宿主启动、答复、继续、重试及核对时加 `--context-only` 获取当前上下文。续接时用 `flow.mjs context --id <runId>` 读取当前节点、步骤、待办和本步骤可用的能力。宿主只加载 `pending.capabilities` 列出的指引。步骤调用 `ctx.call(name, inputs)`，子调用和恢复继续受该步骤授权范围约束。


### 宿主在待办内调用共享能力

收到 `waiting_host` 后，从 `flow context --id <runId>` 读取 `pending.id` 和 `pending.capabilities`。用当前待办列出的限定名和命名输入执行查询。例如，B2 的 `diagnose` 若声明了 `uses: ['node.nacos']`，可将 `{"request":{"conn":"test","dataId":"flags.json","key":"pay.enabled"}}` 写入 `query.json` 后使用上面的 `flow call`。该能力可只在 B2 挂载。

成功时返回 `operationId` 和 `outputs`，原待办的 `pending.calls` 中也可查看结果。查询若有子待办，命令返回当前 `pending`，按其接收方完成答复后，运行器恢复原待办。宿主使用原 `requestId` 交回步骤答复，流程继续推进。

同一待办内，相同能力和 JSON 输入复用同一操作（对象字段顺序无关）。如需重新读取，传入新的 `--call-id <id>`。使用同一显式标识重试需传入相同的能力和输入。查询失败时错误保存在这份待办中，可以提交新的查询或按步骤契约答复。进程中断时使用 `continue` 恢复；结果不明的外部操作按 `reconcile` 协议核对。并发的调用与答复逐一取得执行权，取得后再次检查待办、授权以及可选的 `--expect-revision`。
