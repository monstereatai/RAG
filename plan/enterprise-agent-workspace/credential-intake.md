# 剩余阻塞 · 凭证接入单（主人填写）

填入 `apps/rag-api/.env`（勿提交）。模板字段见 `apps/rag-api/.env.example`。  
配置已接入 `configuration.ts`（`dingtalk.clientId/secret`、`wecom.*`、`shopSync.*`）；入站就绪探测见 `im-inbound-readiness.ts`（无凭证 fail-closed）。  
探测：`cd apps/rag-api && npm run check:blocker-readiness`  
自动监视（Agent/本机）：`npm run watch:im-creds:loop`（出现钉钉 Client 或店铺 `secret://` 后打印 wake 并退出）

## A. 钉钉

| 字段 | 说明 | 现状 |
| --- | --- | --- |
| `DINGTALK_WEBHOOK_URL` / `DINGTALK_SECRET` | 群机器人出站 | ☑ 已具备（markdown/actionCard live 已通） |
| `DINGTALK_CLIENT_ID` / `DINGTALK_CLIENT_SECRET` | **入站 Stream**（@ 收消息） | ☐ 仍缺 — 出站 webhook **不能**收 @ |
| `DINGTALK_TEST_CONVERSATION_ID` | 测试群 conversationId | ☐ 可选 — 真群 @ 后可由 `dingtalk-group-at-live.json` 自动补证 |

**钉钉 Stream 后台步骤**：开放平台 → 企业内部应用/机器人 → 事件订阅选 **Stream** → 复制 AppKey/AppSecret 为 `DINGTALK_CLIENT_ID`/`CLIENT_SECRET` → 订阅 topic `/v1.0/im/bot/messages/get`。  
验证：`npm run smoke:dingtalk:stream`（期望 open endpoint+ticket）→ `start:dev` 常驻 Stream → 真群 @（自动写 receipt）。

已具备：出站 webhook、fixture 适配器、mock 闭环、Nest `/channels/dingtalk/inbound`。

## B. 企业微信（智能机器人长连接）

官方说明：[帮助中心·通过长连接配置](https://open.work.weixin.qq.com/help2/pc/cat?doc_id=21661) · [开发者文档 path/101463](https://developer.work.weixin.qq.com/document/path/101463) · 调研摘录 [j07-wecom-research.md](j07-wecom-research.md)

| 字段 | 说明 | 现状 |
| --- | --- | --- |
| `WECOM_BOT_ID` / `WECOM_BOT_SECRET` | 长连接专用 Bot 凭证（≠ Token/AES） | ☑ 密钥已轮换；`start:dev:clean` 后 subscribe **errcode=0**（2026-12-01 再验）；旧群回执已确认是 HTTP fixture，不计真实群验收 |
| `WECOM_BOT_WS_URL` | 默认 `wss://openws.work.weixin.qq.com` | 可选（DNS 本机已通） |
| Token/AES 回调字段 | 与长连接**互斥**，长连接模式可不填 | 可不填 |

**后台步骤**：智能机器人配置 → 开启 **API 模式** → 选 **长连接** → 复制 BotID + Secret → 写入 `.env`。  
本机验证：`cd apps/rag-api && npm run smoke:wecom:aibot`（订阅 errcode=0）。  
`wecom-aibot-subscribe-live-smoke.json` 的订阅 smoke 为 **passed**。当前 `wecom-group-at-live.json` 的 `http-aibot-1` 来自 HTTP fixture，已标为 blocked；J08.05 / J09.05 / J17.03 需重新取得 WebSocket 真群 @ 和业务闭环证据。  
常驻 Nest 已订阅时**勿再跑** `smoke:wecom:aibot`（单 bot 单连接，会踢掉现网会话）。  
若 watch 热重载出现 `EADDRINUSE` / 长连接掉线：`npm run start:dev:clean`（先清端口再拉起）。

## B2. IM 实体候选（可选，改善群内 intake）

| 字段 | 说明 | 现状 |
| --- | --- | --- |
| `IM_ENTITY_CANDIDATES_JSON` | 项目/店铺候选 JSON 数组 | ☐ 可选；空则回复「请补充项目/店铺实体」 |

## C. 店铺/竞品（解锁 H11.01）

| 字段 | 说明 | 已填 |
| --- | --- | --- |
| 平台与权限包 | 见 [h11-shop-auth-scopes.md](h11-shop-auth-scopes.md) | ☐ |
| `SHOP_SECRET_REF` | `secret://…` 会话引用 | ☐ — live sync **有记录**时 Nest 自动写 `shop-sync-live-receipt.json`；unlock 必看 receipt |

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

原子子任务按各自验收条件提供 **连通性 smoke + 来源合格的真群 receipt / 业务证据**；J09/J17/O15 还需完整查询、录入、审批、分析、回复或双平台真实用例。单测、HTTP fixture 或仅 subscribe 不能冒充 live；父任务需等全部适用子任务和原文验收通过。
| POST | `/api/v1/channels/approvals/callback` | Public；审批回调 |
| GET/POST | `/api/v1/channels/shop-sync/status\|sync` | JWT；店铺同步 |

## 填完后建议命令

```bash
cd apps/rag-api
npm run check:blocker-readiness
npm run smoke:dingtalk:outbound   # 出站仍可用
# 入站 live：填凭证后调上述回调，再跑 J17 联调清单（见 j17-live-e2e-blocker.md）
```
