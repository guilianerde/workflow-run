# 查询代码关系

选择与问题匹配的操作，将命名输入保存为 `request.json`。独立查询使用 `node <skills>/workflow/scripts/resolve.mjs tools code-graph --input request.json`。流程内使用当前步骤获准的挂载名。

| 问题 | 命名输入 |
| --- | --- |
| 哪些 SQL 引用了这张表 | `{"request":{"command":"tables","table":"orders"}}` |
| 哪些入口会调用这个方法 | `{"request":{"command":"entry","symbol":"OrderService.pay"}}` |
| 分支变更影响了哪些入口 | `{"request":{"command":"impact","base":"main"}}` |
| 谁发送或消费指定消息 | `{"request":{"command":"mq","topic":"pay-callback"}}` |
| 项目有哪些定时任务 | `{"request":{"command":"jobs"}}` |

`status` 返回索引和库的可用性。调用方和影响面依赖项目索引，MQ、任务和表引用可扫描源码。引用 `result` 给出的文件位置核对结论。
