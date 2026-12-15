# 项目代码规范

项目维护一套可审阅、可复验的编码指引和检查规则。开发与审查可引用相同的资源名。管理工具使用纯数据文件，经项目装配转换为现有的 V3 指引和规则。项目可以继续使用手写的 V3 模块。

## 1. 从项目生成草稿

在业务项目根执行。使用发布包时可将下文的 `workflow-run` 替换为 `npx @rowansenne/workflow-run`。

```sh
workflow-run standards infer
workflow-run standards init
workflow-run standards preview
```

- `infer` 只读，返回建议、抽样统计和来源。它与项目画像共用命令推断，优先识别 Makefile 目标，也识别 Maven、Gradle、Node、Go 和 Python 项目约定。命令由固定模板生成，不复制脚本正文。多模块项目需核对根目录命令是否适用。
- `init` 将建议写为可编辑的草稿。目标文件有任何重名就停止。它保留原装配和其他文件，不写锁文件，不注册资源。已有项目用 `infer` 对照新线索，手动合并有用的改动。
- `preview` 校验清单并展示即将确认的**完整指引、检查参数、Agent 要求、范围、版本和摘要**。上述命令都不会运行项目脚本。工具只查找线索，团队应核实实际模块边界、技术约束和检查命令。

工具从最多 200 个候选源码路径中选取最多 60 个非测试文件分析文件命名和缩进。它跳过常见依赖目录、构建目录和工作流产物，超过 128 KiB 的文件只分析文件名。每种建议都要求至少两个可判定样本且结论一致。命名推断忽略单个小写单词。参考文件路径和命令来源供复核，代码正文和本机工具链不写入指引。

## 2. 文件与职责

[完整示例](../examples/standards/workflow-run/standards.json)使用 Node.js ESM、Git 和 node:test。示例锁仅供样例验收。新项目应生成自己的草稿并审阅。

```text
workflow-run/
  assembly.mjs              项目自己的装配入口
  standards.json            受管资源清单
  standards.lock.json       确认命令生成的版本和摘要
  guides/
    coding-style.md         命名、格式、错误处理
    architecture.md         模块归属、依赖方向、兼容要求
    testing.md              测试技术、命令与验证约定
  rules/
    whitespace.json         程序检查
    coverage.json           Agent 检查
```

清单只包含 `guides` 与 `rules` 两个数组。允许其中一个为空。数组内标识唯一，首字符为小写英文字母，其余仅允许小写英文字母、数字和短横线，遵循 V3 的保留名称限制。文件路径由标识推导，禁止符号链接。未列入的文件不会自动注册。

```json
{
  "guides": ["coding-style", "architecture", "testing"],
  "rules": ["whitespace", "coverage"]
}
```

| 用途 | 受管文件 | 项目作者应写明 | 执行和失败处理 |
| --- | --- | --- | --- |
| 开发指引 | `guides/<id>.md` | 可执行的约定、项目事实和例外 | 由步骤的 `guides` 引用。仅向命中步骤下发正文，指引本身不阻断 |
| 程序检查 | `rules/<id>.json`，`kind: "check"` | 非空参数数组 `command`，每项为非空字符串 | 在项目根运行。退出码为 0 才通过，启动失败、超时和非零退出均失败 |
| Agent 检查 | `rules/<id>.json`，`kind: "agent"` | 非空 `instruction`，写明判断标准和证据 | 在业务步骤前产生 `rule-evidence`。逐条提交 `pass` 和非空 `evidence`，例如测试位置和关键断言 |

每条规则必须明确写出布尔值 `mandatory`。未知字段、混用两种检查的字段、空正文和缺少资源均会被拒绝。管理文件只支持下述两种适用范围。

- **按需**使用 `mandatory: false`，由步骤的 `rules` 直接引用，不带 `targets`。未引用就不执行。引用后失败按该步骤的 V3 错误策略处理，默认阻塞。
- **强制**使用 `mandatory: true`，必须给出非空、无重复的 `targets`。每项为 `流程 ID.节点位置 key.步骤挂载 id`，只接受精确的业务步骤，不匹配钩子或通配符。适用范围由 V3 的 `when` 判断。命中后自动继承，步骤不能用空规则列表或 `onError: 'continue'` 绕过。

以下两份文件分别展示按需检查与限定步骤的强制检查。后者假设项目装配已包含 [inspection 示例](../examples/protocol-v3/workflow-run/assembly.mjs)。

```json
{
  "kind": "check",
  "mandatory": false,
  "command": ["git", "diff", "--check", "HEAD", "--", "."]
}
```

