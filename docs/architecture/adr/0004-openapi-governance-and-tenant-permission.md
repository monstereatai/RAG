# ADR-0004：OpenAPI 契约治理与多租户/权限模型

- **状态**：Accepted（沿用现有 OpenAPI 代码优先与租户/权限模型）；OpenAPI-first 治理为 **Proposed/未实施**
- **范围**：OpenAPI 契约治理、多租户和权限模型
- **关联**：方案 §7.2、§10、§12、§17；`docs/OPERATIONS.md`、`workflow.controller.ts`、`delivery` controller、Admin API

## 背景

- 方案希望 OpenAPI 作为前后端协作基础，并在前后端并行前冻结 API 契约（请求/响应 DTO、错误码、分页、认证授权）；还要求多租户、项目级权限、审计与人工审批边界。
- 仓库现有契约方式是 NestJS 代码优先：`main.ts` 用 `@nestjs/swagger` 生成 `/docs` 与 `/docs-json`，`contract:openapi` 脚本只检查少量既有管理路径（`OPENAPI_URL`/`OPENAPI_REQUIRED` 可控制）；没有 OpenAPI lint/diff 门禁、Pact 契约测试或前端生成 client 流程。
- 现有权限模型是 JWT + IAM + tenant + 资源 owner（工作流用 `getOwnedState`/`tenantMatches`），V1 审批还支持项目编辑者代审；Admin API 走 `ServiceTokenGuard` 内部接口 + `admin:qa-ops:read` / `admin:qa-ops:write` 权限；`ownerUserId` 由现有映射从 Admin 身份得到。
- 本轮 delivery 使用既有 Owner/tenant 路径；不新建角色/权限数据，也没有独立 OpenAPI 契约注册。

## 备选方案

### OpenAPI 治理

- A. 本轮建立 OpenAPI-first 流程：先写/冻结契约、生成客户端与 mock、接入契约差异门禁与 Pact。
- B. 沿用代码优先：controller + DTO + `DeliveryView` 强类型 + 运行时 Swagger；仅增量接入现有 `contract:openapi` 检查，不新增契约平台（本轮采用）。
- C. 另建独立契约库/文档服务。

### 多租户与权限

- A. 新建独立交付权限表/角色系统与审批流。
- B. 复用现有 JWT/IAM/tenant/owner 与 Admin 权限；交付记录通过 V1 的 owner/tenant 校验访问，审批 actor 从认证身份写入（本轮采用）。
- C. 仅按 threadId 信任请求，不校验 owner/tenant（拒绝）。

## 决策

1. **OpenAPI 本轮不做 first/冻结流程**：delivery 的契约真源为 `delivery.types.ts`、`production-delivery.dto.ts`、`production-delivery.controller.ts` 与本轮临时契约 `.tmp/goals/delivery-api-contract.md`（临时，非长期真源）。运行时 Swagger 会包含新路由，但 `check-openapi-contract.mjs` 的 required paths 尚未加入 delivery；也没有契约差异/兼容门禁或 Pact。
2. **前后端并行前置契约冻结不在本轮**：当前 Spec 审批只冻结变更范围/验收项/必测项/基线，不是 OpenAPI 契约评审；frontend/backend 多岗位并行调度也未实现（见 ADR-0001）。后续若实现前后端并行，必须先补契约冻结和版本变更通知。
3. **认证授权沿用现有模型**：
   - RAG 直连：`JwtAuthGuard` + `@ApiScopes('rag:workflow')`；`ProductionDeliveryService` 每次 `loadContext` 调 `ProductionWorkflowService.status()`/`handoffManifest()`，由后者按 actor 校验 workflow owner 与 tenant；写操作再校验 spec/candidate digest 与记录状态。
   - Admin 路径：`AgentOpsAdminController`（`ServiceTokenGuard`，内部 `/rag/admin/agent-ops`）→ Admin API `admin:qa-ops:read` / `admin:qa-ops:write` 权限；`ownerUserId` 由现有映射生成，不新增权限模型。
   - 审批 actor（Spec 审批、Review）从认证身份写入 `actorUserId`/`review.actorUserId`；不信任客户端提交的 actor。事件也记录 actor（当存在）。
