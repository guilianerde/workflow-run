# V3 七条内置流程业务审查

## 治理与验收结果

2026-12-14 复核完成。下方保留 12 月 13 日的审查现场，旧表中的步骤数量和问题描述对应治理前的版本。当前装配包含 7 条流程、38 个节点位置、70 个业务步骤与 58 条转移边。对照本轮开始前记录的 SHA-256，`workflow/core/` 的 18 个文件、两份核心规范和 `AGENTS.md` 均未变化。

| 流程 | 已落地的治理 | 仓库 tests/ 下的验证入口 |
| --- | --- | --- |
| feature | 合并前批场景和来源。F5 核对开工基线，无新增改动需用户确认并说明原因。F6 逐条收集验收依据。F5、F8 在需求或计划摘要变化后重新取得确认 | `test-business-governance.mjs`、`test-integration-plan.mjs` |
| bug | B1 排除检查程序故障。命令式复现与 B4 复验核对用例编号、断言片段和当次观察，人工复现保留用户证据 | `test-plugin-runner.mjs`、`test-business-governance.mjs` |
| devQ | Q3 直接使用共享命令检查函数，移除不完整的历史证据输入 | `test-devq.mjs` |
| project-review | R4 生成稳定候选编号，R6 要求逐项复核或给出排除依据，R7 核对结构化证据和未覆盖路径 | `test-business-governance.mjs`、`test-workflow-core.mjs` |
| tech | T2 通过图运行 ID 读取同需求、同分支的资料。PRD 摘要与跳过理由互斥，保留来源与可用版本 | `test-document-sources.mjs`、`test-business-governance.mjs` |
| release | 区分明确指定、自动关联、跳过和未找到。归档前复核技术方案摘要，变化后重新取材 | `test-protocol-v3.mjs`、`test-business-governance.mjs` |
| wiki | W0 拆出关联写入，W2 声明本地写回。核对页面、标题、链接与版本。错误回执只要求重新读取，禁止重复上传 | `test-upload.mjs` |

共享实现包括[基线与验收证据](../workflow/shared/evidence.mjs)、[命令检查](../workflow/shared/modules.mjs)、[正式归档与恢复](../workflow/shared/archive.mjs)、[只读取材能力](../workflow/capabilities/document-sources/capability.mjs)和[页面身份核验](../workflow/shared/wiki-page.mjs)。业务待办格式见[运行指引](../workflow/references/graph-runner.md)。

| 验收范围 | 最终结果 |
| --- | --- |
| Node.js 24.21.0 全量 `npm test` | 397 项，396 通过，0 失败，1 项 Windows 批处理用例因平台跳过 |
| Node.js 24.21.0 协议专项 `npm run test:protocol` | 34 项全部通过 |
| Node.js 22.13.0 协议、业务与 Wiki 专项 | 50 项全部通过 |
| 内置装配、三个示例项目、ID 索引、离线打包安装与卸载 | 通过 |

专项测试与全量用例有重叠。测试采用临时 Git 项目、本地服务和模拟回执。运行器核对结构化证据、文件内容与版本，实际业务断言是否执行仍需要宿主如实核对。未访问生产 Wiki 或发布 npm 包。升级前完成在途运行，或保留原装配和原版本以供续接。

## 原始审查记录

2026-12-13 · 本地工作树 · macOS · Node.js 24.21.0

**建议保留 V3 核心协议。** 本轮复现的问题都可以在业务节点、共享实现、项目集成或指引中处理。优先修复会把失败记成成功、让正式产物与证据不一致的问题，再安排复用。

审查以当前工作树的 [V3 接入规范](protocol-v3.md) 和[运行指引](../workflow/references/graph-runner.md)为依据。以下为审查意见，未修改现行契约。P0 表示能产生错误完成状态、正式报告或发布记录，P1 表示证据缺失、合法路径受阻或接入约束未落实。优先级按影响评估，未估计发生频率。

## 总览

