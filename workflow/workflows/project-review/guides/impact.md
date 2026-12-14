## 第 5 步 — 影响面分析

改动是否影响其他调用方/模块。优先沿代码查证，当前步骤获准使用 CodeGraph 时可辅助分析：列出受影响的接口、MQ 消费者、定时任务、测试、表和配置 key，报告「影响面」按入口归纳并带文件:行号。Spring 注入、AOP、MyBatis XML、MQ topic、配置 key 图谱看不到，照常 grep（见 `<skills>/workflow/references/codegraph.md`）。查不到调用方的符号不能当作安全，要明说"未确认"。