4. **不新建权限数据/表**：`DeliveryRecord` 的 `ownerUserId`、`tenantId` 仅作记录；访问控制不依赖记录里的字段，而依赖 V1 当前 owner/tenant 校验。V1 项目编辑者代审只覆盖原岗位审批，delivery 审批当前走 owner 路径，未做项目编辑者代审。
5. **服务账号/凭证最小化**：不新增 service account；不把 Git token 放进 Spec、Prompt、前台状态或事件；Git/CI 写权限尚未接入。
6. **多实例约束**：delivery 状态 key 为 `production:delivery:<threadId>`（不含 tenant 前缀），tenant 边界由 V1 访问校验保证；无 Redis 时进程内回退仅单实例；生产多实例必须启用 Redis，且 tenant 隔离需在真实 HTTP 测试中复核。

## 影响

- 正面：不引入契约平台/权限重构，增量可落地；沿用现有 IAM/owner 审计语义；不需要新表/迁移。
- 负面：没有 OpenAPI 兼容门禁与生成客户端；前后端并行缺契约冻结前置；delivery 审批没有项目编辑者代审/双人规则；`ownerUserId` Admin 映射与 RAG 直连的 actor 语义需要测试确认；`tenantId` 未进入 store key。
- 后续需要：把 delivery 路由纳入 `contract:openapi` required paths 或生成 OpenAPI 快照；为前后端并行建立契约冻结/版本通知；视需求增加审批角色与双人复核。

## 风险与缓解

| 风险 | 缓解/现状 |
| --- | --- |
| 未登录/跨用户/跨租户访问交付 | RAG 走 JWT+scope，经 V1 owner/tenant 校验；Admin 走权限与 owner 映射；单测覆盖部分边界，真实 HTTP 待环境 |
| 记录 key 不含 tenant | thread 为唯一 UUID；访问必须经 V1 `status/handoffManifest`；真实多租户 E2E 未做 |
| 审批重放/摘要过期 | 审批/Review 绑定 digest，stale 时除重新提出 Spec 外阻断写操作；重复同决定幂等，冲突 409；`startCoding` 绑定 requestId 参数哈希 |
| 同人可批准+审核 | 当前无四眼/双人约束；作为残余风险记录，后续按合规要求加 |
| OpenAPI 与实现漂移 | `DeliveryView` 类型 + DTO 为代码真源；`contract:openapi` 尚未覆盖 delivery，后续补快照/差异检查 |
| Admin 身份映射错误导致越权 | `ownerUserId` 映射沿用现有 Admin 实现；必须以真实 Admin→RAG 联调验证；本轮环境无 HTTP E2E |
| 不安全的默认信任 | 无 env/凭据接入；不自动合并/部署；高风险动作缺真实审批时保持未实现 |

## 验证

- 现有可执行：controller/DTO 校验、delivery 单测中 actor/digest/stale 用例、Admin API 权限装饰器/映射单测、Admin Web 按钮仅按 `allowedActions` 渲染的 Vitest。
- 待环境：真实 JWT/IAM/tenant 的 HTTP 跨用户/跨租户、项目编辑者、Admin 代理与 RAG 的联合 E2E。
- 不做：以单元测试或 mock 结果宣告生产多租户验收。
- 结果以 lead 最终验证回写为准。

## 复审条件

- 需要前后端并行开发或前端/消费者基于 OpenAPI 生成客户端；
- API 契约需要破坏性变更、版本化或契约兼容门禁；
- 需要项目编辑者代审、双人审批、审计合规或独立权限体系；
- Admin 身份映射、IAM/tenant 模型变更，或真实多租户测试发现问题；
- 需要将 delivery 状态/事件迁入数据库并做按租户查询。