| 流程 | 节点位置 / 业务步骤 / 转移边 | 应保留的设计 | 最先处理 |
| --- | --- | --- | --- |
| [feature](../workflow/workflows/feature/workflow.mjs) | 9 / 23 / 16 | 需求与方案分别确认，联调按影响选择，回归与审查绑定代码快照 | F5 未核实本轮改动，确认后的方案可能失效 |
| [bug](../workflow/workflows/bug/workflow.mjs) | 5 / 9 / 7 | 修复前后使用同一用例和命令，验证失败回到 B3 | B1 将检查程序自身故障当作缺陷复现 |
| [devQ](../workflow/workflows/devQ/workflow.mjs) | 4 / 8 / 8 | 开工基线、范围检查、逐项验收、区分环境与实现问题 | Q3 直接调用内部检查并传入不合格的证据对象 |
| [project-review](../workflow/workflows/project-review/workflow.mjs) | 7 / 8 / 8 | 按文件检查覆盖率，归档前复查快照，变化回 R1 | R7 报告可以遗漏已确认的 HIGH 发现 |
| [tech](../workflow/workflows/tech/workflow.mjs) | 5 / 6 / 6 | 固定三点差异范围、模板校验、版本变化后重新取材 | T2 无法使用当前图运行 ID 取材，T1 来源状态含糊 |
| [release](../workflow/workflows/release/workflow.mjs) | 5 / 6 / 6 | 复用文档流程，保留上线、验证、回滚专用指引 | L2 自动关联不可靠，L4 未核验采用的技术方案版本 |
| [wiki](../workflow/workflows/wiki/workflow.mjs) | 3 / 5 / 3 | 发布前明确确认，检查源文件与 XHTML 摘要，保护远端写操作 | W2 回执接受过早，错误链接可能写回，错版回执难以恢复 |

总计 38 个节点位置、65 个业务步骤、54 条转移边。统计不含钩子。38 个位置均由节点自身声明输出映射，15 条返工边的出发节点均有证据校验。本轮未发现流程位置重新声明 `expose` 或转移条件读取节点私有步骤。

## 一、逐条发现与验收建议

### 1. feature

**P0 · F5 到 F8 可以交付未发生的改动。** 临时仓库中要求把 `app.js` 的值从 1 改为 2。宿主只回复完成摘要，文件仍为 1，`git diff -- app.js` 为空。指定的语法检查通过，模拟审查无阻塞并选择交付后，运行返回 `completed`。当前快照可以检测后续变化，但没有证明开工后改了什么，也没有把需求验收项逐项连到验证证据。[实现与快照](../workflow/shared/development.mjs) · [快照记录](../workflow/shared/modules.mjs) · [流程连线](../workflow/workflows/feature/workflow.mjs)

建议复用 Q2 的开工基线比较与 Q3 的逐项验收逻辑。确实无需改动时，记录原因并单独确认。验收至少覆盖开工前已有改动、完全未动、只做语法检查、验收项缺证据四种情况。

**P1 · F4A 之后实施方案可能失效。** 在 F5 待办发出后改写已批准的计划文件，同时真实修改业务源码。无联调场景时仍完成交付。F4A 保存时校验过方案，F5 收到路径和摘要，后续主要校验代码快照。建议在开始使用和交付前复核已批准工件，发生差异时回到对应确认点。[已有摘要校验](../workflow/workflows/feature/nodes/integration-plan/node.mjs) · [F8 发布](../workflow/workflows/feature/integration-verification.mjs)

**P1 · F2 可以丢失前批场景。** 第一批提交有订单、来源 A、剩余 1，第二批只提交无订单、来源 B、剩余 0，F3 收到的只有第二批。历史记录仍在，当前起草输入已缺项。建议按场景 ID 合并或检查累计集合，确需撤回时记录理由。[场景验收](../workflow/workflows/feature/nodes/business-scenarios/node.mjs)

### 2. bug

**P0 · B1 将未执行到业务断言的失败计为复现。** 测试命令为 Node 执行不存在的脚本。进程可以启动，随后因 `MODULE_NOT_FOUND` 退出 1，流程进入 B2。仅补入一个无业务断言的空脚本，同一命令退出 0，B4 通过。在模拟审查与交付确认后流程完成。直接找不到可执行文件已有阻塞保护，这次发生在进程启动之后。[复现指引](../workflow/workflows/bug/nodes/bug-reproduction/guides/case.md) · [B1 验收](../workflow/workflows/bug/nodes/bug-reproduction/node.mjs) · [检查结果处理](../workflow/shared/modules.mjs)

建议先区分环境异常、用例无效和目标故障。只有能关联预期、实际现象与失败断言的记录才送往 B2。沿用原用例 ID，复验时检查断言是否仍存在，保留人工复现路径。自动化无法判断时请宿主或用户核对，避免只按退出码分类。

### 3. devQ

