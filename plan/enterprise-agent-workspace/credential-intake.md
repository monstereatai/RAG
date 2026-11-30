# 剩余阻塞 · 凭证接入单（主人填写）

填入 `apps/rag-api/.env`（勿提交）。模板字段见 `apps/rag-api/.env.example`。  
配置已接入 `configuration.ts`（`dingtalk.clientId/secret`、`wecom.*`、`shopSync.*`）；入站就绪探测见 `im-inbound-readiness.ts`（无凭证 fail-closed）。  
探测：`cd apps/rag-api && npm run check:blocker-readiness`

## A. 钉钉

| 字段 | 说明 | 现状 |
| --- | --- | --- |
| `DINGTALK_WEBHOOK_URL` / `DINGTALK_SECRET` | 群机器人出站 | ☑ 已具备（markdown/actionCard live 已通） |
| `DINGTALK_CLIENT_ID` / `DINGTALK_CLIENT_SECRET` | **入站 Stream**（@ 收消息） | ☐ 仍缺 — 出站 webhook **不能**收 @ |
| `DINGTALK_TEST_CONVERSATION_ID` | 测试群 conversationId | ☐ 仍缺 |

已具备：出站 webhook、fixture 适配器、mock 闭环、Nest `/channels/dingtalk/inbound`。

## B. 企业微信（智能机器人长连接）

| 字段 | 说明 | 现状 |
| --- | --- | --- |
| `WECOM_BOT_ID` / `WECOM_BOT_SECRET` | 长连接 Bot 凭证 | ☑ 已在 `.env`（已接入 readiness） |
| `WECOM_BOT_WS_URL` | 默认 `wss://openws.work.weixin.qq.com` | 可选 |
| Token/AES 回调字段 | 与长连接二选一 | 可不填 |

本机验证：`cd apps/rag-api && npm run smoke:wecom:aibot`（订阅 errcode=0 即 live 入站凭证可用）。

## C. 店铺/竞品（解锁 H11.01）

| 字段 | 说明 | 已填 |
| --- | --- | --- |
| 平台与权限包 | 见 [h11-shop-auth-scopes.md](h11-shop-auth-scopes.md) | ☐ |
| `SHOP_SECRET_REF` | `secret://…` 会话引用 | ☐ |

## D. 桌面签名

N09.05 已按主人「本地调试即可、不要求生产证书」口径关闭（`npm run test:n09-local-os`）。生产公证发版仍可另开任务。

## Nest 入站面（已接线，无凭证 fail-closed）

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/v1/channels/im/readiness` | JWT；就绪探测 |
| POST | `/api/v1/channels/dingtalk/inbound` | Public；HTTP 入站 → 适配器 + dispatch 计划（不自动外发） |
| GET/POST | `/api/v1/channels/wecom/callback` | Public；URL 验证 / 明文 JSON 入站 |
| POST | `/api/v1/channels/wecom/aibot/inbound` | Public；`aibot_msg_callback` body → dispatch |
| POST | `/api/v1/channels/wecom/aibot/probe` | JWT；对 `openws.work.weixin.qq.com` 做一次 subscribe |
| POST | `/api/v1/channels/dingtalk/stream/probe` | JWT；gateway `connections/open`（需 ClientId/Secret） |

钉钉：有 `DINGTALK_CLIENT_*` 且 `DINGTALK_STREAM_AUTOSTART≠0` 时 Nest 常驻 Stream（CALLBACK → ingest → sessionWebhook ack）。当前 `.env` 仅有出站 webhook。

Nest 启动时若 `WECOM_BOT_*` 齐全且 `WECOM_AIBOT_AUTOSTART≠0`，会常驻长连接（subscribe + 30s ping + 回调 ingest + `aibot_respond_msg` ack）。Agent 环境若 DNS 不通，live 仍需本机：

```bash
cd apps/rag-api
npm run diagnose:enterprise-network
npm run live:enterprise-cases
# 真群 @ 后：
npm run record:im-group-at -- --channel=wecom --file=./receipt.json
npm run unlock:im-live -- --apply
```

第6章 / JSONL 升 verified 需要 **连通性 smoke + 真群 @ receipt**；单测或仅 subscribe 不能冒充 live。
| POST | `/api/v1/channels/approvals/callback` | Public；审批回调 |
| GET/POST | `/api/v1/channels/shop-sync/status\|sync` | JWT；店铺同步 |

## 填完后建议命令

```bash
cd apps/rag-api
npm run check:blocker-readiness
npm run smoke:dingtalk:outbound   # 出站仍可用
# 入站 live：填凭证后调上述回调，再跑 J17 联调清单（见 j17-live-e2e-blocker.md）
```
