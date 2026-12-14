# 实施计划：企业微信群聊 RAG 查询

## 已确认上下文

- 相关模块：`apps/rag-api/src/modules/enterprise-collaboration/` 的 WeCom AIBot WebSocket 与 `ChatService`。
- 改动前行为：实时群查询依赖 `WECOM_USER_BINDINGS_JSON` 将企微 userid 映射到内部账号，并与通用业务 intake 路径并存。
- 约束：只改长连接实时群消息路径；HTTP fixture、企业微信 callback 模式和 DingTalk 路径保持原样；所有企微发送者共用一个经角色、租户和 IAM 校验的 RAG 管理员身份；企微 UserID 用于逐条审计追溯。租户通过现有 `ChatExecutionOptions.tenantId` 强制知识库本地检索，部门 ACL 从管理员认证记录传入。
- 分支与工作区：继续在当前 `main` 分支实施；保留用户既有 `.obsidian/workspace.json` 修改和未跟踪提案文件。

## 方案

- 数据流：`aibot_msg_callback` 群文本 → 复用 `parseWeComAibotMsgCallback` 规范化 → 按 `WECOM_RAG_ADMIN_USERNAME`（缺省 `admin`）查认证用户 → 要求用户存在、`role=admin`、租户与 `WECOM_INBOUND_TENANT_ID` 一致 → `CollaborationAccessService.requireTenantMember` 验证 IAM → 同一个 WeCom stream id 发送处理中状态 → `ChatService.chat({query, mode:'auto'}, adminUserId, undefined, {tenantId, departmentIds})` → 同一 stream id 返回答案和最多 5 条来源。
- 管理员不存在、角色错误、租户不一致或 IAM 校验失败时不运行查询；错误回复仅提供可操作提示，不返回内部异常。每条有效查询写一条结构化应用日志，记录企微 UserID、消息 ID、管理员 userId（若已校验）、租户、结果和是否成功回复，不记录问题正文、答案或密钥。
- 群查询入口不调用 `ingestWeComAibot`、通用 business intake、补录或审批流程；既有 HTTP fixture 方法不变。
- 配置使用非密钥 JSON 映射；不改实际 `.env`，不新增依赖，不改数据库结构，不部署。

## 文件清单

| 文件 | 操作 | 原因 | 对应 AC |
| --- | --- | --- | --- |
| `apps/rag-api/src/modules/enterprise-collaboration/wecom-aibot-session.ts` | modify | 支持指定 stream id 和 finish 状态，保证进度与最终回复对应同一流 | AC-01、AC-03 |
| `apps/rag-api/src/modules/enterprise-collaboration/wecom-aibot-session.spec.ts` | modify | 验证可复用 stream id 的回包帧 | AC-03 |
| `apps/rag-api/src/modules/enterprise-collaboration/im-inbound.service.ts` | modify | 将实时群回调切到共享管理员校验、ChatService 只读查询和逐请求审计日志 | AC-01、AC-02、AC-03 |
| `apps/rag-api/src/modules/enterprise-collaboration/im-inbound.service.spec.ts` | modify | 验证不同企微发送者共用管理员、管理员拒绝分支、tenant/department 参数、逐请求审计、最终引用和不进入 intake | AC-01、AC-02、AC-03 |
| `apps/rag-api/src/config/configuration.ts` | modify | 读取 `WECOM_RAG_ADMIN_USERNAME` | AC-01、AC-02 |
| `apps/rag-api/.env.example` | modify | 记录管理员账号配置和 fail-closed 行为 | AC-01、AC-02 |
| `ROADMAP.md` | modify | 仅在实现和验证完成后更新真实进度 | AC-01、AC-02、AC-03 |
| `specs/008-wecom-rag-query/{spec,plan,tasks,verify,state}.md/json` | add/modify | 保存批准、任务和真实验证证据 | AC-01、AC-02、AC-03 |

## 执行顺序

1. 扩展 WeCom stream 回包方法并验证协议帧（已完成）。
2. 替换实时群回调查询路径，加入共享管理员校验、IAM 校验、tenant/department ACL 参数和逐请求审计单测。
3. 运行后端 build、lint 与定向测试；通过后更新 `.env.example`、`ROADMAP.md` 和验证记录。

## 验证计划

| 层级 | 命令或操作 | 通过条件 |
| --- | --- | --- |
| unit T001 | `npm --prefix apps/rag-api test -- --runInBand src/modules/enterprise-collaboration/wecom-aibot-session.spec.ts` | WeCom session 协议单测通过 |
| unit T002 | `npm --prefix apps/rag-api test -- --runInBand src/modules/enterprise-collaboration/im-inbound.service.spec.ts src/modules/enterprise-collaboration/wecom-aibot-session.spec.ts` | 企业微信入站与 stream 单测通过 |
| build T002 | `npm --prefix apps/rag-api run build` | Nest/TypeScript 编译通过 |
| lint T002 | `npm --prefix apps/rag-api run lint` | 后端 ESLint 通过；既有错误如有则记录并确认不由本次改动引入 |
| 范围／Diff | `scope_gate.py check` 与人工检查变更 | 命中文件清单；`.obsidian/workspace.json` 按主人批准作为环境状态例外记录，保持现状 |
| 外部联调 | 配好 BotID/Secret 与 JSON 映射后由主人在真实企业微信群 @机器人 | 真实群聊收到内部资料回答和引用；仅代码 fixture 不作为 live 证据 |

## 执行控制

- 状态恢复：on
- 独立审查：off
- 分支策略：当前分支
- 提交策略：none
- 用户授权：主人已回复“按你的来，帮我做完”，批准此前提出的实现方案；不创建分支、不提交、不部署。
- 范围例外：主人于 2026-12-05 明确回复“允许例外，并继续”。仅在范围报告中忽略 `.obsidian/workspace.json`；不恢复、不清理、不主动编辑该文件。
- 进度同步：按仓库规则，在定向验证后同步 `ROADMAP.md`；T002 范围基线将其作为 T003 的计划进度文件排除，T003 单独检查最终 diff。

## 状态机注册

- 已注册 AC：AC-01、AC-02、AC-03
- 已注册任务：T001、T002、T003
- 状态文件：`specs/008-wecom-rag-query/state.json`

## 风险与回退

- 风险：运行环境必须有用户名匹配 `WECOM_RAG_ADMIN_USERNAME` 的管理员账号，且管理员在目标租户有有效 IAM 成员身份；否则所有查询都会拒绝执行。日志留存期由运行环境控制。
- 风险：真实企业微信收发和 Bot 账号授权无法由 HTTP fixture 证明，需在部署者配置凭证后进行真实群聊验收。
- 回退方式：恢复 WeCom 长连接回调中的旧 dispatch 代码并移除新增非密钥配置；不涉及数据迁移。

## 审批

- Plan 状态：approved
- 批准人：主人
- 批准时间：2026-12-05
- 审批证据：用户明确回复“按你的来，帮我做完”，批准此前提出的企业微信 RAG 查询实现方案。
