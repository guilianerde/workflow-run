# 查询数据库

使用项目已配置的连接名。将下列命名输入保存为 `request.json`，独立查询使用 `node <skills>/workflow/scripts/resolve.mjs tools database-query --input request.json`。流程内使用当前步骤获准的挂载名。

```json
{"request":{"conn":"dev","sql":"SELECT status, COUNT(*) FROM orders GROUP BY status","limit":20}}
```

查询表结构可改传 `{"request":{"conn":"dev","tables":["orders"],"indexes":true}}`。SQL 和表结构查询共用只读执行策略与脱敏。将 `result` 中的连接、列名和结果作为证据。连接账号、口令或未脱敏的原始记录无需加入答复。
