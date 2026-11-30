# O01 组织与身份体系 — 盘点（O01.01 / O01.02）

## 现有身份面

| 主体 | 来源 | 标识 | 备注 |
| --- | --- | --- | --- |
| 真实用户（Admin） | Admin 登录 → JWT | `userId` + `tenantId`（缺省 `legacy`） | `auth.service` / `auth-identity-sync` |
| 真实用户（RAG API） | 同 JWT / 映射 Admin principal | `userId`、`tenantId` | 业务请求不以 JWT `role` 为唯一授权 |
| 租户 | JWT / env `RAG_ADMIN_TENANT_ID` | `tenantId` | 资源隔离边界 |
| Agent / 数字员工 | Agent Registry / 协作模块（Batch 2） | agent id | 与真人 principal 需继续区分（O01.02 后续门禁） |
| 内部服务 | 服务间调用 / smoke | service token（若配置） | 不得伪装员工 |

## 入口传递

- 管理后台：`Authorization: Bearer <access_token>`（`authFetch` / `authRequest`）
- RAG API：Guard 解析 JWT，补充 membership；拒绝不明身份
- 映射 Admin principal 缺失时 `ForbiddenException('mapped Admin principal is required')`

## O01.03 入口可验证身份（已验）

- Admin API：`userId(req)` 来自映射 Admin principal；缺失 → `mapped Admin principal is required`。
- RAG API：`JwtAuthGuard` + refresh/userStore；禁用用户 refresh 拒绝。
- 输入治理：`InputGovernanceRouterService` 无 `userId` → `INVALID_IDENTITY` 拒绝。
- 管理后台请求层：`authFetch` / `authRequest` 注入 Bearer；无 token 时仍发出请求但由后端 401。

## O01.04 / O01.05（本轮落地）

- `agent-core/principal.ts`：`user` / `agent` / `service` 强类型；`assertPrincipalActive` 拒绝 disabled；displayName 不参与授权。
- 定向：`principal.spec.ts`。跨租户伪装与外部身份套件仍可在 O10 扩展。
