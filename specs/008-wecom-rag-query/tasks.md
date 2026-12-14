# 任务清单：企业微信群聊 RAG 查询

## T001：支持 WeCom 长连接分阶段 stream 回复

- 依赖：无
- 允许文件：`apps/rag-api/src/modules/enterprise-collaboration/wecom-aibot-session.ts`、`apps/rag-api/src/modules/enterprise-collaboration/wecom-aibot-session.spec.ts`
- 操作：在 session API 暴露指定 stream id 与 finish 标记的文本回复；保留现有 `respondText` 行为供既有调用方兼容。
- 对应 AC：AC-01、AC-03
- 验证：`npm --prefix apps/rag-api test -- --runInBand src/modules/enterprise-collaboration/wecom-aibot-session.spec.ts`
- 状态机验证命令：`add-task --command 'npm --prefix apps/rag-api test -- --runInBand src/modules/enterprise-collaboration/wecom-aibot-session.spec.ts'`
- 范围基线：`specs/008-wecom-rag-query/scope-baseline-T001.json`
- 范围报告：`specs/008-wecom-rag-query/scope-report-T001.json`
- 完成定义：同一 stream id 可先发送 finish=false 的进度，再发送 finish=true 的结果；定向测试通过。
- 状态：done
- 证据 ID：`T001-unit-live`

## T002：实现共享管理员身份的企业微信群 RAG 查询与逐条追溯

- 依赖：T001
- 允许文件：`apps/rag-api/src/modules/enterprise-collaboration/im-inbound.service.ts`、`apps/rag-api/src/modules/enterprise-collaboration/im-inbound.service.spec.ts`、`apps/rag-api/src/config/configuration.ts`、`apps/rag-api/.env.example`
- 操作：实时群回调独立于业务 intake；按 `WECOM_RAG_ADMIN_USERNAME`（默认 `admin`）读取共享管理员；校验存在性、admin 角色、租户与 IAM 成员；向 ChatService 传入管理员的 tenantId 和 departmentIds；回复答案及来源；为每条有效查询记录企微 UserID、消息 ID、管理员 userId、结果和回复状态，不记录问题正文或答案；对失败场景 fail closed；补充单测与配置说明。
- 对应 AC：AC-01、AC-02、AC-03
- 验证：`npm --prefix apps/rag-api test -- --runInBand src/modules/enterprise-collaboration/im-inbound.service.spec.ts src/modules/enterprise-collaboration/wecom-aibot-session.spec.ts`、`npm --prefix apps/rag-api run build`、`npm --prefix apps/rag-api run lint`
- 状态机验证命令：为以上每条命令分别执行 `add-task --command` 注册。
- 范围基线：`specs/008-wecom-rag-query/scope-baseline-T002.json`
- 范围报告：`specs/008-wecom-rag-query/scope-report-T002.json`
- 完成定义：不同企微用户使用同一管理员租户/部门 ACL 查询并收到来源，日志能逐条区分企微 UserID；管理员缺失、非 admin、租户不匹配和 IAM 拒绝均不调用 ChatService；日志不含问题正文或答案；未触发业务 intake/审批；定向测试和 build 通过；lint 结果如有既有失败须如实记录。
- 状态：in_progress（当前需按主人最新要求切换到共享管理员身份与逐条审计，再运行验证）
- 证据 ID：`T002-unit`、`T002-unit-final`、`T002-build-final`、`T002-lint`、`T002-lint-final`

## T003：记录实际验证与项目进度

- 依赖：T002
- 允许文件：`ROADMAP.md`、`specs/008-wecom-rag-query/verify.md`
- 操作：仅在代码验证结果确认后更新 ROADMAP；记录真实执行的命令、范围门禁、Diff、未完成的真实群聊联调条件。
- 对应 AC：AC-01、AC-02、AC-03
- 验证：`git diff --check`
- 状态机验证命令：`add-task --command 'git diff --check'`
- 范围基线：`specs/008-wecom-rag-query/scope-baseline-T003.json`
- 范围报告：`specs/008-wecom-rag-query/scope-report-T003.json`
- 完成定义：ROADMAP 只记录已实现并验证的代码事实；验证文档区分自动验证和待真实企业微信联调；diff 检查通过。
- 状态：pending
- 证据 ID：`T003-diff`
