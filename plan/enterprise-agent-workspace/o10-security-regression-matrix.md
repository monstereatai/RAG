# O10.01 / O10.02 安全与功能核心测试矩阵

| 主题 | 现有定向用例 | 覆盖面 |
| --- | --- | --- |
| 权限 / 租户 | conversation assert、data-governance、enterprise-collaboration e2e、`resource-access.spec.ts` | 跨租户/非 owner 拒绝；IDOR 全表仍待扩 |
| @路由 / 输入治理 | `input-governance-router.spec.ts` | 显式 agent、clarify、注入阻断 |
| 有效授权 ∩ | `effective-authorization.service.spec.ts` | 员工/Agent/项目/工具 |
| 委派缩权 | `delegation-scope.spec.ts` | 不可扩权 |
| 工具审批/幂等 | `tool-scheduling.spec.ts`、`tool-execution.service.spec.ts` | 二次策略、写幂等 |
| 配额 | `tenant-quota.guard.spec.ts`、`enqueue-quota.spec.ts` | 速率/日预算/fail-closed/retryAfter |
| 附件/预览 | admin-web artifact-preview / attachment specs | 无 Blob、截断、取消 |
| Prompt 注入 | `prompt-injection.guard.spec.ts` + `eval:prompt-injection` dataset | 文档指令/工具诱导/绕审批/外传 |
| 审计脱敏 | admin-api `audit-redaction.spec.ts`、`structured-audit-event.spec.ts` | 请求体密钥、actor 实名 |
| 群受众 | `group-audience.spec.ts` | 广播 / 过滤 / 私聊降级 |
| 副作用一致性 | `side-effect-receipt.spec.ts` | unknown 对账、同幂等键重试 |
| 身份主体 | `principal.spec.ts` | user/agent/service、禁用拒绝 |
| 配置/执行环境 | admin-web `execution-environment.spec.ts` | 非生产标记、禁止误发生产 |
| XSS / 恶意文件 | 预览沙箱 + 附件类型白名单（既有） | 需补恶意扩展名定向用例 |
| 取消 / 恢复 | agent-ops run cancel + checkpoint 恢复用例 | 点状；并发越权仍待 |

## O10.02 扩展示例（本轮补齐）

| ID | 场景 | 期望 | 证据 |
| --- | --- | --- | --- |
| XR-01 | 跨租户 `assertResourceAccess` | `ResourceAccessDeniedError` | `resource-access.spec.ts` |
| XR-02 | 群回复仅 1 人有权 | `private_dm` + 脱敏正文 | `group-audience.spec.ts` |
| XR-03 | 工具结果诱导 / 绕审批 / 外传 | eval 检测命中 | `eval/prompt-injection.dataset.json` |
| XR-04 | 外部写超时 | `unknown` → `query_then_decide` | `side-effect-receipt.spec.ts` |
| XR-05 | 配额 429 | `retryAfterSeconds` 结构化 | `tenant-quota.guard.spec.ts` |

- O10.03 / O10.05（已验）：IDOR / 审计链路定向用例真实通过；见 verification。
- O10.04（已验）：经既有 CI 步骤 `enterprise:readiness` 链式执行 O10 安全回归并落盘报告（未改 workflow YAML）。见 `evidence/o10-security-regression-report.json`（`ciWired: true`）。
