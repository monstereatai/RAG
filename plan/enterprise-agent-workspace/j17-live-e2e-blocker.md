# J17 双平台真实端到端验收 — 阻塞说明

**日期**：2026-11-30  
**状态**：blocked（不以 mock 冒充 live 验收）

## 缺失前置

| 渠道 | 缺失项 |
| --- | --- |
| 钉钉 | ClientId / ClientSecret、测试企业与机器人 Stream 开通、测试群 @ |
| 企业微信 | CorpId / AgentId / Secret、回调或长连接启用、测试群 |

## 已就绪（凭证到位后立刻联调）

- 调研：`j04-dingtalk-research.md`、`j07-wecom-research.md`
- 授权测试数据包（准备态）：[j17-auth-test-data.md](j17-auth-test-data.md)
- 适配器：`dingtalk-bot-adapter.ts`、`wecom-bot-adapter.ts`、`channel-stream-session.ts`
- **mock 闭环**：`im-closed-loop.ts`（ingest→ack→approval card→reply path；live 无凭证 fail-closed）
  - 单测：`im-closed-loop.spec.ts`（3 passed）
- 入站 fail-closed：`im-inbound-readiness.ts`（与 `check:blocker-readiness` 全量字段对齐）
- 出站 live（非 @）：markdown + actionCard 真实群 `errcode=0`
- 同步/审批/Outbox/附件/诊断：既有 channel-* 模块
- 就绪探测：`npm run check:blocker-readiness`

## 联调清单（凭证确认后）

1. 钉钉：@ → 项目 → 补字段 → 审批 → 写入 → 查询 → 回复  
2. 企微：同一业务事实闭环对比  
3. 重复回调、越权、审批重放、投递失败恢复  
4. 脱敏截图 / 日志 / receipt / run ID + 环境日期存档
