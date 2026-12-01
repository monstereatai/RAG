# J04 钉钉接入调研（查阅日期 2026-11-30）

| 主题 | 官方链接 | 记录要点 |
| --- | --- | --- |
| 机器人接收消息 | https://open.dingtalk.com/document/dingstart/robot-receive-message | 文档更新于 **2026-11-25**；支持 Stream / HTTP；Stream topic 固定 `/v1.0/im/bot/messages/get` |
| Stream 模式说明 | https://help.dingtalk.io/zh/open/development/introduction-to-stream-mode | WebSocket 反向连接；零公网 IP；ClientId/ClientSecret 鉴权 |
| 配置 Stream 推送 | https://open.dingtalk.com/document/development/configure-stream-push.md | 开发配置 > 事件订阅 > Stream |
| 配置企业机器人 | https://help.dingtalk.io/zh/open/dingstart/configure-the-robot-application | 消息接收模式选 Stream |
| 单聊回复 | https://help.dingtalk.io/zh/open/development/the-application-robot-in-the-enterprise-sends-a-single-chat | sessionWebhook / OpenAPI 发消息 |

**本仓复用**：`channel-message.ts`、`channel-webhook-security.ts`、`external-identity-bind.ts`。  
**实现**：`dingtalk-stream-session.ts`（gateway open + WS + CALLBACK ACK + sessionWebhook ack）已挂 Nest；sessionWebhook 过期时 `buildDingTalkSignedWebhookUrl` → 群机器人出站兜底；`npm run smoke:dingtalk:stream` / `smoke:dingtalk:outbound`。  
**阻塞**：`.env` 仍缺 `DINGTALK_CLIENT_ID` / `CLIENT_SECRET` / `TEST_CONVERSATION_ID`（出站 webhook 不能收 @）。
