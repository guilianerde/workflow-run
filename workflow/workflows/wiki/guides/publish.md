若 pending.data.readOnly 为 true，只读核对原站点、目标页面、版本、标题与已发布正文，禁止再次上传，无法确认时停止。

首次发布时，以当前待办的页面 ID、站点、版本和 XHTML 摘要为准，按 md-to-wiki 的 references/upload.md 执行 MCP 通道。写入前再次核对版本。网络中断时先读回检查，避免重复上传。核对版本恰好加一，返回回执，由运行器写回 Markdown 发布记录。