**P1 · Q3 复用时绕过了被调用模块的输入契约。** `runChecks` 直接调用 `commandCheck.run`，将 `{command: task.check}` 放入 `previous`。使用同一份声明执行端口校验时得到 `previous 缺失或不符合 test-evidence`，而真实 Q3 仍记录通过并进入逐项验收。缺少的字段包括代码摘要、退出码和结果。这里有现成的 `check` 输入端口。[调用点](../workflow/workflows/devQ/nodes/quick-verification/node.mjs) · [声明](../workflow/shared/modules.mjs) · [证据类型](../workflow/shared/modules.mjs)

建议先改用 `check`，再将命令执行与证据生成抽为普通共享函数，或通过显式挂载调用。直接调用普通函数本身没有违反 V3，本例的问题是传给可执行模块的数据不符合它的公开契约。复验中，Q2 对没有实际改动的回复正确阻塞，这项机制值得推广。[范围与基线比较](../workflow/workflows/devQ/nodes/quick-change/node.mjs)

### 4. project-review

**P0 · R7 能发布与复核结论冲突的正式报告。** R6 提交了一条 `confirmed / HIGH / app.js:1` 发现，R7 提交符合模板但未提及该路径或发现的报告，运行完成并归档，结构化结果仍保留 HIGH。另一次 R4 有阻塞项，R6 返回空数组且没有排除说明，也可以归档零发现报告。复核允许排除误报，风险在于无法追踪排除依据。[R6 回执](../workflow/workflows/project-review/nodes/review-verify/node.mjs) · [R7 起草和归档](../workflow/workflows/project-review/nodes/review-report/node.mjs) · [现有覆盖和发现校验](../workflow/lib/run-gates.mjs)

建议 R4 为候选问题分配稳定 ID，R6 逐条记录确认、待确认或排除及依据，R7 从结构化结果生成发现与覆盖部分。验收时，遗漏确认项、遗漏未覆盖文件或将待确认项计成已确认，都应在正式写入前被拒绝。保留现有的代码变化复审和中断恢复。

### 5. tech

