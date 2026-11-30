# 剩余阻塞 · 凭证接入单（主人填写）

填入 `apps/rag-api/.env`（勿提交）。模板字段见 `apps/rag-api/.env.example`。  
配置已接入 `configuration.ts`（`dingtalk.clientId/secret`、`wecom.*`、`shopSync.*`）；入站就绪探测见 `im-inbound-readiness.ts`（无凭证 fail-closed）。  
探测：`cd apps/rag-api && npm run check:blocker-readiness`

## A. 钉钉入站（解锁 J05.05 / J06.05 / J17.* / O15.03 的钉钉半边）

| 字段 | 说明 | 已填 |
| --- | --- | --- |
| `DINGTALK_CLIENT_ID` | 企业内部应用 ClientId | ☐ |
| `DINGTALK_CLIENT_SECRET` | ClientSecret（勿明文进 git） | ☐ |
| `DINGTALK_TEST_CONVERSATION_ID` | 测试群 conversationId | ☐ |
| Stream | 已订阅 `/v1.0/im/bot/messages/get` | ☐ |

已具备：出站 webhook live（markdown/actionCard）、fixture 适配器、mock 闭环。

## B. 企业微信入站（解锁 J08.05 / J09.05 / J17.* / O15.03 企微半边）

| 字段 | 说明 | 已填 |
| --- | --- | --- |
| `WECOM_CORP_ID` / `WECOM_AGENT_ID` / `WECOM_SECRET` | 应用凭证 | ☐ |
| `WECOM_TOKEN` / `WECOM_AES_KEY` | 回调加解密 | ☐ |
| `WECOM_TEST_CHAT_ID` | 测试群 | ☐ |

## C. 店铺/竞品（解锁 H11.01）

| 字段 | 说明 | 已填 |
| --- | --- | --- |
| 平台与权限包 | 见 [h11-shop-auth-scopes.md](h11-shop-auth-scopes.md) | ☐ |
| `SHOP_SECRET_REF` | `secret://…` 会话引用 | ☐ |

## D. 桌面签名（解锁 N09.05）

| 项 | 说明 | 已填 |
| --- | --- | --- |
| macOS/Windows 签名证书与公证通道 | 真机安装/升级证据 | ☐ |

## Nest 入站面（已接线，无凭证 fail-closed）

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/v1/channels/im/readiness` | JWT；就绪探测 |
| POST | `/api/v1/channels/dingtalk/inbound` | Public；HTTP 入站 → 适配器 + dispatch 计划（不自动外发） |
| GET/POST | `/api/v1/channels/wecom/callback` | Public；URL 验证 / 明文 JSON 入站 |
| POST | `/api/v1/channels/approvals/callback` | Public；审批回调 |
| GET/POST | `/api/v1/channels/shop-sync/status\|sync` | JWT；店铺同步 |

## 填完后建议命令

```bash
cd apps/rag-api
npm run check:blocker-readiness
npm run smoke:dingtalk:outbound   # 出站仍可用
# 入站 live：填凭证后调上述回调，再跑 J17 联调清单（见 j17-live-e2e-blocker.md）
```
