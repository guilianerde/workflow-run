# 全局共享能力开发指引

面向内置模块维护者和项目扩展作者。本文记录[模板读取与代码快照试点](workflow-v3-capability-inventory.md#首批试点)的开发经验。声明、授权和恢复行为以[冻结的 V3 核心接入规范](protocol-v3.md)为准。下文的选型、命名和试点顺序是建议，不增加协议字段或审批步骤。

## 先决定功能放在哪里

**先写清调用方需要取得的结果，再决定是否授予独立调用权限。** 例如，审查步骤需要知道当前代码版本，也允许宿主在选择审查范围时预览版本。两者都可以调用快照能力。是否接受该范围、是否允许归档，仍由审查节点判断。

| 需求 | 建议位置 | 判断依据 |
| --- | --- | --- |
| 多处用到同一段计算或校验 | 公共函数 | 调用方只需要复用实现。例如计算摘要、核对验收项覆盖率 |
| 需要命名输入输出、按步骤授权和独立调用记录 | 能力 | 结果能单独描述，例如取得带摘要的模板 |
| 需要向用户提问、结合前后步骤解释结果 | 步骤 | 例如收集审查范围、判断故障是否复现 |
| 需要整体复用一组步骤及其验收和返工条件 | 完整节点 | 节点是流程复用的最小业务单元。流程连接公开端口和出口 |
| 需要在启动或进入节点时统一执行 | 对应层级的钩子 | 例如启动依赖检查。触发时机由装配决定 |

选择能力后，从满足需求的最小作用域开始。

- **节点级 `node.*`** 适合只服务一个业务节点的操作，例如 F1 的 `node.glossary`。
- **流程级 `workflow.*`** 适合依赖特定流程的资料、配置或业务范围的操作。T2、L2 共用文档取材实现，分别在各自流程挂载 `workflow.documentSources`。
- **全局级 `core.*`** 适合在不同流程中具有相同输入含义、输出含义和权限边界的操作。若不同调用者需要不同的数据范围，可以复用实现并分别绑定配置。参见[知识检索能力工厂](../workflow/capabilities/knowledge/capability.mjs)。

调用次数只能说明复用价值。例如 F6、B1、B4 和 Q3 都需要检查命令结果。把命令执行开放给宿主，会扩大宿主可以发起的操作范围。当前保留[公共检查函数](../workflow/shared/modules.mjs)，由各步骤决定何时执行及如何处理失败。

## 从两个试点看职责边界

| 试点 | 能力负责 | 调用方保留 |
| --- | --- | --- |
| [core.templateRead](../workflow/capabilities/template-read/capability.mjs) | 以已登记的 `skill`、模板 `id` 取得 `template`，包含来源、相对路径、正文和摘要 | F4A 决定是否生成并检查联调格式。T3、L3 选择各自的模板。T4、L4 在归档前重新读取 |
| [core.codeSnapshot](../workflow/capabilities/code-snapshot/capability.mjs) | 按 `branch`、`base`、`exclude` 取得工作区快照，返回范围、版本、文件数和摘要，不返回源码 | F5 和 B3 绑定实施摘要，Q2 判断改动是否越界，R1 合并项目和用户排除项。R7 归档时核对当前代码 |

**相同的字段名也可能代表不同的证据。** 工作区快照包含未提交的改动和未跟踪文件。T0、L0 比较两个已提交版本，仍使用提交范围。F5、Q2 要判断哪些改动发生在开工后，还要对照[开工基线](../workflow/shared/evidence.mjs)。单个快照无法回答这个问题。

## 接入一项能力

### 1. 确定身份与文件位置

| 内容 | 内置能力 | 项目自有能力 |
| --- | --- | --- |
| 实现入口 | `workflow/capabilities/<id>/capability.mjs` | `workflow-run/capabilities/<id>/capability.mjs` |
| 全局挂载 | 在[内置装配](../workflow/assembly.mjs)的 `shared` 中追加 `{ id, use }` | 在 `workflow-run/assembly.mjs` 内用 `api.loadCapability` 加载，`api.mount` 追加 |
| 消费者 | 在所属节点的步骤挂载或步骤定义上声明 `uses` | 同左。项目需要局部定制内置节点时，创建新 ID 并替换完整节点 |
| 索引 | 增删或改名内置模块后运行 `npm run build:workflow-index` | 不修改内置索引 |

建议目录和实现 ID 使用小写短横线，挂载名使用小驼峰。例如 `code-snapshot` 是实现 ID，`codeSnapshot` 是挂载名，步骤调用 `core.codeSnapshot`。项目能力 ID 必须与目录一致。能力和步骤共用可执行模块的 ID 空间。

### 2. 设计输入输出和版本

- 给每项输入、输出声明契约。可选端口写作 `{ contract: type, optional: true }`。同次装配内，同一契约 ID 和版本共用同一校验函数，优先复用能力公开端口或公共定义。详见[数据契约的身份与复用](protocol-v3.md#数据契约的身份与复用)。
- 输入只表达操作所需的数据。模板试点接受登记名，调用方不传文件路径。[读取函数](../workflow/shared/template.mjs)核对真实路径。快照试点接受明确的分支、基线和排除范围，调用方不传任意 Git 命令。
- 调用输入、输出和检查点会进入运行记录。只传可持久化的 JSON 数据，省略缺省字段，避免写入凭据和无关正文。需要正文时明确用途，例如起草步骤需要完整模板。
- 实现变化时提升模块版本，节点授权变化时提升节点版本。契约结构或语义变化时升级契约版本并同步核对两端。闭包配置和外部依赖变化通过版本或 `config` 表达。

### 3. 分开处理注册、挂载、授权和独立发布

| 决策 | 开发动作 | 验证方法 |
| --- | --- | --- |
| 注册 | 项目装配调用 `await api.loadCapability(id)` 加载并登记项目能力。已有声明可用 `api.registerCapability(use)` 显式登记，挂载也会自动登记 | 完整装配校验身份、端口和依赖 |
| 挂载 | 在目标作用域追加挂载，保留其他挂载 | `flow definitions` 中节点的 `shared` 列出候选 |
| 授权 | 在步骤实现或步骤挂载的一处声明 `uses`。步骤通过 `await ctx.call(name, inputs)` 调用 | 查看执行计划的 `uses`，有宿主待办时再检查 `pending.capabilities` |
| 独立发布 | 有脱离流程的调用需求时，按[独立入口配置](installation.md#单独安装查询能力和切换独立入口)提供 `standalone.mjs` 并由项目显式发布 | `workflow-run tools` 检查独立入口。两个内置试点都没有独立发布 |

授权前检查宿主能否在当前待办中自行选择参数。R1 的 `scope` 等待宿主选择范围，授权后宿主可以预览快照。模板读取步骤自动完成，随后等待宿主的起草步骤没有继承读取权限。若将来把等待和读取合并到同一步，须重新评估可访问的模板范围。步骤里写死的参数无法限制宿主自行提交的输入。

撤回时先查找引用该限定名的步骤，调整调用与授权，再撤销挂载。保留注册和源文件可以供后续重新挂载。独立入口按项目发布清单另行维护。

## 可运行示例：项目全局挂载

在空白临时目录下创建以下两个文件。沿用[标签能力示例](../examples/extensions/workflow-run/capabilities/normalize/capability.mjs)的契约，演示全局挂载和单步授权。已有项目请合并装配逻辑，保留原有流程和全局挂载。

**`workflow-run/capabilities/normalize/capability.mjs`**

```js
export default function normalize({ contract, defineCapability }) {
  const text = contract('label-text', value => typeof value === 'string' && !!value.trim());
  return defineCapability({
    id: 'normalize', version: 1, idempotent: true,
    inputs: { text }, outputs: { text },
    run: (_ctx, { text }) => ({ status: 'ok', outputs: { text: text.trim().toUpperCase() } }),
  });
}
```

**`workflow-run/assembly.mjs`**

```js
export default async function assemble(core, api) {
  if (api.workflowId && api.workflowId !== 'labels') return core;
  const tool = await api.loadCapability('normalize');
  api.mount('normalize', tool);
  const step = api.defineStep({
    id: 'label-convert', version: 1, idempotent: true,
    inputs: tool.inputs, outputs: tool.outputs, uses: ['core.normalize'],
    async run(ctx, inputs) {
      return { status: 'ok', outputs: await ctx.call('core.normalize', inputs) };
    },
  });
  const node = api.defineNode({
    id: 'label-format', version: 1, goal: '生成大写标签',
    inputs: step.inputs, outputs: step.outputs,
    steps: [{ id: 'apply', use: step, from: { text: 'node.text' } }],
    expose: { text: 'apply.text' },
    accept: ({ text }) => ({ pass: text === text.trim().toUpperCase() }),
  });
  api.addWorkflow(api.defineWorkflow({
    id: 'labels', entry: 'L1', inputs: node.inputs,
    nodes: [{ key: 'L1', use: node, from: { text: 'run.input.text' } }],
    transitions: [{ id: 'finish', from: 'L1', to: '$end' }],
  }));
  return core;
}
```

在该临时目录执行下列命令。使用源码时将 `workflow-run` 替换为 `node /仓库绝对路径/bin/workflow-run.mjs`。

```sh
workflow-run validate
workflow-run flow definitions
printf '%s' '{"text":" order "}' | workflow-run flow start --workflow labels --context-only --input -
```

预期 `labels` 的 `L1.apply` 获得 `core.normalize` 授权，运行完成时 `outputs.text` 为 `ORDER`。示例仅加载 `labels` 所需的扩展。增加第二条消费流程时，同步更新装配入口的目标筛选，并在新流程的具体步骤授予权限。

在临时示例中把 `uses: ['core.normalize']` 改成 `uses: []`，保留 `ctx.call`，重新启动一次。预期结果为 `status: "blocked"`，原因包含“共享能力在当前作用域不可见”。自动化检查应读取返回的 `status` 和 `reason`，仅检查进程退出码会漏掉这次阻塞。

## 读取、写入与恢复

**只读操作也有时效。** [运行器](../workflow/core/runtime/operations.mjs)恢复已完成的子调用时会复用结果。幂等声明说明能否安全重试，无法保证每次恢复都重新读取。

| 需要回答的问题 | 建议做法 |
| --- | --- |
| 当时使用了哪份材料 | 使用已记录的输出及摘要，保留当时的证据 |
| 当前宿主待办需要再看一次最新数据 | 相同输入默认复用操作。用新的 `--call-id` 发起另一次观察，详见[宿主调用](../workflow/references/graph-runner.md) |
| 现在能否发布 | 写入步骤在提交前重新读取当前依据并比较摘要或版本。T4、L4 直接复核模板，R7 复核代码。依据变化时，由节点按现有验收和返工规则处理 |
| 外部写入是否已经成功 | 有外部写入时声明 `writes: true`。仅在确定可安全重放时声明 `idempotent: true`。结果不明时核对原操作与外部回执，按 `recover` 或 `reconcile` 路径恢复，避免重复提交 |

共享能力返回操作结果或失败原因。需要业务返工时，步骤提出证据，节点校验，流程选择出口。需要等待宿主或用户时声明 `reply` 与 `resume`，等待子调用的调用方也要能续接。若待执行的写入依赖用户确认，建议将确认、版本核对和提交留在所属节点，避免把可绕过确认的写操作授权给待办。

装配指纹和业务数据版本分别核对。已授权能力的实现或有效指引变化可能阻止旧运行恢复，详见[能力指引与恢复](protocol-v3.md#能力指引与恢复)。装配一致也不能证明外部页面、工作区或模板保持原样。

## 提交前检查

- **范围**　核对目标和非目标步骤。未授权的调用应被拒绝，未独立发布的能力不应出现在独立工具清单中。
- **结果**　对照迁移前后的业务输出，验证合法输入、缺省值、非法输入和资源缺失。检查能力调用记录，确保跳过步骤时没有读取。
- **恢复**　模拟中断、重复请求和资料变化。验证能重放原证据，也能在发布前识别过期依据。写入类能力另测回执丢失与重复提交。
- **兼容**　确认旧运行的续接方式。仅需局部行为变化时使用新节点 ID，保留原节点的其他挂载位置。

在仓库根执行以下复验。项目扩展可在业务项目根运行 `workflow-run validate`，再运行自己的业务用例。

```sh
node bin/workflow-run.mjs validate
node --test tests/test-shared-pilots.mjs
npm run test:protocol
npm test
npm run test:package
```

试点覆盖范围和业务回归场景见[盘点与验收记录](workflow-v3-capability-inventory.md#试点验收记录)。如果接入需要改动声明、挂载、调度或流转规则，先按[核心规则变更](workflow-node-plugin-architecture.md#核心规则变更)处理。