**P1 · T2 的取材指引无法直接用于 V3 图运行。** 在 T2 使用当前分支和图运行 ID 执行指引中的 `document-sources.mjs`，退出码为 1，提示指定技术方案或上线方案运行 ID。脚本只在需求归档的 `meta.runs` 查找，当前文档运行直到 T4 才创建归档记录。L2 同样复现。开发图运行的产物保存于运行目录，查询也需要处理这些版本。[取材指引](../workflow/references/document-sources.md#L3) · [查询实现](../workflow/scripts/document-sources.mjs) · [归档起点](../workflow/shared/document-flow.mjs) · [开发产物路径](../workflow/shared/modules.mjs)

建议抽出只读取材能力，按已确认的需求、分支和图运行关联查找来源，返回路径、版本、摘要及缺失原因。对没有显式需求关联的开发运行提示确认，避免从其他任务借用资料。验收时，在 T2、L2 就能取材，无需提前创建正式归档。

**P1 · PRD 结果允许自相矛盾。** T1 同时提交 `summary` 和 `skipped` 后，T2 收到两者，最终仍可归档。建议成功和跳过互斥，并保留来源引用及可获得的版本。共用该入口的 L1 一并处理。[PRD 契约](../workflow/shared/document-flow.mjs) · [使用位置](../workflow/shared/document-flow.mjs)

### 6. release

**P1 · 技术方案来源和版本没有形成可核对的交接。** 同需求、同分支已有正式技术方案时，省略 `tech` 后 L2 的 `range` 没有自动关联结果，取材命令也按上一项失败。显式指定文件后，L2 提交事实、L3 等待起草期间修改文件，L4 仍归档成功。现有发布校验覆盖 Git 和模板，尚未覆盖实际采用的技术方案。[入口约定](../create-release-md-doc/SKILL.md.tpl#L19) · [来源采集](../workflow/shared/document-flow.mjs) · [发布核验](../workflow/shared/document-flow.mjs)

建议区分显式指定、自动匹配、明确跳过和未找到。对实际引用的版本记录摘要，发生变化时重新取材或明确采用原版本。未使用技术方案的发布路径仍应可用。上线专属的部署顺序、回滚依据与待验证项继续由 release 负责。

### 7. wiki

**P0 · MCP 回执可以写回错误页面链接。** 目标页面为 123，版本 9，用户指定新标题。模拟回执返回 ID 123、版本 10，但 URL 指向同站点的 `/pages/999`，标题也不一致。流程完成，源 Markdown 被写入 `pageId=123` 和页面 999 的链接。当前记录步骤检查 ID、版本和域名，缺少对可解析 URL 中页面标识及预期标题的核对。[目标校验](../workflow/workflows/wiki/nodes/target/node.mjs) · [回执与写回](../workflow/workflows/wiki/nodes/publish/node.mjs)

**P1 · 错版回执难以在当前运行中纠正。** 从版本 9 返回 11，`publish` 已记为成功，`record` 才阻塞。普通重试继续消费错误回执，重试确认或发布会触发防重复写保护。建议在确认发布成功前完成回执核验，异常时进入只读查证，允许提交更正后的读回证据。不要重新上传。对于不带页面编号的友好链接，用可信页面读取结果核对，避免错误拒收。[重试保护](../workflow/core/runtime/runner.mjs)

**P1 · 两处外部写入缺少 V3 声明。** W0 的 `wiki.inspect` 在源文件属于需求目录时会调用 `linkRun` 更新需求元数据。W2 的 `wiki.record` 会替换用户的 Markdown。两者只声明了 `idempotent`，缺少 `writes: true`。远端 `wiki.publish` 已正确声明。建议将 W0 的关联写入从读页面步骤分离，并为外部写入验证重复回执与中断恢复。[W0](../workflow/workflows/wiki/nodes/target/node.mjs) · [元数据写入](../workflow/lib/requirements.mjs) · [W2](../workflow/workflows/wiki/nodes/publish/node.mjs) · [V3 写入约定](protocol-v3.md#v3-执行边界)

## 二、复用与 V3 判定

当前 65 个业务步骤中，按同一实现 ID 跨位置直接挂载的有 `change.snapshot`，用于 F5 和 B3。其余已有多处工厂和函数复用，包括 [开发节点工厂](../workflow/shared/development.mjs)、[审查任务](../workflow/shared/review.mjs)、[文档流程工厂](../workflow/shared/document-flow.mjs) 和 [开工检查](../workflow/shared/preflight.mjs)。不同实现 ID 的数量不等于重复代码的数量。

| 复用方向 | 可共同使用的部分 | 保留各流程自己的判断 |
| --- | --- | --- |
| feature / bug / devQ | 开工基线、实际变更路径、命令结果、证据摘要、验收项覆盖比较 | 功能是否达标、故障是否真正复现、快速任务是否越界 |
| feature / bug / project-review | 问题 ID、定位、复核状态、用户接受风险的记录 | 开发流程决定能否交付，独立审查生成正式报告 |
| tech / release / project-review | 需求绑定核对、归档事务恢复、草稿摘要和版本回执 | 文档核对分支和模板，审查核对代码快照和发现 |
| feature / tech / release | 只读版本检索、工件摘要核验，按步骤授权 | 联调覆盖、技术事实、上线和回滚分别验收 |
| feature / wiki | 读取页面身份、站点与版本，复用只读适配器 | PRD 取材与覆盖发布分开，读取权限不能带来写入权限 |

优先复用底层证据和契约。只有目标、输入输出、步骤、权限、验收与返工条件都一致时才共享完整节点。现有技术方案与上线方案共用工厂、使用独立节点 ID 的做法可以保留。运行目录内部生成的中间文件与用户源文件、需求元数据区别对待，本轮没有将每一次内部落盘都判成外部写入违规。

## 三、处理顺序与验证范围

1. 先防止错误交付。分别补齐 F5–F8、B1/B4、R6/R7 和 W2 的反例，让错误结果在正式写入或完成前停住。
2. 补齐 V3 接入。修正 Q3 的命令输入，隔离 W0 的读写，声明 W2 的外部写入。保留已有的重复提交保护。
3. 修复取材和证据传递。让 T2/L2 使用当前图运行 ID，处理技术方案版本、PRD 状态和 F2 累计场景。
4. 在上述反例可回归后提取共享模块，按受影响的流程逐条复验。节点源定义发生变化时提升版本，变更内置 ID 后重建索引。

`node bin/workflow-run.mjs validate` 通过。运行以下现有测试，89 项中 88 项通过，0 项失败，1 项 Windows 专属用例跳过。

```sh
node --test tests/test-{plugin-runner,v3-freeze,protocol-v3,v3-assembly,devq,host-context,workflow-core,upload,query-tools}.mjs
```

以上新增反例通过临时 Git 项目、安装副本、本地 DocNexus 夹具及模拟宿主和用户答复验证。Wiki 使用模拟 MCP 回执，未调用真实远端。报告描述运行器会接受哪些回执，不推断真实模型的错误频率。未修改业务实现、协议或自动化测试。
