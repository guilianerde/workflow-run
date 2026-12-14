# 动态控制面验收

## V3 接入验收

**2026-12-13 验收通过，正式冻结 V3 核心接入规范。** 下表记录 32 个验收场景。`npm run test:protocol` 在 Node.js 24.21.0 上通过 34 项，同一组测试在最低支持版本 22.13.0 上也全部通过。38 个位置的输出映射均归节点所有，15 条返工边的出发节点均声明了证据校验。四个装配校验命令全部通过。

2026-12-13 在 macOS、Node.js 24.21.0 本地工作树复验。7 条内置流程、38 个节点位置、65 个业务步骤和 54 条转移边通过装配校验。全量 389 项，388 项通过，0 项失败，1 项 Windows 批处理用例按平台跳过。离线安装发布包并执行独立项目样例通过。没有使用生产系统、真实模型或执行线上发布。

[接入协议](protocol-v3.md) · [改造前审计](workflow-integration-audit.md) · [四类模块示例](../examples/extensions/workflow-run/assembly.mjs)

在仓库根执行以下命令。完整回归使用临时项目和本地替身。Windows 批处理验证留给 Windows CI。

```sh
node bin/workflow-run.mjs validate
node bin/workflow-run.mjs validate --project-root examples/extensions
node bin/workflow-run.mjs validate --project-root examples/standards
node bin/workflow-run.mjs validate --project-root examples/protocol-v3
npm run test:protocol
npm test
npm run test:package
```

下面列出场景与复验入口。测试文件名均相对于 `tests/`。打包分发的示例可独立使用，测试源码留在开发仓库。

| 编号 | 验收行为 | 复验入口 |
| --- | --- | --- |
| 01 | 项目自行新增 labels 流程，将带空格的 demo 转成 DEMO | test-package.mjs、test-v3-assembly.mjs |
| 02 | 在 A 与结束出口之间插入 B，重连后按 A、B 执行 | test-v3-assembly.mjs |
| 03 | 替换完整节点并保留位置，节点内的步骤切换到全局能力 | test-v3-assembly.mjs |
| 04 | 删除仍被引用的位置、缺失生产者、错误绑定均定位到声明 | test-v3-assembly.mjs、test-plugin-runner.mjs |
| 05 | after 优先于 order，依赖环拒绝装配 | test-v3-assembly.mjs、test-plugin-runner.mjs |
| 06 | 节点能力移到全局后更新授权，调用仍成功 | test-v3-assembly.mjs |
| 07 | 临时项目在安装、升级后保留能力和装配 | test-v3-assembly.mjs |
| 08 | 撤回独立入口后仍能在授权步骤调用 | test-v3-assembly.mjs、test-query-tools.mjs |
| 09 | 跨流程或跨节点直接导入私有文件被拒绝 | test-protocol-v3.mjs、test-v3-assembly.mjs |
| 10 | 同源字段同步修订，失效结果进入历史，启动快照和上游不被改写 | test-v3-assembly.mjs、test-plugin-runner.mjs |
| 11 | 两份版本号相同、命令不同的规则不能续接同一请求 | test-v3-assembly.mjs |
| 12 | 其他流程的私有改动、入口附加注释不影响当前运行 | test-v3-assembly.mjs、test-plugin-runner.mjs |
| 13 | 重复回执与中断重放不重复写入，结果不明时停止 | test-plugin-runner.mjs、test-upload.mjs、test-workflow-core.mjs、test-v3-assembly.mjs |
| 14 | 未授权调用在执行前拒绝，嵌套调用保持受限 | test-query-tools.mjs、test-plugin-runner.mjs |
| 15 | 通过管道返回 320,000 个字符的待办指引，可完整解析 | test-v3-assembly.mjs |
| 16 | 同一运行器推进七条流程，审查和文档归档只登记发布事务 | test-plugin-runner.mjs、test-devq.mjs、test-workflow-core.mjs、test-protocol-v3.mjs、test-upload.mjs |
| 17 | 注册定义只读，拒绝越级编辑及沿用原 ID 改写 | test-v3-assembly.mjs |
| 18 | 拒绝无版本节点、同 ID 不同版本、不同闭包及模块定义冲突 | test-v3-assembly.mjs |
| 19 | 公共节点升级对所有引用生效，替换为新节点只影响所选位置 | test-v3-assembly.mjs |
| 20 | 跨流程复用相同节点指引和步骤授权，业务输入、上层资源分别绑定，升级后拒绝误续接 | test-v3-assembly.mjs |
| 21 | 同一流程内复用节点时，单独授权必须替换为新节点，宿主待办和实际调用权限一致 | test-v3-assembly.mjs |
| 22 | 业务检查失败时，钩子的成功结果不能代替节点结果，挂载位置声明 expose 被拒绝 | test-v3-freeze.mjs |
| 23 | 钩子可读同层和上层启动结果，不能访问下层资源、私有步骤或提交返工 | test-v3-freeze.mjs |
| 24 | 节点先校验返工证据，失败时不调用转移条件，流程只收到公开数据 | test-v3-freeze.mjs |
| 25 | 编辑器、直接构造、同步门面及项目入口一致拒绝改写已注册模块 | test-v3-freeze.mjs |
| 26 | 四类定义仅注册时不执行，撤回后可再挂载 | test-v3-freeze.mjs |
| 27 | 撤回 labels 保留源码，完整校验仍检查已停用流程 | test-v3-freeze.mjs |
| 28 | 同进程重载节点和子依赖后，SDK 与 CLI 都拒绝按新定义续接旧待办 | test-v3-freeze.mjs |
| 29 | 目标加载跳过无关流程，完整校验加载所有已登记流程 | test-v3-freeze.mjs |
| 30 | 公开 SDK 和编辑器接口清单固定，撤回最后一个流程后可查询空装配 | test-v3-freeze.mjs |
| 31 | 其他流程的私有源码变更不影响本流程，独立能力的子依赖更新后生效 | test-v3-freeze.mjs |
| 32 | 按目标启动和完整校验都拒绝冒用未选中的内置节点、步骤和能力 ID | test-v3-freeze.mjs |