```json
{
  "kind": "agent",
  "mandatory": true,
  "targets": ["inspection.I1.inspect"],
  "instruction": "对照改动列出实际覆盖的测试路径和断言。若关键失败分支未覆盖，判定未通过。"
}
```

需要按输入动态判断或实现自定义逻辑时，在项目装配中单独使用 [V3 defineRule](protocol-v3.md)。手写模块由项目维护版本，不能用 JSON 注入代码。两者共享同层命名空间，重名会导致装配失败。

## 3. 确认、更新和共享

审阅 `preview` 返回的完整内容，特别是程序命令、命令指向的脚本和强制范围。由 Agent 代办时，向用户列出拟生效的约定和检查，获得对该版本的明确确认后才执行下一条命令。不要将推断和确认串成自动操作。

```sh
workflow-run standards approve --confirm <审阅过的完整摘要>
workflow-run standards check
```

确认会重新读取文件，比对 SHA-256 摘要，只更新锁文件。摘要覆盖清单顺序、指引正文、规则数据和版本。JSON 键顺序与排版、Markdown 中的 CRLF 与 LF 差异不影响结果。所有受管资源共用一个正整数版本。首次为 1，重复确认相同内容保持原版本，变更后重新确认时加 1。旧摘要和 `--yes` 不能替代当次确认。

日常修改直接编辑清单和源文件，依次预览、审阅、确认和校验。删除资源时同时移除引用。将清单、受管文件、锁文件和项目装配一起纳入团队版本管理。不要手改或重建锁文件来跳过审阅。锁文件用于检测内容变化，不验证审批人身份，也不锁定检查程序、依赖或业务源码。项目脚本变更仍需代码审查。对已注册规范的项目，变更前应完成进行中的运行，或保留原装配和原版规范用于续接。

## 4. 注册与使用

项目的 [assembly.mjs](../examples/standards/workflow-run/assembly.mjs) 显式选择注册。已有装配在添加项目流程后调用一次 `withStandards`，保留原有逻辑和 `standalone` 导出。

```js
export default function assemble(core, _api, { withStandards }) {
  return withStandards(core);
}
```

项目装配会核对受管文件与锁的一致性，将资源注册为 `core.<id>`，并检查强制目标是否存在。清单声明、确认和步骤引用是三个独立操作。示例只注册按需资源，七条内置流程保持原样。步骤可按现有 V3 协议在实现或挂载的一处声明 `guides: ['core.coding-style']`、`rules: ['core.coverage']`。共享同一份指引时直接复用限定名。

```sh
workflow-run standards check
workflow-run validate
workflow-run standards run whitespace
```

- 前两项适合加入 CI。`standards check` 单独检查数据与锁，草稿、缺失和漂移返回非零。它不导入项目装配。`validate` 检查实际装配，已接入时还会发现无效目标、引用和重名。安装和升级复用装配检查。
- `standards run <id>` 单独执行一条已确认的程序检查，适合在接入流程前验证命令。它不推进流程、不代填 Agent 证据。失败返回非零。示例 Git 命令检查相对 HEAD 的已跟踪改动，未跟踪文件不在范围内。
- 检查使用参数数组，执行时限 120 秒，输出缓冲上限 8 MiB。手动运行失败时返回末尾最多 4096 个字符的诊断，流程只记录失败摘要。只提交可信的只读检查。工具按当前用户权限执行，没有文件系统沙箱。命令参数可能出现在诊断信息中，禁止写入凭据。

仓库内运行 `node --test tests/test-standards.mjs` 验证推断、锁定、防覆盖、范围、程序失败、举证和版本变更。用 `node bin/workflow-run.mjs validate --project-root examples/standards` 校验随包示例。

## 5. 在开发与审查中启用代码风格检查

需要自动检查并保留本轮证据时，用 [withCodeStyle 装配示例](../examples/code-style/workflow-run/assembly.mjs) 代替单独调用 `withStandards`。该入口已经注册已有指引和规则。仅使用 `withStandards` 的项目保持原行为。已有自定义装配时保留原有的其他扩展和独立发布清单。

```js
export default function assemble(core, _api, { withCodeStyle }) {
  return withCodeStyle(core, {
    workflows: ['feature', 'devQ', 'bug', 'project-review'],
    rules: [{ id: 'trailing-space', scope: 'files', include: ['*.js', '*.mjs'], format: 'eslint' }],
  });
}
```

### 项目接入

