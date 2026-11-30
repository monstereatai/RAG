# J07 企业微信接入调研（查阅日期 2026-11-30）

| 主题 | 官方链接 | 记录要点 |
| --- | --- | --- |
| 智能机器人长连接 | https://developer.work.weixin.qq.com/document/path/101463 | `wss://openws.work.weixin.qq.com`；`aibot_subscribe` / `aibot_msg_callback` / `aibot_respond_msg`；30s ping；单 bot 单连接 |
| 开发者中心总览 | https://developer.work.weixin.qq.com/document | 智能机器人主动回复 / 回调能力入口 |

**本仓复用**：同上 channel 归一化与 webhook 安全。  
**阻塞**：BotID/Secret 待主人提供后才能做 J08/J09 联调。
