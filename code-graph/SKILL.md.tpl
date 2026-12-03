---
name: code-graph
description: "Answer structural questions about this project's source code from a pre-built code graph (CodeGraph index in .codegraph/): blast radius of a branch diff or of one method (which HTTP routes, MQ consumers, scheduled jobs, tests, SQL tables and config keys are reached), who calls a method, where an MQ topic is produced and consumed, which scheduled jobs exist, which MyBatis statements touch a table. Use when the user asks 改这个会影响哪些接口 / 这个分支的影响面 / 谁调用了这个方法 / 这个方法从哪些入口进来 / 这个 topic 谁在发谁在消费 / 有哪些定时任务 / 这张表在哪些 SQL 里用到 / 影响面分析 / blast radius / who calls X / impact of this change. Also used by dev, project-review and the doc skills for impact analysis. Read-only. Not for changing code (dev), full code review (project-review) or querying table data (database-query)."
---

# Code Graph

按[代码图谱查询指引](references/standalone.md)选择查询命令并核对源码或索引。
