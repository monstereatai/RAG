# 验证记录：企业微信群聊 RAG 查询

## 范围与 Diff

- 计划内文件：`apps/rag-api/.env.example`、`apps/rag-api/src/config/configuration.ts`、企业微信入站与 AIBot session 实现/单测、`ROADMAP.md`。
- 实际新增涉改文件：`specs/008-wecom-rag-query/` 下规格、状态、任务和验证工件。
- 范围门禁：T001 pass；T002 pass。T001/T002 报告按主人批准忽略 `.obsidian/workspace.json`；该文件未被恢复或主动编辑。T002 另将计划内的 `ROADMAP.md` 进度同步作为 T003 工件排除，并在此处保留其最终差异记录。
- 无关改动：`.obsidian/workspace.json` 原有未提交内容保留；未跟踪的 RAG V2 提案文件未触碰。

## 自动验证

| 验证 | 命令／操作 | 结果 | 证据 |
| --- | --- | --- | --- |
| WeCom session unit | `npm --prefix apps/rag-api test -- --runInBand src/modules/enterprise-collaboration/wecom-aibot-session.spec.ts` | pass，10/10 | `evidence/T001-unit-live.stdout.log` |
| 入站 RAG unit | `npm test -- --runInBand src/modules/enterprise-collaboration/im-inbound.service.spec.ts`（工作目录 `apps/rag-api/`） | pass，17/17 | 覆盖共用管理员、管理员缺失/角色错误/租户不匹配、IAM 拒绝、审计字段、来源引用与不进入 intake |
| 联合定向 unit | `npm --prefix apps/rag-api test -- --runInBand src/modules/enterprise-collaboration/im-inbound.service.spec.ts src/modules/enterprise-collaboration/wecom-aibot-session.spec.ts` | pass，27/27 | 最新工作流证据 `evidence/T002-admin-unit.stdout.log` |
| 联合定向 unit 历史沙箱复跑 | 同上 | fail：两个本地 WebSocket 用例因 `listen EPERM` 失败；入站 spec 通过。该失败发生在本次管理员改动前，当前联合复跑通过 | `evidence/T002-unit-final.stdout.log`、`evidence/T002-unit.stdout.log` |
| API build | `npm --prefix apps/rag-api run build` | pass | 最新工作流证据 `evidence/T002-admin-build.stdout.log` |
| WeCom credential subscribe smoke | `node scripts/smoke-wecom-aibot-subscribe.mjs`（工作目录 `apps/rag-api/`） | pass，`errcode=0` | `plan/enterprise-agent-workspace/evidence/wecom-aibot-subscribe-live-smoke.json` |
| 改动运行时代码 lint | `npm exec -- eslint src/config/configuration.ts src/modules/enterprise-collaboration/im-inbound.service.ts`（工作目录 `apps/rag-api/`） | pass | 最新定向运行时 lint 结果 |
| 入站测试文件 lint | 对 `im-inbound.service.spec.ts` 单独执行 ESLint | fail：6 项位于既有测试代码的格式与类型规则，不在本次新增区块 | 最新定向 lint 结果；新增测试区块自身无 lint 报错 |
| WeCom session 测试文件 lint | 对 `wecom-aibot-session.spec.ts` 单独执行 ESLint | fail：5 项位于既有测试代码；本次新增 stream 断言区块无 lint 报错 | 最新定向 lint 结果 |
| 仓库级 lint | `npm --prefix apps/rag-api run lint` | fail：1,535 errors / 23 warnings；与本次之前记录的错误数量一致 | 最新工作流证据 `evidence/T002-admin-lint.stdout.log` |
| 范围与 whitespace | T001、T002 scope gate；`git diff --check` | pass | `scope-report-T001.json`、`scope-report-T002.json` |

## 验收标准追踪

| AC | 结果 | 验证证据 | 备注 |
| --- | --- | --- | --- |
| AC-01 | 消息接入、管理员授权与 RAG 回复链路 live pass；规则内容未通过 | 两个不同企微 UserID 的测试共用同一管理员；真实群消息回执显示 `outcome=answered`、`respondSent=true`，且记录企微 UserID、管理员 userId、消息 ID；订阅 smoke `errcode=0`；`/api/v1/health` 返回 200 | 真实答案提示当前资料不足，没有返回组队规则或来源引用；需要补充/核实对应知识资料 |
| AC-02 | pass | 管理员缺失、非 admin、租户不匹配、IAM 校验失败均不调用 ChatService | 拒绝分支返回管理员权限提示 |
| AC-03 | pass | 入站测试确认不调用 `ingestWeComAibot`，同一 stream id 完成进度和答案；逐请求日志分别记录企微 UserID、消息 ID、管理员 userId、结果与回复状态 | 日志不含问题正文或答案；运行环境决定日志保留期限 |

## 例外与风险

- 全量 ESLint 未通过；本次实现文件定向 lint 通过，两个修改过的测试文件各自仍包含既有 lint 问题（6 项与 5 项）。未修改仓库无关文件来掩盖既有失败。
- BotID/Secret 已从本地运行环境读取并通过企业微信订阅握手；没有输出密钥。管理员用户名默认 `admin`，租户变量未设置时默认 `legacy`；只读检查确认本机管理员在 `legacy` 租户具备 `platform.read`。本机 Docker 开发栈的 PostgreSQL/Redis 已启动并复用既有数据卷，没有运行迁移或删除数据；RAG API 开发进程保持运行，`/api/v1/health` 返回 200。真实群聊 `@rag 组队规则是什么` 已收到回答，回执写入 `plan/enterprise-agent-workspace/evidence/wecom-group-at-live.json`，包含企业微信 UserID、消息 ID、管理员 userId、`outcome=answered` 和 `respondSent=true`。之后排查确认本机 Milvus/Elasticsearch 当时未运行，现已启动并通过健康检查；`legacy` 租户数据库有 96 篇文档、8,515 个 chunks。截图里的“资料不足”不能证明组队规则内容成功召回，需在检索依赖恢复后重新群测。没有修改实际 `.env`、数据库 schema 或部署。

## 结论

- 状态：真实群消息的 RAG 查询与回复链路已验收；回答组队规则仍缺知识库证据；T002 因仓库级 lint 未通过仍为 in_progress，T003 未启动
- 审查人：待主人验收；如需状态机关闭，需先解决或调整该 lint 门槛
- 审查时间：2026-12-05
- 人工验收证据：主人提供的企业微信群截图；真实回执 `plan/enterprise-agent-workspace/evidence/wecom-group-at-live.json`
