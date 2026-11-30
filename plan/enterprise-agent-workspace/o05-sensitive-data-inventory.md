# O05.01 敏感数据与凭证位置枚举

| 类别 | 位置 | 现状 | 风险 |
| --- | --- | --- | --- |
| JWT / refresh | `auth.service`、`.env` `JWT_*` | 密钥在环境变量；refresh 可独立密钥 | 环境泄露 |
| LLM / Embedding / Rerank / ASR | `apps/rag-api/.env.example` 各 `*_API_KEY` | 仅 env；不进 git | 日志误打 |
| Bocha / DashScope / 腾讯云 | providers 配置 | env | 同上 |
| Vault | `admin-api` `vault.service.ts` | HashiCorp 可选；rag-api 未统一托管 | 轮换/审计不全 |
| 用户密码 | `auth-user.store` | 哈希存储 | — |
| 会话附件解析文本 | Redis + TTL | 可能含业务敏感内容 | TTL 30 天 |
| Query / Chat 日志 | query-log + Langfuse | `audit-redaction` 脱敏邮箱/手机/凭证模式 | 不全覆盖 |
| 文档 PII | `document-privacy.service` | 上传链路可脱敏 | 需策略启用 |
| Admin 审计拦截器 | admin-api `AuditLogInterceptor` | 仍可能序列化请求体 | 需强制 redact |
| 前端 bundle | admin-web / user-web | 不应含密钥；仅 `access_token` 在 localStorage | XSS 风险 |
| Artifact / 工作区文件 | 磁盘 + DB | 文件类型/大小有门禁 | 路径穿越已有 policy |

## O05.03 脱敏（已推进）

- rag-api：`audit-redaction.ts` 用于 query-log / Langfuse
- admin-api：`AuditLogInterceptor` 现对 request/response 走 `redactAuditJson`（密钥字段强制 `[redacted]`）
- 文档隐私：`document-privacy.service`

## O05.04 传输与文件门禁（点状已有）

- 上传上限：document / AG-UI 附件 / QA 附件字节与扩展名校验
- 路径策略：`file-access-policy.service`
- HTTPS：部署层与外部 gateway 说明见 OPERATIONS；应用层强制 TLS 取决于反向代理

- O05.02（已验）：`credential-access-audit.ts` 记录 Vault/env 轮换与访问（不落密钥本体）；配合既有 `VaultService`。
- O05.05（已验）：`secret-leak-scan.ts` 检测日志/模型输出/bundle 样态密钥；定向 `secret-leak-scan.spec.ts`。

