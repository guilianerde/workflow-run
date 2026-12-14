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
