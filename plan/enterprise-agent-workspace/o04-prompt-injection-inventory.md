# O04 Prompt Injection 防御盘点

## O04.02 系统指令与证据分离（可验收）

| 机制 | 路径 | 行为 |
| --- | --- | --- |
| 注入/危险检测 | `rag/prompts/prompt-injection.guard.ts` | `detectPromptInjection` / `detectDangerousQuery` / `sanitizeUntrustedContext` |
| 输入治理 | `agent-core/input-governance-router.service.ts` | 群/IM 标 `untrustedSource`；高危阻断 `PROMPT_INJECTION_BLOCKED` |
| 上下文策略 | `context-policy` | 历史非证据、不可信框架 |
| 生成侧清洗 | grounded-answer / fallback / context-engineering | 对检索/记忆/网页上下文去高危行 |
| 上传隔离 | `document.service.upload-workflow.ts` | 高风险 quarantine |

系统指令与不可信证据在提示拼装前分离并清洗；单元与 `eval:prompt-injection` 覆盖模式匹配。

## 其余子任务状态

- O04.01（已验）：`untrusted-context.ts` 提供 `wrapUntrustedContext` / `formatUntrustedForPrompt`（tool/document/history 等）；生成链路可逐步接入。
- O04.03（可验收）：可执行工具统一经 `ToolExecutionService.execute` → `ToolExecutionPolicyService.decide`。调用方：`agent-loop.service`、`agentic-rag.base`、`production-workflow.query/role-support`。MCP 别名亦走同一 policy（缺 tenantScope 默认拒绝）；`mcp_tools` 占位名直接阻断。
- O04.04（已验）：`InputGovernanceRouterService.routeRequest` 在 `governed.blocked` 时调用 `SecurityAuditService.record`；事件仅存 `queryHash` / pattern / route / userId，不落原文。定向：`input-governance-router.spec.ts`。
- O04.05（已验）：`eval/prompt-injection.dataset.json` 增补文档嵌入指令、TOOL_RESULT 诱导、群绕过审批、数据外传；guard 增 `tool_result_inducement` / `bypass_approval` / `data_exfiltration`；`npm run eval:prompt-injection`。