### 2026-12-14 模块归属与依赖边界复验

保留上面的冻结基线。经两轮确认，本次补充[私有资源与导入边界](protocol-v3.md#私有资源与导入边界)，协议版本仍为 3，公开 SDK、编辑器接口和七条流程的路线保持不变。当前装配包含 38 个节点位置、70 个业务步骤、58 条转移边。联调清单契约已移至 feature 流程的共享目录。

新增 8 项回归，位于开发仓库的 `tests/test-v3-freeze.mjs`，随 `npm run test:protocol` 和 `npm test` 执行。

| 检查 | 验收依据 |
| --- | --- |
| 模块所有权 | B2 同名目录覆盖在安装前、CLI、同步 SDK 和按目标装配时均被拒绝。未挂载的其他节点不能为当前节点的目录提供注册依据 |
| 私有指引 | 内联步骤不继承同名文件，即使存在未使用的导入。跨流程共享节点的独立步骤读取同一份指引，局部同名目录被拒绝 |
| 依赖方向 | 拒绝跨流程、跨节点、穿透私有步骤、转发私有入口及直接执行能力。覆盖 JS 中间文件、重导出、带注释和转义的字面量导入、升级和独立工具入口 |
| 原有接入 | 已有合法项目能安装和升级，新 ID 替换、公开入口、共享代码、授权调用和按需加载均可用 |

macOS arm64 上，Node.js 24.21.0 协议专项 42 项全部通过。全量 405 项，404 通过，0 失败，1 项 Windows 批处理测试按平台跳过。Node.js 22.13.0 协议与联调专项 45 项全部通过。内置装配、三个示例项目、内置 ID 索引和离线打包安装、升级、卸载均通过。专项与全量用例有重叠。

首次打包检查发现业务审查报告链接到了未分发的测试文件，已改用仓库相对路径说明。一次并发回归中 Nacos CLI 用例出现 `EPIPE`，单独复跑该文件 17 项和随后全量复跑均通过，保留原断言。未发布 npm 包。

### 2026-12-14 数据契约身份复验

经两轮确认，按[数据契约的身份与复用](protocol-v3.md#数据契约的身份与复用)补充实现与验收。V3 公开 SDK 的 19 个导出、装配编辑器的 11 个入口及流程编辑器的 10 个入口保持不变。运行调度、授权与业务验收规则未修改。

七条内置流程共登记 59 个契约身份。功能开发 F6 和缺陷修复 B1、B4 共用 [verification-reply 的定义](../workflow/shared/modules.mjs)，原有回执格式和校验逻辑保持不变。仓库 `tests/test-v3-freeze.mjs` 新增 8 项回归。

| 检查 | 验收依据 |
| --- | --- |
| 唯一性与归属 | 用相同源码分别创建下限为 1 和 10 的闭包，装配报出冲突端口和首次登记位置。两个下限都为 1 的独立闭包同样拒绝。失败的注册不会占用新身份 |
| 复用与只读 | 同一校验函数可用于必需、可选及回执端口。声明后不能更改 ID、版本或校验函数。不同项目可独立使用相同 ID 和版本 |
| 注册范围 | 核心和流程钩子、节点、步骤、共享及独立能力均参与对应装配的校验。登记后停用的定义仍受检查。独立工具列表无需执行能力，调用前拒绝内部冲突 |
| 入口与恢复 | 默认装配与自定义 `--assembly` 均可和项目能力共享契约文件。不同版本独立登记、直接连接被拒绝。升级后 CLI 和 SDK 拒绝按新版本续接旧待办，历史记录保留。无关能力不影响恢复 |

macOS arm64 上，Node.js 24.21.0 全量 413 项，412 通过，0 失败，1 项 Windows 批处理测试按平台跳过。协议专项 50 项全部通过。Node.js 22.13.0 协议、独立声明和查询工具专项 57 项全部通过。内置装配、三个示例项目、内置 ID 索引、离线打包安装、升级与卸载通过。专项与全量用例有重叠。未发布 npm 包。

### 2026-12-14 未挂载节点与能力指引复验

经两轮确认，两项治理分别实现，统一验收。公开 SDK、装配编辑器、流程编辑器仍分别为 19、11、10 个入口。七条内置流程覆盖 38 个节点位置、70 个业务步骤和 58 条转移边，内置 ID 索引一致。

- [分阶段校验](protocol-v3.md#分阶段校验)覆盖直接声明、显式注册、流程自动登记和项目全量校验。非法字段、调度条件、内部端口、资源和混合依赖环均被拒绝。失败后可用原 ID 注册正确声明。合法钩子依赖和上层能力在装配时解析，缺失时拒绝装配。
- [能力指引与恢复](protocol-v3.md#能力指引与恢复)覆盖用途、路径、正文、指引增删和独立发布开关。旧运行拒绝读取执行上下文、调用、答复、继续、重试及外部结果核对，历史状态不变。恢复原指引可完成旧待办。六流程隔离用例中，三层步骤授权、启动和进入钩子授权均触发保护，仅挂载未授权的流程可恢复。

仓库 `tests/test-v3-freeze.mjs` 新增四项回归。macOS arm64 上 Node.js 24.21.0 全量 417 项，416 通过，0 失败，1 项 Windows 批处理测试按平台跳过。Node.js 22.13.0 和 24.21.0 协议专项各 54 项全部通过。内置装配与三个示例项目均通过 `validate`，离线打包安装、升级和卸载通过。未发布 npm 包。

### 升级注意事项

- 节点版本必填。原先按位置编辑步骤的装配改为修改节点源定义或挂载新 ID 的节点，参考[迁移步骤](protocol-v3.md#迁移旧装配)。
- 使用 `flow list` 和 `flow show` 查看旧图运行。续接旧图要保留原装配与原版运行器，V3 不改写旧状态。
- 自定义模块将原先读取的完整运行输入、启动结果和入边信息迁入 `from`。同名同版本却有不同实现或端口的定义需要拆分身份。使用 `assemble(core, api, integrations)` 取得通用编辑器和业务适配器。
- 独立项目能力放在 `workflow-run/capabilities/<id>/`。检查全量声明用 `validate`，查看节点候选和步骤授权用 `flow definitions`。项目装配是受信任的 ESM，校验不会阻止代码直接访问系统资源。
- 旧需求归档保留原历史。新图运行的正式审查、技术方案与上线方案只在归档中跟踪 `archive`，进度和返工信息以图运行为准。

## V2 接入协议复验（历史记录）

V2 覆盖 7 条流程、38 个节点位置和 65 个业务步骤。运行 `node bin/workflow-run.mjs validate` 可查看注册结果。跨宿主测试使用同一临时 Git 项目的 Claude 和 Codex 安装副本。四个开发与审查首步的当前上下文包含当步指引，实测为 feature 1,345 字节、bug 1,101 字节、devQ 951 字节、project-review 2,296 字节。这里测量 UTF-8 JSON 序列化大小。

- 错误装配在安装写入前被拒绝。对有效装配提交规则证据后，可换宿主继续原待办。变更可执行模块版本后，旧装配摘要校验阻止误续接。
- 独立审查各步使用单独的指引文件。技术与上线方案覆盖缺模板恢复、分支变化返工与同一回执重放。
- Wiki 使用本地 HTTP 服务和模拟的 MCP 回执验证用户拒绝、版本冲突、上传次数与源文件发布记录。

[接入契约与复验命令](protocol-v3.md)

## 3.0.0 基线验收

2026-12-12 在 macOS arm64、Node.js 24.21.0 验收本地工作树，基线提交为 `dbe3975`。验收对象为 feature、bug、devQ 和 project-review。使用独立的临时 Git 项目、实际安装的 CLI 和仓库的本地 DocNexus 测试包。修复后全量回归共 347 项，346 项通过，0 项失败，1 项 Windows 批处理测试按平台跳过。

| 验收项 | 验证方法与结果 |
| --- | --- |
| 当前步骤上下文 | 在同一项目启动四个带不同任务文本的运行。Claude 安装目录的启动结果与 Codex 安装目录的 `context` 结果逐项相等。由另一目录推进 feature 后，另外三个待办保持原值。F1 的评审收到上一步草案，其中已无上一步的提示词和原始任务文本。 |
| 步骤授权 | 默认 R2 可查询 `workflow.knowledge`，R3 的同名调用被拒绝。B2 的 Nacos 测试装配只在授权时返回指引路径。两个并发的相同请求只产生一次本地 HTTP 读取，B3 重放旧请求增加零次读取。单元独立发布和流程内授权均单独覆盖。 |
| 中断恢复 | 重新创建运行器后，嵌套查询逐层回到父待办。报告写入中断保留原归档操作。另在报告已发布、完成状态尚未写入时注入失败，更改代码和排除范围后，在同一图运行复审并生成 v2，原报告可从归档路径读回。 |
| 跨流程复用 | feature F7、bug B5 与独立审查 R4 复用审查任务和 `{blockers,notes}` 回执。三条流程分别通过正常交付路径，开发流程仍核对本轮代码和验证快照。 |
| 分发与入口 | `npm pack` 生成的包可离线安装并运行。Codex、Claude 的安装副本中，四个相关宿主入口的正文逐字节相同。三个查询单元通过工具目录或步骤授权使用。 |

### 基线加载量

下表为同一次安装样例的首个待办。数值为相同运行的 CLI 返回对象重新序列化为 UTF-8 JSON 后的字节数。源码范围、任务文本、查询结果和运行历史均会影响数值。

| 流程及首个待办 | 当前上下文（字节） | 完整状态（字节） | 当前授权 |
| --- | ---: | ---: | --- |
| feature · F1 understand | 1035 | 4321 | core.knowledge、node.glossary |
| bug · B1 case | 813 | 3419 | 空 |
| devQ · Q1 inspectContext | 705 | 4197 | 空 |
| project-review · R1 scope | 799 | 3484 | 空 |

安装后的入口大小为 workflow 2,688 字节、dev 4,170 字节、devq 1,998 字节、project-review 3,089 字节。改造前 workflow 为 11,578 字节，project-review 为 7,590 字节。

抽查运行器进程对安装目录的同步文件读取时，四条流程的首个待办均读取了三个已安装查询单元的 `capability.mjs` 以完成注册校验，读取的 Skill 入口正文和参考指南均为 0 份。只发布 Nacos 时，列工具目录读取 0 份指南，显式获取其指引读取 1 份。宿主可发现已安装的独立 Skill，再根据待办读取资料。部分参考文件包含多个步骤，例如 R1–R5 共用的审查方法，读取整份文件会带入其余小节。实际模型会话的选读和 token 消耗归入触发评估待办。

### 基线修复和复验

验收发现 R7 原先用已有报告判断本轮是否发布。报告发布成功后若写入完成状态失败，代码变化触发复审，新草稿会与旧草稿冲突。发布记录现绑定 R7 的访问轮次。原轮次可复用发布回执，新轮次按本轮范围生成交接材料，并重新执行快照、模板和覆盖检查。宿主运行指南也补齐了恢复命令的 `--context-only` 参数。

`npm test` 运行包括发布包在内的全量测试。以下命令可单独复验本次新增的宿主接续和审查恢复场景。

```sh
node --test tests/test-host-context.mjs
node --test --test-name-pattern='安装后的独立审查|审查报告已经发布' tests/test-workflow-core.mjs
node --test tests/test-query-tools.mjs tests/test-plugin-runner.mjs
```

[运行器使用指引](../workflow/references/graph-runner.md) · [接入规范](development.md#新增入口能力或步骤指引)
