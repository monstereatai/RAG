# B14 消息体验验收

| 子项 | 证据 |
| --- | --- |
| B14.01 Markdown/表格/代码复制/图片/TTS | 既有 `AssistantMarkdown` + `qa-ops-view` copy/TTS |
| B14.02 真实引用标签/摘要 | `referenceLabel` 优先 `citationLabel`；`referenceExcerpt` |
| B14.03 Bad Case 绑定 message/run/queryLog | `submitConversationBadCase` 传 `messageId/runId/queryLogId`；RUN_FINISHED 写入消息 |
| B14.04 重试语义 | `RETRY_AS_NEW_TURN_LABEL` = 追加新轮次，非历史分支编辑 |
| B14.05 定向测试 | `qa-ops-view-utils.spec.ts` |
