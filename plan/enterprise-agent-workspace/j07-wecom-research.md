# J07 企业微信接入调研（查阅日期 2026-11-30）

| 主题 | 官方链接 | 记录要点 |
| --- | --- | --- |
| 帮助中心·长连接配置 | https://open.work.weixin.qq.com/help2/pc/cat?doc_id=21661 | wss 主动外连；`aibot_subscribe` 用 BotID+Secret；30s ping；流式 `finish=true`；免公网 URL/Token/AES |
| 开发者·智能机器人长连接 | https://developer.work.weixin.qq.com/document/path/101463 | API 模式选「长连接」；Secret≠回调 Token/AES；单 bot 单连接；`aibot_msg_callback` / `aibot_respond_msg` / 模板卡片 / ping |
| 开发者中心总览 | https://developer.work.weixin.qq.com/document | 智能机器人主动回复 / 回调能力入口 |

## 后台拿凭证（主人操作）

1. 企业微信管理后台 → **智能机器人** → 目标机器人配置页  
2. 开启 **API 模式**，接入方式选 **长连接**（与「设置接收消息 URL」互斥）  
3. 复制页面上的 **BotID**、**Secret（长连接专用）**  
4. 写入 `apps/rag-api/.env`：`WECOM_BOT_ID` / `WECOM_BOT_SECRET`（勿提交）  
5. 本机：`cd apps/rag-api && npm run smoke:wecom:aibot` → 期望 `errcode=0`

> Secret 是长连接专用密钥，**不是** 回调模式的 Token / EncodingAESKey。  
> 当前 `.env` 已有字段但 live 返回 **853000 invalid bot_id or secret** → 多半未开长连接 API、抄错/过期，或混用了回调密钥；按上面步骤重新复制后覆盖即可。

## 本仓实现对照

| 官方机制 | 本仓 |
| --- | --- |
| `wss://openws.work.weixin.qq.com` | `WECOM_AIBOT_WS_URL` 默认同址 |
| `aibot_subscribe` + bot_id/secret | `wecom-aibot-session.ts` / `smoke:wecom:aibot` |
| 30s `ping` | `WeComAibotLiveSession` 常驻心跳 |
| `aibot_msg_callback` | Nest 常驻 session → `ingestWeComAibot` → E10 intake |
| `aibot_respond_msg` 流式 / 模板卡片 | `respondText` + `respondTemplateCard`（分开发，非组合体） |
| `aibot_event_callback` | `onEvent`：enter_chat 欢迎 / template_card_event 更新卡 / disconnected |
| `aibot_respond_welcome_msg` / `update_msg` | `respondWelcome` / `respondUpdateCard` |
| 单 bot 单连接 | 会话 start 前 `stop()` 旧连接 |

**联调**：DNS 已通；`check:blocker-readiness` 在 smoke≠passed 时 **不** 标 unlockable。真群 @ 后 `record:im-group-at` → `unlock:im-live --apply`。