1. 在 `standards.json` 登记 `coding-style` 指引和要执行的检查规则。沿用现有 `kind: "check"`、`mandatory: false` 格式。参考[检查声明](../examples/code-style/workflow-run/rules/trailing-space.json)及[只读示例脚本](../examples/code-style/workflow-run/check-style.mjs)。示例脚本只检查行尾空白，无需安装 ESLint。
2. 审阅脚本和 `standards preview` 的结果，按上文确认并锁定。只对已审阅的只读工具启用自动检查。按参数数组去重，禁止选取强制规则及其同命令副本。Agent 语义检查仍通过原有的 `rules` 和举证机制执行。
3. 在项目装配中指定流程与检查清单。可以先只填 `['devQ']`。配置会替换所选流程中的完整节点，使用带 `-with-style` 后缀的新 ID。已有自定义替换时须由自定义节点显式接入，装配不会覆盖项目节点。旧运行请使用原装配和原版规范续接。
4. 执行 `workflow-run standards check`、`workflow-run validate` 和 `workflow-run flow definitions`。确认指定的 `styleCheck` 步骤持有 `core.codeStyleCheck`。这三条命令均不运行风格检查脚本。能力不独立发布，宿主待办不获得命令执行权限。

### 范围和流转

| 流程 | 指引下发 | 自动检查 | 违规处理 |
| --- | --- | --- | --- |
| feature | F5.implement | F6.styleCheck 检查相对开工基线的本轮文件 | 回到 F5 修正，再回归和逐项验收 |
| devQ | Q2.implement | Q3.styleCheck 使用 Q2 核对后的本轮路径 | 回到 Q2 修正，再按任务单验证 |
| bug | B3.implement | B4.styleCheck 对比本轮快照的合并基点和工作区，包含未跟踪文件 | 回到 B3 修正，仍需用原失败断言复验 |
| project-review | R2.understand | R3.styleCheck 只传 R1 的 `scope.review` 路径 | 精读和复核步骤取得报告，由审查者核实，不自动改代码 |

`scope: "files"` 要求已确认的命令以单独的 `--` 参数结束。检查器将匹配 `include` 的项目相对路径作为独立参数追加，每项以 `./` 开头。缺省匹配全部适用文件。排除已删除文件，拒绝越界、软链接、目录及含通配符等无法安全传递的路径。不将原有未动文件算成本轮修改。bug 按 Git 差异检查，可能包含开工前的工作区修改。文件内的历史问题不会按改动行过滤。使用 `standards run` 时没有本轮文件清单，不能代替流程验收。

`scope: "project"` 只按原参数执行项目自己的检查命令，实际覆盖面由该命令决定。禁止搭配 `include` 或用于 project-review。启用文件级工具前确认它遵守传入路径，避免写死全项目扫描参数。规则由装配固定，步骤只提交代码版本和范围。装配配置参与恢复校验，规范锁覆盖受管资源。脚本、依赖和项目装配仍需团队审查。框架拒绝常见写入参数，但**没有系统级沙箱**。检查前后对比快照不覆盖忽略的文件、外部服务等副作用，也不会自动回滚修改。

### 阅读结果

[能力实现](../workflow/capabilities/code-style-check/capability.mjs)返回 `report`，含代码摘要、规范版本与摘要、状态统计和逐条结果。开发验证通过后记录在 `verification.style`，审查时记录在 `comparison.style`。工具的原始输出不写入报告。

- `format: "exit"` 为默认值。适用于约定退出码 0 表示通过、1 表示违规的检查器。工具退出码语义不同请由项目脚本先做转换。
- `format: "eslint"` 要求标准输出为 ESLint 格式的 JSON 数组。文件模式要求逐项覆盖提交路径。每条规则最多记录 100 个问题，每条消息最多 400 个字符。工具输出可能包含代码片段，请确认诊断内容可入库。
- `passed` 表示已执行并通过。`not_applicable` 表示没有适用文件，跳过该命令。两者均不替代回归和原有验收。
- `failed` 表示违规。`error` 表示环境或结果格式异常，阻塞后核对工具并重试。启动异常、超时和其他异常退出码都属于后者。
- `stale` 表示代码或规范已变化，当前证据不可用。检查工具是否意外写入，恢复原版后重试或用最新版本重新启动。已确认新规范后不能复用旧证据。

从源码可执行 `node bin/workflow-run.mjs validate --project-root examples/code-style` 校验示例，执行 `node --test tests/test-code-style.mjs` 在临时 Git 项目中验证四条流程。
