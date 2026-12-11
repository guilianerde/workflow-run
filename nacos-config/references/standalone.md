# 读取 Nacos 配置

根据项目配置确认环境、Data ID、Namespace 和 Group。连接名来自本单元的 `config.json`。也可以在请求的 `files` 数组传入本地配置路径，并用 `profile` 指定环境。

```json
{"request":{"conn":"test","dataId":"flags.json","key":"pay.enabled"}}
```

将命名输入保存为 `request.json`。独立查询使用 `node <skills>/workflow/scripts/resolve.mjs tools nacos-config --input request.json`。在流程步骤中将相同输入传给获准的挂载名。输出的 `result.values` 包含脱敏的键值，`result.source` 记录读取时间、环境和内容摘要。连接配置见[连接说明](connection.md)。
