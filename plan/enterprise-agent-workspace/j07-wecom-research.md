# J07 企业微信接入调研（查阅日期 2026-11-30）

| 主题 | 官方链接 | 记录要点 |
| --- | --- | --- |
| 智能机器人长连接 | https://developer.work.weixin.qq.com/document/path/101463 | `wss://openws.work.weixin.qq.com`；`aibot_subscribe` / `aibot_msg_callback` / `aibot_respond_msg`；30s ping；单 bot 单连接 |
| 开发者中心总览 | https://developer.work.weixin.qq.com/document | 智能机器人主动回复 / 回调能力入口 |

**本仓复用**：同上 channel 归一化与 webhook 安全；`wecom-aibot-session.ts` + `npm run smoke:wecom:aibot`。  
**凭证**：主人 `.env` 已具备 `WECOM_BOT_ID` / `WECOM_BOT_SECRET`（智能机器人长连接，非 Token/AES 回调）。  
**联调**：`check:blocker-readiness` 已将 J08.05/J09.05 标为 unlockable；live subscribe 需本机可解析 `openws.work.weixin.qq.com`。
