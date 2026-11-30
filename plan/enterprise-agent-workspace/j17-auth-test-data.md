# J17.01 — 授权测试数据包（准备态）

**状态**：准备完成 / **live 企业仍 blocked**（缺主人真实测试企业与入站凭证）  
**用途**：凭证到位后按本表填实值；不以 mock 冒充 J17.01 完成。

## 钉钉测试包

| 字段 | 来源 | 填值位置 | 现状 |
| --- | --- | --- | --- |
| 测试企业 corp / 应用 | 钉钉开放平台 | 运维台账 | ☐ 待主人 |
| `DINGTALK_CLIENT_ID` | 企业内部应用 | `apps/rag-api/.env` | ☐ |
| `DINGTALK_CLIENT_SECRET` | 同上（或 `secret://`） | `.env` / 金库 | ☐ |
| Stream topic | `/v1.0/im/bot/messages/get` | 应用订阅 | ☐ |
| 测试群 | 专用联调群（非生产） | `DINGTALK_TEST_CONVERSATION_ID` | ☐ |
| @ 机器人账号 | 测试群成员 | 台账 | ☐ |
| 出站 webhook | 群机器人 | `DINGTALK_WEBHOOK_URL` | ☑ 已 live |

## 企业微信测试包

| 字段 | 来源 | 填值位置 | 现状 |
| --- | --- | --- | --- |
| `WECOM_BOT_ID` / `WECOM_BOT_SECRET` | 智能机器人长连接（推荐） | `apps/rag-api/.env` | ☑ 已填；live smoke 待本机 DNS |
| `WECOM_CORP_ID` / `WECOM_AGENT_ID` / `WECOM_SECRET` | 企微管理后台（回调模式备选） | `.env` | ☐ 不需要（已用 Bot 长连接） |
| `WECOM_TOKEN` / `WECOM_AES_KEY` | 回调配置（备选） | `.env` | ☐ 不需要（已用 Bot 长连接） |
| `WECOM_TEST_CHAT_ID` / 真群 @ | 专用测试群 | `.env` / 台账 | ☐ 待主人真群联调 |
| 长连接 | `wss://openws.work.weixin.qq.com` | Nest aibot session | ☑ 代码已挂 |

## 授权业务样例（联调输入，脱敏）

闭环共用同一业务事实，便于钉钉/企微对比（J17.02 / J17.03）：

```json
{
  "projectCode": "J17-SMOKE",
  "intent": "补字段→审批→写入→查询→分析→回复",
  "requiredFields": ["owner", "deadline", "amount"],
  "approvalDecision": "approve",
  "queryProbe": "查询项目 J17-SMOKE 状态",
  "forbidden": ["跨租户 projectId", "未授权 agentId", "重放同一 approvalToken"]
}
```

## 证据落盘约定（J17.05）

每步保存：脱敏截图、服务端日志片段、outbox receipt、`runId`、环境与日期。  
目录：`plan/enterprise-agent-workspace/evidence/j17-live/`（凭证到位后再写；当前勿用 mock 文件冒充）。

## 探测

```bash
cd apps/rag-api && npm run check:blocker-readiness
```

`im-inbound-readiness` 在缺项时 fail-closed；全部 ready 后才允许宣称 live 可跑。
