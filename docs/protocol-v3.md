# 核心接入协议 V3

**已正式冻结 · 2026-12-13**　[验收记录](workflow-control-acceptance.md#v3-接入验收) · [变更确认规则](workflow-node-plugin-architecture.md#核心规则变更) · [迁移旧装配](#迁移旧装配)

冻结范围包括以下九项。日常接入可按本协议增删和替换模块，更新模块版本、步骤顺序、授权和流程路线。改变公开契约或运行语义时，须按核心规则分别确认范围和实施方案，更新相应验收用例。

| 规范 | V3 基线 |
| --- | --- |
| 模块职责与封装 | 节点是最小业务复用单元，内部步骤和验收由节点维护 |
| 身份与版本 | 同一装配中每个定义 ID 只有一份有效定义，定义只读 |
| 目录与声明 | 固定入口、命名端口、声明字段白名单和模块归属检查 |
| 注册、挂载与卸载 | 注册不触发执行，卸载保留定义和源码，独立发布单独决定 |
| 输入输出与数据契约 | 输入来源显式绑定，节点独占输出映射与返工证据校验 |
| 作用域与授权 | 三层共享资源，步骤按清单授权，钩子受声明层级限制 |
| 调度与流转 | 依赖优先，单活动节点，每次转移只选一个出口 |
| 生命周期与恢复 | 按目标装配、校验快照、中断核对与重试保护 |
| 校验、示例与验收 | 安装、升级和完整装配检查共用校验器，公开 API 与行为由 `npm run test:protocol` 复验 |

协议版本与 npm 包版本分别管理。项目装配位于 `workflow-run/assembly.mjs`。使用 `workflow-run validate` 在项目根校验，错误返回非零退出码。仓库内用 `node bin/workflow-run.mjs validate`。布局、契约与装配检查共用于安装、升级和 CI。项目装配属于受信任的 ESM，加载时只构造声明，查询和写操作放在执行函数内。

## 模块边界

**上层负责组合，下层负责实现。** 公共定义在源模块中维护。修改并提升版本后，重新装配的所有引用位置统一采用新版。若只有一个位置要改变内部行为，创建新 ID 的模块，替换该位置的引用。

**模块拥有自己的实现和私有资源。** 挂载方不得通过同名目录、资源覆盖或其他方式改变已注册模块的内部行为。私有资源随定义解析，缺失时禁止从另一来源回退。

**模块之间只能通过所属层级允许的公开契约建立依赖。** 需要跨模块复用的实现必须提取为适当层级的共享模块或能力。辅助文件与重新导出同样遵守调用方的边界。

| 要做的改动 | 归属和做法 |
| --- | --- |
| 增删流程、发布独立能力 | 项目装配注册流程，单独维护 `standalone` 清单 |
| 更换节点、入口、公开端口连接或出口 | 流程维护 `nodes` 与 `transitions`。节点是流程可以复用的最小业务单元 |
| 增删、重排或替换步骤，调整授权、节点共享能力或验收 | 在节点源文件维护 `steps`、`shared`、`expose`、`accept`、`acceptRework` 与资源声明 |
| 改变一步工作的实现 | 步骤模块定义执行、等待、恢复及端口契约 |
| 改变可复用操作 | 能力模块维护实现，各层只决定本层挂载的能力与名称 |

同一次装配内，节点 ID 全局唯一，步骤与能力共用可执行模块的 ID 空间。每个模块 ID 只能有一份定义和一个版本。复用时导入一次并传递同一个定义。重复注册会核对字段与回调引用，避免代码文本相同的两个闭包携带不同配置。版本用于升级和恢复校验，不能用不同版本号在同次装配中创建模块变体。数据契约以 ID 和版本共同标识。

挂载名和定义 ID 分开。例如 `B2` 是缺陷流程的位置，`bug-cause` 是它原先引用的节点。不同位置可以连接不同的输入和下游消费者，并选择各自的出口。节点的公开输出映射固定。流程可为同一 `workflow.query` 提供各自的能力实现，各实现使用各自的 ID。节点内部步骤、权限清单、节点级指引和验收定义始终一致。上层强制规则照常生效。

声明函数与装配编辑器递归冻结已注册的定义及其嵌套数据。直接修改、复制后沿用原 ID 改写、先移除再用同 ID 注册不同定义均不受支持。编译器对普通对象形式的装配同样核验并持有只读声明快照。项目 ESM 仍是受信任的代码，外部依赖、闭包配置的变化需由作者通过 `config` 或版本显式记录。

### 数据契约的身份与复用

| 原则 | 接入要求 |
| --- | --- |
| 唯一性 | 同一次装配中，`id@version` 对应唯一的 `validate` 函数引用。即使函数源码相同，分别创建的闭包也会冲突。错误指出首次登记与当前冲突的端口 |
| 归属 | 定义方通过 `contract(id, validate, version = 1)` 创建只读契约。单模块私有契约随模块维护，多方共享的定义放入最近的公共目录 |
| 复用 | 消费方直接引用公共定义或生产方的公开端口。必需性属于端口，`{ contract: amount, optional: true }` 与 `amount` 使用同一个校验函数 |
| 版本 | 数据结构、校验语义或影响校验的配置变化时，定义方必须提升正整数版本并同步更新相连端口。不同版本可独立登记，连接两端的 ID 和版本必须一致 |

例如，在项目 `workflow-run/shared/contracts.mjs` 中声明 `export const validateAmount = Number.isFinite`，在装配中创建一次契约并传给使用方。只在一个流程中共享时也可在该流程的 `shared/` 维护。金额是否有效由契约校验，订单金额是否达到业务门槛由节点验收。

```js
// workflow-run/assembly.mjs
import { validateAmount } from './shared/contracts.mjs';

// 在 assemble(core, api) 内
const amount = api.contract('order-amount', validateAmount);
const outputs = { amount };
const inputs = { amount: outputs.amount };
const optionalInputs = { amount: { contract: outputs.amount, optional: true } };
```

注册表属于本次装配。显式注册和挂载自动登记流程、节点、步骤、能力和钩子实现的输入、输出及回执契约，包括已注册但停用的定义。撤回挂载不会释放契约身份。无需新增清单或调用注册 API。按目标装配只核对本次加载的定义，安装、升级及 `validate` 核对完整装配。

例如两个工厂调用各自创建 `v => v >= min` 时，即使两次传入的下限相同，也会产生独立的函数。应在定义方创建一次契约并传递给双方。如果下限属于具体业务要求，应移到节点验收。

运行恢复使用稳定的装配摘要、版本与显式配置。函数引用只在同次装配中比较，不写入运行记录。运行器无法从函数源码推断闭包捕获的值。实现方须在校验语义变化时提升契约版本，必要时通过所属模块的 `config` 记录外部配置。

## 文件归属

内置定义位于 `workflow/`。项目扩展以 `workflow-run/` 为根。入口文件导入并注册工作流，目录名与对应的流程或节点定义 ID 一致。复用组件放入本层公共目录，私有实现只供所属流程导入。简单步骤可和节点放在一起，独立实现放在节点的 `steps/`。可选目录按实际资源创建。

```text
assembly.mjs
core/                     # 包内的 contracts、registry、assembly、validation、runtime、state
integrations/             # 项目加载、归档、外部服务适配
capabilities/<id>/
  capability.mjs
  standalone.mjs          # 可选
  guides/
  internal/
shared/                   # 跨流程复用的实现
  nodes/<id>/node.mjs     # 共享节点，内部结构同流程私有节点
guides/                   # 核心指引
rules/                    # 核心规则实现
workflows/<id>/
  workflow.mjs
  capabilities/<id>/capability.mjs
  shared/
  guides/
  rules/
  nodes/<id>/
    node.mjs
    capabilities/<id>/capability.mjs
    steps/<id>/step.mjs
    steps/<id>/guide.md    # 可选，当前步骤私有
    guides/
    rules/
```

宿主入口由 `skill.json` 和 `SKILL.md.tpl` 组成。独立能力包以 `skill.json` 的 `capability.module` 指向 `capability.mjs`，可选的 `standalone.mjs` 仅表示支持独立调用。项目用具名导出 `standalone` 显式发布，缺省为空。两类入口互斥。节点的私有步骤和指引随节点放置。跨流程复用带资源的节点时，将整个节点目录放入 `shared/nodes/<id>/`，多个位置共用这份资源。

### 私有资源与导入边界

装配器用内置 ID 索引、模块目录和声明来源确定归属。模块类型、来源、父模块、目录和入口由核心记录。挂载方无需填写归属字段。同一个定义只能有一份私有资源目录。项目即使没有导入同名目录，也不能在其中覆盖内置节点、步骤或能力。

| 使用方 | 允许的入口与做法 |
| --- | --- |
| 装配 | 从 `workflow.mjs` 引入流程，可通过 `shared/nodes/<id>/node.mjs` 组合共享节点 |
| 流程 | 只挂载本流程或共享节点的 `node.mjs`，通过命名端口消费结果 |
| 节点 | 引用所属的 `steps/<id>/step.mjs` 或共享步骤。禁止在节点入口转发私有步骤 |
| 步骤 | 可读取自身实现和可见的公共代码。使用 `uses` 和 `ctx.call()` 调用能力，禁止直接导入执行模块或借中间文件执行 |
| 能力 | 所属组合层通过 `capability.mjs` 或 `api.loadCapability()` 取得挂载定义。`standalone.mjs` 仅供独立入口发现 |
| 业务模块 | 使用公开的 `core/api.mjs` 或 `core/index.mjs`，禁止依赖核心私有实现 |

独立步骤由所属节点入口引用，在自己的 `step.mjs` 中声明。该目录的 `guide.md` 只随这一步生效。内联步骤不会自动获得同名目录中的指引。节点私有指引的 `source` 必须与节点归属一致。仍可显式引用已声明的 `core.*` 和 `workflow.*` 指引。

例如项目需要改变缺陷流程 B2 的诊断方法时，应新建 `order-cause` 节点并替换 B2。创建 `workflows/bug/nodes/bug-cause/steps/bug.diagnose/` 覆盖原指引会导致装配失败。仅共享数据契约时，可参考 [feature 联调清单](../workflow/workflows/feature/shared/integration-checklist.mjs)，让计划和验证节点分别导入同一份契约。

[依赖检查](../workflow/core/validation/imports.mjs)解析受管目录中的 `.mjs`、`.js`，追踪静态导入、重新导出与字面量 `import()`，核对规范化路径和真实路径。检查不会执行依赖。项目 ESM 属于受信任代码，计算路径、任意闭包和外部依赖的执行行为不在静态校验保证范围内。

## 从零接入

[完整的独立项目](../examples/extensions/workflow-run/assembly.mjs)可以直接复制到空目录。已有项目合并所需声明，保留原装配。只运行示例时先把 `examples/extensions` 复制到临时目录作为项目根，避免把运行状态写入示例。

```sh
workflow-run validate
workflow-run flow definitions
workflow-run flow start --workflow labels --context-only --input -
workflow-run tools normalize --input -
```

最后两条命令均从标准输入读取一份 `{"text":" ok "}`。流程的 `outputs` 和独立调用结果均为 `{"text":"OK"}`。示例的调用路径如下。

1. [能力](../examples/extensions/workflow-run/capabilities/normalize/capability.mjs)定义输入输出与实现。[独立入口](../examples/extensions/workflow-run/capabilities/normalize/standalone.mjs)仅声明用途和指引。
2. [步骤](../examples/extensions/workflow-run/workflows/labels/nodes/format/steps/convert/step.mjs)调用 `ctx.call('node.normalize', inputs)`。
3. [节点](../examples/extensions/workflow-run/workflows/labels/nodes/format/node.mjs)挂载 `node.normalize`，将步骤挂为 `apply`，声明调用权限并验收。
4. [流程](../examples/extensions/workflow-run/workflows/labels/workflow.mjs)挂载节点位置 `L1`，连接输入、输出和结束边。
5. [项目装配](../examples/extensions/workflow-run/assembly.mjs)加载能力并注册流程。清空 `standalone` 即可撤回独立入口，保留流程内调用。

### 分阶段校验

1. **声明与注册**　[节点声明校验](../workflow/core/contracts/node.mjs)供 `defineNode`、显式注册和流程自动登记共用。检查步骤字段、保留名称、调度条件、引用格式、节点自身共享能力与指引和规则、内部端口绑定及输出映射。内部数据依赖和 `after` 合并检查环路。注册失败时整批新身份均不占用。未挂载的节点也遵循此规则，检查时不执行步骤或验收回调。
2. **装配**　解析 `core.*`、`workflow.*`、流程输入和启动钩子输出，核对文件归属和实际资源。步骤的 `after` 或 `from` 引用了本节点之外的合法名称时，可能依赖 `node.enter` 钩子。此时先保留引用，挂载时核对钩子、输出契约和完整依赖图。找不到来源时拒绝装配。已知内部步骤缺少输出时必须在声明阶段报错。
3. **运行**　按已装配的授权调用能力，校验实际输入、输出、回执及业务验收结果。注册成功只说明自身声明合法，接入流程后仍需执行 `workflow-run validate`。

### 注册与挂载

模块声明先通过契约校验。注册保留带身份的只读定义，挂载建立使用关系，运行器只调度已挂载且满足条件的模块。撤销挂载保留源码，重新装配时通过声明重新建立注册表。注册表只在本次装配中有效。

| 模块 | 显式注册，返回只读定义 | 挂载与撤回 |
| --- | --- | --- |
| Workflow | `api.registerWorkflow(flow)` | `addWorkflow` 和 `removeWorkflow` |
| Node | `api.registerNode(node)` | 流程使用 `addNode`、`replaceNode`、`removeNode` |
| Step | `api.registerStep(step)` | 节点定义在 `steps` 中引用步骤，撤回时修订节点版本或创建独立节点 |
| Capability | `api.registerCapability(capability)` | 上层通过 `mount`、`unmount` 编辑共享挂载，节点私有挂载由节点定义维护 |

挂载会自动登记引用的定义。按目标运行时，运行器通过内置 ID 索引识别未加载流程的保留名称。仓库维护者改动内置模块 ID 后运行 `npm run build:workflow-index`，项目扩展无需修改此索引。独立发布仍以项目的 `standalone` 为准。若保留源码但不启用模块，在装配中显式注册即可。没有活动流程时 `flow definitions` 返回空数组。完整校验仍检查已注册但停用的流程，目录中缺少注册的私有模块会报错。

```js
export default async function assemble(core, api) {
  if (api.workflowId && api.workflowId !== 'labels') return core;
  const { default: labels } = await import('./workflows/labels/workflow.mjs');
  const normalize = await api.loadCapability('normalize');
  const workflow = api.registerWorkflow(labels(api, normalize));
  api.addWorkflow(workflow);
  return core;
}
```

停用示例时，删去 `api.addWorkflow(workflow)` 或在其后调用 `api.removeWorkflow('labels')`。已被其他声明引用的流程位置、端口和共享挂载要同步断开。编辑器没有按位置改写步骤的入口。

### 装配编辑 API

默认装配函数 `assemble(core, api, integrations)` 接收装配对象、公开 API 和业务适配器，返回最终装配。自建装配使用 `editAssembly(core)` 获取编辑器。编辑器替换当前装配中的完整条目，旧引用保持只读。允许先断开再重连，最终图在装配返回后统一校验。

| 入口 | 操作 |
| --- | --- |
| `api` | `addWorkflow(def)`、`replaceWorkflow(id, def)`、`removeWorkflow(id)`、`workflow(id)` |
| `api.workflow(id)` | `addNode(position)`、`replaceNode(key, position)`、`removeNode(key)`、`setEntry(key)` |
| 流程出口 | `addTransition(edge)`、`replaceTransition(id, edge)`、`removeTransition(id)` |
| 核心、流程 | `mount(id, use)`、`replaceCapability(id, use)`、`unmount(id)` |

替换时保留位置 `key` 并显式连接输入。流程通过 `<位置>.<公开输出>` 消费结果。移除生产者时同步修订所有相关的 `from` 和转移边。以下示例假定项目已提供与原 B2 端口及结果绑定兼容的节点，定义 ID 为 `order-cause`。

```js
import orderCause from './shared/nodes/order-cause/node.mjs';

export default function assemble(core, api) {
  if (api.workflowId && api.workflowId !== 'bug') return core;
  const bug = core.workflows.find(flow => flow.id === 'bug');
  const position = bug.nodes.find(node => node.key === 'B2');
  api.workflow('bug').replaceNode('B2', { ...position, use: orderCause(api) });
  return core;
}
```

用 `flow definitions` 核对位置 `key`、节点 `module` 和 `version`。步骤的 `plan` 展示执行顺序、绑定、授权、指引与规则。节点的 `shared` 是候选集合，实际授权取决于步骤的 `uses`。

### 迁移旧装配

- 若多个模块分别声明了同一 ID 和版本的校验函数，提取一份公共契约或直接复用已加载能力的公开端口。确有不同数据语义时使用不同 ID。修改端口后重新校验完整装配。
- 移除用于覆盖内置模块的同名目录。局部需求改用新节点 ID 并替换整个位置。将跨模块私有引用提取到最近的公共目录，或注册为按步骤授权的能力。先运行 `workflow-run validate` 再升级。
- 将 `position.expose` 原样移到节点定义，删除位置上的该字段。流程转移中读取 `steps` 的检查迁到节点的 `acceptRework`，出口只消费已通过校验的公开证据。
- 核心钩子仅能声明 `core.*`，流程钩子可额外声明 `workflow.*`。需要节点私有权限或私有步骤结果的工作迁入节点。
- 按目标装配时先检查 `api.workflowId`，再导入相应流程及其能力。跨流程共享定义放在 `shared/`。不要依赖其他流程在目标装配中存在。
- 每个节点补齐正整数 `version`。技术方案和上线方案的节点 ID 分别使用 `tech-` 和 `release-` 前缀。Wiki 保留 `publish`，各流程原有位置和路线不变。
- 移除 `api.workflow(id).node(key)` 及其步骤编辑和节点挂载方法。所有位置都要改时，直接修改节点定义中的步骤数组及 `after`、`order`、`uses` 等字段，提升节点版本。局部改动要新建节点并调用 `replaceNode`。
- 原查询辅助函数改为 `integrations.withQueryNode`。它接收新 `nodeId` 和 `version`，生成包含查询节点和新端口的完整流程，再由 `api.replaceWorkflow` 注册。参见 [Nacos 示例](../examples/query-tools/assembly.mjs) 和 [数据库与代码图谱示例](../examples/query-tools/investigation.mjs)。项目规范仍由 `integrations.withStandards` 注册。
- 不改写历史记录。装配摘要发生变化的待办需要用原运行器和原装配续接。

### 能力指引与恢复

每条流程按其全部步骤、启动钩子和进入钩子的 `uses` 收集已授权的能力单元，按实现 ID 去重。授权即纳入，即使尚未执行到该步。装配指纹记录有无指引、有指引时的 `intent`、单元内规范化相对路径和正文 SHA-256。仅注册、仅挂载但未授权的能力指引，以及独立发布清单的开关，不改变该流程的指引摘要。

恢复时重新核对指纹。指引新增、移除、用途或路径改变、正文改变均拒绝续接。长驻运行器发现入口声明文件变化时要求重新装配，重新加载后按有效声明比较。文件缺失或越界时不得回退。历史状态仍可查询，不得绕过校验提交答复、发起调用、重试或核对外部结果。

升级前的运行若授权了能力单元，原指纹无法证明当时的指引状态，包括当时是否缺少指引。请在升级前完成这些运行，或保留原版本及原装配用于续接。新运行采用当前指引。

### 注册与加载

- 内置和项目使用同一套声明接口。内置声明从 `core/api.mjs` 导入，项目模块通过装配函数的第二个参数取得。SDK 统一从 `workflow/core/index.mjs` 导入。项目实际运行用 `await loadRunner(root)`，直接传入声明用 `createRunner({root, core})`。历史业务服务使用 `createWorkflow`，其同步 `.flows` 只处理传入的装配或内置定义。
- 项目根的 `capabilities/<id>/capability.mjs` 默认导出能力声明或接收公共定义函数的同步工厂。项目能力 ID 与目录一致。独立能力包另用 `skill.json` 指定安装名和模块入口。通过 `await api.loadCapability(id)` 取回实现。项目、已安装和本次待安装的来源合并校验，项目能力与已有单元同名时报错。安装器只更新其负责分发的文件。
- 流程和节点私有能力由所属模块导入并挂载，不能作为项目根能力独立发布。目录中的模块使用固定入口，同级模块不直接导入对方私有实现。对受管目录执行字面量相对导入检查。项目 ESM 可以执行任意受信任代码，动态计算的路径与闭包依赖需作者明确管理。
- 安装、升级、CI 与 `validate` 校验完整装配。CLI 启动、续接与 `loadRunner(root, { workflowId })` 只装配目标流程。完整查询、`loadRunner(root)` 和全量校验时 `api.workflowId` 为 `undefined`。项目入口总会执行，顶层静态导入也会执行。按上面的示例分支后使用动态导入，避免加载其他流程。
- 重新调用 `loadRunner` 会重算文件快照。项目装配和项目能力共用加载快照，从不同入口导入同一公共契约文件时复用其导出。自定义 `--assembly` 入口也使用这套规则。恢复摘要按照各入口实际引用的字面量 `.mjs` 和 `.js` 依赖分别计算。项目入口的无关注释和其他流程的私有源码不参与本流程恢复摘要。能力实现与引用的子模块、当前流程声明、授权、配置及所用指引会参与校验。受管目录之外的依赖、计算路径、第三方包及闭包捕获的外部数据需通过版本或 `config` 标明变化。同步 SDK 接收调用方提供的声明快照，不监视文件。
- 独立工具目录仅读取入口声明。执行模块在装配请求加载能力时导入。恢复需要计算所用指引的摘要，宿主只收到当前步骤的正文。
- `run.incoming` 对应公开的 `api.incoming` 契约。宿主等待返回 `wait` 加 `request`，模块声明 `reply` 与 `resume`。正常完成返回 `ok` 加 `outputs`，显式业务失败返回 `failed` 加 `reason`，返工返回 `rework` 加 `reason`、`evidence`。中断的非幂等操作无恢复器时需 `reconcile`。
- 状态与恢复用例、目录校验、能力迁移和装配编辑的自动化验收见 `tests/test-v3-assembly.mjs`。独立示例不会触发外部查询。

## 声明契约

[定义函数和字段校验](../workflow/core/contracts/index.mjs)由公共入口 `workflow/core/index.mjs` 导出，也通过项目装配函数的第二个参数提供。未知字段会被拒绝。注册函数与装配器使用相同校验，模块私有参数用闭包保存。所有可执行模块及数据契约的版本使用正整数。实现、闭包配置或外部依赖改变时同步提升版本。

| 声明 | 必填字段 | 可选字段 |
| --- | --- | --- |
| defineCore | workflows | protocol（3）、version、config、shared、guides、rules、hooks |
| defineWorkflow | id、entry、inputs、nodes、transitions | version、config、shared、guides、rules、hooks |
| defineNode | id、version、goal、inputs、outputs、steps、accept | expose（必需输出须绑定）、acceptRework（返工出口必填）、config、shared、guides、rules |
| defineStep | id、version、inputs、outputs、run | config、writes、prompt、reply、resume、recover、idempotent、uses、guides、rules |
| defineCapability | id、version、inputs、outputs、run | config、writes、prompt、reply、resume、recover、idempotent |
| defineHook | id、on、use | from、uses、guides、rules、order、after、when、onError |
| defineGuide | id、version、file | source，默认 project，包内用 builtin |
| defineRule | id、version、kind，以及 check 或 instruction | config、mandatory、when |
| defineStandalone | intent、guide | 无 |

节点位置为 `{key,use,from}`，步骤挂载为 `{id,use,from,after,order,when,onError,uses,guides,rules}`，共享挂载为 `{id,use}`。步骤与钩子的资源引用可放在挂载或实现上，同一字段只声明一次。端口通过 `contract(id, validate, version)` 声明，默认版本 1，可选端口用 `{contract,optional:true}`。装配核验连接两端类型及版本，执行核验实际值。对宿主或用户发出 wait 的模块必须同时声明 reply 与 resume，仅续接子调用的模块可单独提供 resume。节点必须有普通出口。转移声明、调度、返工、依赖关系与恢复见[挂载与运行协议](workflow-node-plugin-architecture.md)。

## 节点验收与流转

- 普通结果由节点的 `expose` 从本轮业务步骤输出中提取。比如 `expose: { pass: 'check.pass' }` 表示只允许 `check` 的布尔结果进入该输出。引用钩子结果、在挂载位置设置 `expose`、连接不同版本的端口都会被拒绝。运行器核对输出契约，再调用 `accept(outputs, context)`。
- 节点步骤可以返回 `{ status: 'rework', reason, evidence }`。节点声明同步函数 `acceptRework({ inputs, step, steps, reason, evidence })`，严格返回 `true` 才允许公开证据。`step` 标识提出返工的步骤，`steps` 只含本轮已成功的节点步骤结果。普通验收与返工校验分别处理。
- 流程的转移条件只收到只读的 `{ inputs, outputs, evidence, history }`。普通出口的 `evidence` 为 `null`，返工出口的 `outputs` 为空。返工证据不合格时阻塞在原节点，转移条件不会执行。
- `run.start`、`node.enter` 钩子继承声明方的能力、指引和规则范围。核心钩子只能引用核心资源，流程钩子可引用流程和核心资源。进入钩子可以通过 `run.start.<钩子>.<输出>` 读取同层或上层的启动结果。钩子不得通过 `from` 或 `after` 依赖私有步骤，不得发起返工。节点内步骤仍按 `uses` 从三层候选中取得许可。

## 当前步骤的资源

三个层级的名称分别以 `core.`、`workflow.`、`node.` 开头。归属决定候选范围，步骤决定实际使用范围。相同层级内名称唯一。

- `uses` 只授权已注册的共享能力，默认空。子调用在父调用授权和自身作用域的交集内执行。独立发布不授予流程内权限。
- `guides` 引用所属层级的指引。file 只接受本层 guides 目录下的 Markdown 文件名。装配检查文件存在性和真实路径，执行时按当前步骤读取，待办保存名称、版本和正文。独立步骤目录下的 guide.md 自动作为本步私有指引随当前待办下发。共享子待办只返回自己的上下文。
- `rules` 引用可选规则。上层 `mandatory:true` 自动进入下层执行计划。即使步骤声明空数组或 `onError: 'continue'`，适用的强制规则失败仍会阻塞。条件 `when({workflowId,node,step,inputs})` 返回布尔值。跳过的步骤不执行检查。
- 程序规则声明 `kind:'check'`，执行前的只读检查返回 `{pass:true}` 或 `{pass:false,reason}`。Agent 规则声明 `kind:'agent'` 和 `instruction`，运行器在业务执行前发出单独的 `rule-evidence` 待办。按每个适用限定名提交 `{pass,evidence}`。缺少依据拒收，失败保留证据并按下文的错误策略处理。业务验收和用户决定各用原有契约。

## 可运行示例与验收

将[示例目录](../examples/protocol-v3/workflow-run/assembly.mjs)及相邻 guides 放到空白示例项目的 workflow-run 下。已有自定义装配时合并所需声明。用 `workflow-run validate` 校验，再用 `workflow-run flow start --workflow inspection --context-only --input -` 提交 `{"file":"app.mjs"}`。按返回标识用 `flow reply --context-only` 提交 `{"workflow.coverage":{"pass":true,"evidence":"tests/app.mjs 第 12 行覆盖空输入"}}`，收到业务待办后提交 JSON 字符串摘要。改用 .txt 文件可验证强制阻塞。

`node --test tests/test-protocol-v3.mjs` 覆盖未知字段、漏版本、作用域、跨流程导入、规则证据和指引。运行 `npm test` 复验七条内置流程、包安装与归档。历史图运行使用创建时的版本和装配续接，项目凭据、需求正文和版本历史独立保存。

## V3 执行边界

实现、挂载、发布和调用权限各自独立。内置和项目装配共用声明校验和编译器。核心只处理契约、依赖、权限、执行和恢复。具体业务检查、文档归档与历史记录的适配由集成层负责。图运行拥有本轮进度，业务档案负责保存凭据与版本。

- 定义用模块 ID 和版本标识，挂载名在所属位置内唯一。一个装配内相同 ID 的模块必须具有相同的版本、实现和端口定义。相同契约 ID 和版本只能对应一份校验定义。跨位置复用时通过流程绑定不同的输入和上层资源。
- 节点入口绑定使用 `run.input.<字段>` 和 `<位置>.<输出>`。步骤还可通过 `from` 显式读取 `run.input.<字段>`、`run.start.<钩子>.<输出>`、`run.incoming`、`node.<字段>` 和 `<步骤>.<输出>`。没有入边时 `run.incoming` 为 null。上下文只提供标识、项目根、取消信号和当步资源。能力通过命名输入取得业务数据。
- 先按数据依赖与 `after` 排序，就绪时按 `order` 和挂载名决胜。条件返回布尔值。每个节点必须有到达结束出口的路径。条件跳过后，缺少必需值会报告消费者与来源。只有节点步骤可提议返工，节点校验证据，流程负责选择唯一出口。
- 普通失败默认阻塞，辅助步骤声明 `onError: 'continue'` 时可跳过显式业务失败和未通过的可选规则。强制规则、非法回执、权限或契约错误、外部结果不明均不可通过继续策略放行。
- 修改入口值会同步当前轮次的同源字段，使相关检查、答复和下游操作失效。已被启动钩子或早先轮次使用的值不能在当前节点改写。需按合法出口返工或另开运行。有外部写入的步骤和能力声明 `writes: true`，重试若会重新执行已完成的写入则拒绝。非幂等写入抛错或中断后先核对原操作，禁止盲目重放。明确未写入时可返回 `failed`。
- 恢复核对本流程的声明、实现、绑定、权限、契约及使用的资源。通过 `config` 声明显式 JSON 配置，闭包、动态依赖及外部实现的变化要反映在配置或版本中。入口文件的无关注释和其他流程的私有改动不改变运行依据。

升级前完成旧图运行或保留原运行器和装配。旧记录可用 `flow list`、`flow show` 查询。新运行按 V3 执行。协议升级不删除用户配置、历史运行和产物。
