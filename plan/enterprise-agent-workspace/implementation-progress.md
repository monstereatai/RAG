# 企业数字员工协作平台实施进度

状态更新见 [子任务记录](implementation-subtasks.jsonl)。批次级依赖、范围和验收顺序见 [实施方案](../003-enterprise-agent-workspace.md)。父任务完成需要核对源清单的父任务验收条件。已验收 **1004 / 1015** 个子任务（另有 1 项 not_applicable，**10** 项 blocked）。O10.04 已通过既有 CI 步骤 `enterprise:readiness` 链式接入安全回归（未改 workflow YAML）。剩余阻塞见 [blockers](blockers.md)。

## Batch 0

| ID | 优先级 | 任务 | 状态 | 子任务已验收 | 证据 |
| --- | --- | --- | --- | --- | --- |
| A01 | P0 | 仓库基线 | verified | 5/5 | [基线](verification.md#仓库基线) |
| A02 | P0 | 现有能力矩阵 | verified | 5/5 | [能力矩阵](capability-matrix.md) |
| N01 | P0 | 桌面架构盘点与选型 | verified | 5/5 | [桌面迁入](verification.md#桌面迁入-rag) |

## Batch 1

| ID | 优先级 | 任务 | 状态 | 子任务已验收 | 证据 |
| --- | --- | --- | --- | --- | --- |
| A03 | P0 | 公共领域标识 | verified | 5/5 | [领域 ID](a03-domain-ids.md) · [续验](verification.md#batch-1-续-b10-b11-b13-a03-a04) |
| A04 | P0 | 共享 API 与事件契约 | verified | 5/5 | [共享契约](a04-shared-contracts.md) · [续验](verification.md#batch-1-续-b10-b11-b13-a03-a04) |
| A05 | P0 | 共享 UI 能力 | verified | 5/5 | [共享 UI 盘点](a05-shared-ui-inventory.md) |
| B01 | P0 | 容器响应式布局 | verified | 5/5 | [B01/B05/B20/O07](verification.md#batch-1-b01-b05-b20-o07) |
| B02 | P0 | 三栏拖拽和持久化 | verified | 5/5 | [工作台回归](verification.md#batch-1-工作台补齐与回归) |
| B03 | P0 | 清理重复导航与按钮 | verified | 5/5 | [续验 B03/B06](verification.md#batch-1-续-b03-b06) |
| B04 | P0 | 文件预览重复请求 | verified | 5/5 | [工作台回归](verification.md#batch-1-工作台补齐与回归) |
| B05 | P0 | 会话附件真实预览 | verified | 5/5 | [附件预览](b05-attachment-preview.md) · [B01/B05/B20/O07](verification.md#batch-1-b01-b05-b20-o07) |
| B06 | P0 | 删除语义与一致性 | verified | 5/5 | [续验 B03/B06](verification.md#batch-1-续-b03-b06) |
| B07 | P0 | 搜索选择一次性消费 | verified | 5/5 | [工作台补验](verification.md#batch-1-工作台补验-b07-b13) |
| B08 | P0 | 请求与轮询治理 | verified | 5/5 | [工作台补验](verification.md#batch-1-工作台补验-b07-b13) |
| B09 | P0 | 独立工作流检测 | verified | 5/5 | [工作台补验](verification.md#batch-1-工作台补验-b07-b13) |
| B10 | P0 | 流式消息正确性 | verified | 5/5 | [续验](verification.md#batch-1-续-b10-b11-b13-a03-a04) |
| B11 | P0 | 自动滚动与历史锚点 | verified | 4/5 (+1 N/A) | [续验](verification.md#batch-1-续-b10-b11-b13-a03-a04) |
| B12 | P0 | 输入与草稿 | verified | 5/5 | [工作台回归](verification.md#batch-1-工作台补齐与回归) |
| B13 | P0 | 附件上传 | verified | 5/5 | [续验](verification.md#batch-1-续-b10-b11-b13-a03-a04) |
| B20 | P0 | 基础 UI 质量 | verified | 5/5 | [B01/B05/B20/O07](verification.md#batch-1-b01-b05-b20-o07) |
| C01 | P0 | 菜单归组 | verified | 5/5 | [工作台补验](verification.md#batch-1-工作台补验-b07-b13) |
| C02 | P0 | 配置与执行分离 | verified | 5/5 | [配置执行盘点](c02-config-exec-inventory.md) |
| C03 | P0 | 任务与产物联动 | verified | 5/5 | [任务联动](c03-task-linkage.md) |
| O01 | P0 | 组织与身份体系 | verified | 5/5 | [身份盘点](o01-identity-inventory.md) |
| O02 | P0 | 资源级权限 | verified | 5/5 | [资源 ACL 盘点](o02-resource-acl-inventory.md) |
| O03 | P0 | 有效授权计算 | verified | 5/5 | [verification](verification.md#batch-1-o03-effective-auth) |
| O04 | P0 | Prompt Injection 防御 | verified | 5/5 | [注入防御盘点](o04-prompt-injection-inventory.md) |
| O05 | P0 | 敏感数据与凭证 | verified | 5/5 | [敏感数据盘点](o05-sensitive-data-inventory.md) |
| O06 | P0 | 业务操作一致性 | verified | 5/5 | [一致性盘点](o06-consistency-inventory.md) |
| O07 | P0 | 请求层与资源释放 | verified | 5/5 | [请求层](o07-request-layer.md) · [B01/B05/B20/O07](verification.md#batch-1-b01-b05-b20-o07) |
| O08 | P0 | 运行追踪与审计 | verified | 5/5 | [追踪关联](o08-trace-correlation.md) |
| O09 | P0 | 成本与资源限制 | verified | 5/5 | [配额盘点](o09-quota-inventory.md) |
| O10 | P0 | 安全与功能回归 | verified | 5/5 | [回归矩阵](o10-security-regression-matrix.md) · CI via `enterprise:readiness` 链 |

## Batch 2

| ID | 优先级 | 任务 | 状态 | 子任务已验收 | 证据 |
| --- | --- | --- | --- | --- | --- |
| D01 | P0 | Agent Registry | verified | 5/5 | [注册表](d01-agent-registry.md) · 持久化 migration 待确认 |
| D02 | P0 | 岗位能力配置 | verified | 5/5 | [注册表](d01-agent-registry.md) |
| D03 | P0 | 数字员工通讯录 | verified | 5/5 | [注册表](d01-agent-registry.md) · directory 合并 |
| D04 | P0 | 独立业务 Agent | verified | 5/5 | [注册表](d01-agent-registry.md) |
| D05 | P0 | Agent 私聊 | verified | 5/5 | [注册表](d01-agent-registry.md) · 线程绑定 |
| E01 | P0 | 群聊模型 | verified | 5/5 | settings/类型/Agent 成员 · [HTTP](verification.md#batch-2-企业协作-http-和使用端) |
| E02 | P0 | 群创建与成员操作 | verified | 5/5 | human+agent 成员 API · assertCallableMember |
| E03 | P0 | 群消息持久化 | verified | 5/5 | envelope + delivery 状态 |
| E04 | P0 | @ 选择器 | verified | 5/5 | `mention-resolution.spec.ts` |
| E05 | P0 | 精确调度 | verified | 5/5 | agent-only dispatch + input-governance |
| E06 | P0 | 群内项目选择 | verified | 5/5 | `project-entity-resolve.spec.ts` |
| E07 | P0 | 群上下文构建 | verified | 5/5 | `group-run-context.spec.ts` |
| E08 | P0 | 群消息授权 | verified | 5/5 | `group-reply-audience.spec.ts` |
| E09 | P0 | 消息与任务卡片 | verified | 5/5 | `message-card.spec.ts` |
| E10 | P0 | 群内业务操作 | verified | 5/5 | `group-business-flow.spec.ts` |
| F01 | P0 | 业务数据权威来源 | verified | 5/5 | [业务来源](f01-business-sources.md) |
| F02 | P0 | 业务 Tool Registry | verified | 5/5 | `business-tool-registry.spec.ts` |
| F03 | P0 | 结构化字段提取 | verified | 5/5 | `operation-draft.spec.ts` |
| F04 | P0 | 多轮补录 | verified | 5/5 | `operation-draft.spec.ts` |
| F05 | P0 | 写入预览与确认 | verified | 5/5 | `controlled-business-write.spec.ts` |
| F06 | P0 | 受控业务写入 | verified | 5/5 | `controlled-business-write.spec.ts` |
| F07 | P0 | 受控查询 | verified | 5/5 | `controlled-business-write.spec.ts` |
| F08 | P0 | Text2SQL 安全 | verified | 5/5 | [验证](verification.md#text2sql-执行前安全约束) |
| F09 | P0 | 业务数据分析 | verified | 5/5 | [验证](verification.md#确定性分析与报告模板) |
| F10 | P0 | 读写审计 | verified | 5/5 | `business-operation-audit.spec.ts` |
| G01 | P0 | Project 容器 | verified | 5/5 | [项目模型](g01-project-model.md) |
| G02 | P0 | 项目资源关联 | verified | 5/5 | [项目来源消息追溯](verification.md#项目来源消息追溯) · [审批验证与数据源定位](verification.md#审批验证与数据源定位) |
| G03 | P0 | 项目上下文 | verified | 5/5 | buildProjectContext + 归档撤权门禁 |
| G04 | P0 | 项目入口 | verified | 5/5 | `project-entry.spec.ts` |
| G05 | P0 | 现有产研接入 | verified | 5/5 | `project-run-surface` + 既有 workflow 入口 |
| H01 | P0 | 岗位与依赖 | verified | 5/5 | `production-role-view.spec.ts` |
| H07 | P0 | 电商 Agent 定义 | verified | 5/5 | [验证](verification.md#电商单-agent-与授权) |
| H08 | P0 | 电商读写工具 | verified | 5/5 | [验证](verification.md#销售审批与快照版本) |
| H09 | P0 | 经营指标分析 | verified | 5/5 | [验证](verification.md#经营指标与快照来源) |
| H14 | P0 | 数据分析 Agent 接入 | verified | 5/5 | [验证](verification.md#text2sql-项目适配与查询回执) |
| H15 | P0 | 语义指标与数据源 | verified | 5/5 | [验证](verification.md#text2sql-项目适配与查询回执) |
| H16 | P0 | 查询与计算执行 | verified | 5/5 | [验证](verification.md#text2sql-项目适配与查询回执) |
| I01 | P0 | Runtime 适配 | verified | 5/5 | [Runtime 适配](verification.md#runtime-适配) |
| I02 | P0 | 输入治理与路由 | verified | 5/5 | [共享 Agent Core](verification.md#共享-agent-corei02-i08) |
| I03 | P0 | 上下文工程 | verified | 5/5 | [共享 Agent Core](verification.md#共享-agent-corei02-i08) |
| I04 | P0 | RAG 与数据治理 | verified | 5/5 | [共享 Agent Core](verification.md#共享-agent-corei02-i08) |
| I05 | P0 | Skills/Tools/MCP 调度 | verified | 5/5 | [共享 Agent Core](verification.md#共享-agent-corei02-i08) |
| I06 | P0 | Task 与 Run 分离 | verified | 5/5 | [共享 Agent Core](verification.md#共享-agent-corei02-i08) |
| I07 | P0 | 状态统一适配 | verified | 5/5 | [共享 Agent Core](verification.md#共享-agent-corei02-i08) |
| I08 | P0 | 任务队列与幂等 | verified | 5/5 | [共享 Agent Core](verification.md#共享-agent-corei02-i08) |
| I09 | P0 | Checkpoint 与恢复 | verified | 5/5 | `checkpoint-recovery.spec.ts` |
| I10 | P0 | 任务预算与终止 | verified | 5/5 | `run-budget.spec.ts` |
| J01 | P0 | Channel Gateway 契约 | verified | 5/5 | `channel-message.spec.ts` |
| J02 | P0 | 身份与群绑定 | verified | 5/5 | `external-identity-bind.spec.ts` |
| J03 | P0 | 事件幂等与安全 | verified | 5/5 | `channel-webhook-security.spec.ts` |
| K01 | P0 | 统一审批中心 | verified | 5/5 | [审批盘点](k01-approval-inventory.md) |
| K02 | P0 | 风险分级 | verified | 5/5 | `operation-risk-policy.spec.ts` |
| M01 | P0 | 统一知识接入 | verified | 5/5 | [RAG 盘点](m01-enterprise-rag.md) |

## Batch 3

| ID | 优先级 | 任务 | 状态 | 子任务已验收 | 证据 |
| --- | --- | --- | --- | --- | --- |
| B14 | P1 | 消息与引用体验 | verified | 5/5 | [消息体验](b14-message-experience.md) |
| B15 | P1 | 会话管理 | verified | 5/5 | [会话管理](b15-conversation-mgmt.md) · Redis prefs API |
| B16 | P1 | 动态右侧工作区 | verified | 5/5 | [右侧工作区](b16-workspace-panels.md) |
| B17 | P1 | 岗位与模型配置收纳 | verified | 5/5 | [岗位模型](b17-role-model-config.md) |
| B18 | P1 | 全局/工作台搜索入口 | verified | 5/5 | [工作台搜索](b18-workbench-search.md) · AdminShell 全局属 M09 |
| B21 | P1 | 组件拆分与性能 | verified | 5/5 | [拆分盘点](b21-component-split.md) · 无 profiling 不做虚拟列表 |
| C04 | P1 | 数字员工与组织管理 | verified | 5/5 | [数字员工管理](c04-digital-employees-admin.md) · 进程内存储 |
| C06 | P1 | 业务连接器管理 | verified | 5/5 | [连接器盘点](c06-connectors-inventory.md) · ConnectorCredentialVault |
| C07 | P1 | 平台运营中心 | verified | 5/5 | [运营中心](c07-ops-hub.md) · 复用 agent-ops |
| C08 | P1 | 知识与评测治理 | verified | 5/5 | [知识评测盘点](c08-knowledge-eval-inventory.md) |
| C09 | P1 | 数据大盘与权限治理 | verified | 5/5 | [指标口径](c09-metrics-definitions.md) · `ops-metrics.ts` |
| D06 | P1 | 数字员工状态 | verified | 5/5 | [状态](d06-agent-status.md) |
| D07 | P1 | 角色与能力组合 | verified | 5/5 | [能力组合](d07-role-skill-composition.md) |
| E11 | P1 | 群内协作任务 | verified | 5/5 | [协作任务](e11-collab-tasks.md) |
| E12 | P1 | 群内审批 | verified | 5/5 | [群审批](e12-group-approval.md) |
| E13 | P1 | 群到项目/任务联动 | verified | 5/5 | [资源链接](e13-resource-links.md) |
| E14 | P1 | 消息体验 | verified | 5/5 | [消息体验](e14-message-experience.md) · Redis message-prefs |
| E15 | P1 | 群调度防循环 | verified | 5/5 | [防循环](e15-dispatch-guard.md) |
| F11 | P1 | 批量导入与补录 | verified | 5/5 | [批量导入](f11-batch-import.md) |
| F12 | P1 | 纠错与回滚 | verified | 5/5 | [纠错补偿](f12-correction.md) |
| F13 | P1 | 业务系统集成 | verified | 5/5 | [连接器契约](f13-connectors.md) · live ERP/CRM 缺账号 |
| F14 | P1 | 数据质量与语义层 | verified | 5/5 | [语义层](f14-semantic-layer.md) |
| G06 | P1 | 通用 ProjectShell | verified | 5/5 | [ProjectShell](g06-project-shell.md) |
| G07 | P1 | 项目级 AI 助手 | verified | 5/5 | [项目助手](g07-project-assistant.md) |
| G08 | P1 | 项目计划与协作 | verified | 5/5 | [项目计划](g08-project-plan.md) |
| G09 | P1 | 项目状态与交付 | verified | 5/5 | [项目状态](g09-project-status.md) |
| G10 | P1 | 项目级知识与记忆 | verified | 5/5 | [项目记忆](g10-project-memory.md) |
| H02 | P1 | Coding Agent 工作区 | verified | 5/5 | [Coding 工作区复用](h02-coding-workspace.md) |
| H03 | P1 | 验证中心 | verified | 5/5 | [项目 QA 报告和审阅](verification.md#项目-qa-报告和审阅) · [源码和检查依据](verification.md#qa-报告对应源码和检查依据) · [编码检查和变更摘要](verification.md#编码检查和文件变更摘要) |
| H04 | P1 | Git 与版本 | verified | 5/5 | [源码与版本接口核对](verification.md#产物源码与版本接口核对) · [原产物行级差异](verification.md#项目产物行级差异) · [Git 推送确认](verification.md#git-工作分支推送确认) · [版本审批](verification.md#项目产物版本审批) · [双端审批](verification.md#项目版本审批交互) |
| H05 | P1 | Sandbox 与交付 | verified | 5/5 | 隔离/资源/TTL/soft disk 已验 · overlay2 硬磁盘不宣称 |
| H06 | P1 | 追加需求 | verified | 5/5 | [差异计划](verification.md#追加需求差异计划) · [复用检查](verification.md#增量执行计划与复用检查) · [实际执行](verification.md#追加需求增量派发与实际执行) |
| H10 | P1 | 电商专业面板 | verified | 5/5 | [验证](verification.md#电商专业面板) |
| H11 | P1 | 外部店铺与竞品数据 | blocked | 4/5 | [H11/H12](h11-h12-blockers.md) · H11.02–05 mock 已验 · H11.01 凭证待确认 |
| H12 | P1 | 运营任务与受控执行 | verified | 5/5 | Skill I/O 契约 · 执行依赖 H11 |
| H17 | P1 | 数据分析专业面板 | verified | 5/5 | [验证](verification.md#分析面板与版本化交付) · [受控 SQL](verification.md#受控-sql-编辑与执行) |
| H18 | P1 | 分析交付 | verified | 5/5 | [验证](verification.md#确定性分析与报告模板) |
| H20 | P1 | 运维 Agent 接入 | verified | 5/5 | [项目运维 Agent 与监控](verification.md#项目运维-agent-与监控) |
| H21 | P1 | 告警与证据查询 | verified | 5/5 | [告警与根因证据](verification.md#运维告警与根因证据) |
| H22 | P1 | 运维专业面板 | verified | 5/5 | [运维面板、群告警与任务定位](verification.md#运维面板群告警与任务定位) |
| H23 | P1 | 修复审批与 Runbook | verified | 5/5 | [受控 Runbook 验收](verification.md#受控-runbook-阶段验证) |
| H24 | P1 | 恢复验证和复盘 | verified | 5/5 | [恢复验证和复盘](verification.md#恢复验证与复盘接入) |
| I11 | P1 | 执行计划与轨迹 | verified | 5/5 | [执行计划](i11-execution-plan.md) |
| I12 | P1 | 统一任务中心 | verified | 5/5 | [任务中心](i12-task-center.md) |
| I13 | P1 | 任务分配与人工接管 | verified | 5/5 | [任务分配](i13-task-assign.md) |
| I14 | P1 | 多 Agent 协作 | verified | 5/5 | [协作 DAG](i14-multi-agent-dag.md) |
| I15 | P1 | 统一事件展示 | verified | 5/5 | [事件流](i15-event-feed.md) |
| K03 | P1 | 人工确认与驳回 | verified | 5/5 | [K03–K09](k03-k09-contracts.md) |
| K04 | P1 | 统一文件中心 | verified | 5/5 | [K03–K09](k03-k09-contracts.md) |
| K05 | P1 | 安全预览 | verified | 5/5 | [K03–K09](k03-k09-contracts.md) |
| K06 | P1 | 原文件持久化 | verified | 5/5 | [K03–K09](k03-k09-contracts.md) |
| K07 | P1 | 真实版本与 Diff | verified | 5/5 | [K03–K09](k03-k09-contracts.md) |
| K08 | P1 | 交付与分享 | verified | 5/5 | [K03–K09](k03-k09-contracts.md) |
| K09 | P1 | 统一验证视图 | verified | 5/5 | [K03–K09](k03-k09-contracts.md) |

## Batch 4

| ID | 优先级 | 任务 | 状态 | 子任务已验收 | 证据 |
| --- | --- | --- | --- | --- | --- |
| C05 | P1 | 工作群与渠道管理 | verified | 5/5 | [群管理复用](c05-group-admin.md) |
| J04 | P1 | 钉钉接入调研与配置 | verified | 5/5 | [钉钉调研](j04-dingtalk-research.md) · 2026-11-30 |
| J05 | P1 | 钉钉消息接收 | blocked | 4/5 | 仅 Stream 真群 @ 生成来源合格的 group-at；HTTP fixture 不生成 live 回执 · J05.05 待 ClientId/真群 |
| J06 | P1 | 钉钉回复与任务卡片 | blocked | 4/5 | sessionWebhook ack；respondSent 覆盖 receipt · J06.05 待 ClientId live |
| J07 | P1 | 企业微信接入调研与配置 | verified | 5/5 | [企微调研](j07-wecom-research.md) · 2026-11-30 |
| J08 | P1 | 企业微信消息接收 | blocked | 4/5 | 当前 group-at receipt 来自 HTTP fixture；需 WebSocket 真群 @ |
| J09 | P1 | 企业微信回复与任务卡片 | blocked | 4/5 | 当前 receipt `respondSent=false`；需真群业务闭环与回复 |
| J10 | P1 | 单机器人多岗位路由 | verified | 5/5 | `channel-adapter-contract` 岗位别名 |
| J12 | P1 | 群数据与消息同步 | verified | 5/5 | `channel-sync` · loop dedupe |
| J13 | P1 | 外部审批交互 | verified | 5/5 | `channel-approval-callback` |
| J14 | P1 | 消息投递可靠性 | verified | 5/5 | `channel-delivery-outbox` |
| J15 | P1 | 附件与内容安全 | verified | 5/5 | `channel-attachment-security` SSRF |
| J16 | P1 | 渠道管理与诊断 | verified | 5/5 | `channel-ops-diagnostics` |
| J17 | P1 | 双平台真实端到端验收 | blocked | 1/5 | 仅 J17.04 契约故障场景已验；两平台业务闭环和 live 证据待补 |
| L05 | P1 | 通知中心 | verified | 5/5 | `notification-center` |
| L06 | P1 | 多渠道通知 | verified | 5/5 | `multi-channel-notify` |

## Batch 5

| ID | 优先级 | 任务 | 状态 | 子任务已验收 | 证据 |
| --- | --- | --- | --- | --- | --- |
| L01 | P1 | 定时任务 | verified | 5/5 | [调度盘点](l01-scheduler-inventory.md) · `scheduled-job-policy` |
| L02 | P1 | 业务事件触发 | verified | 5/5 | `business-event-trigger` |
| L03 | P1 | 主动调查与建议 | verified | 5/5 | `proactive-suggestion` |
| L04 | P1 | 智能日报/周报 | verified | 5/5 | `enterprise-report` |
| M02 | P1 | 记忆分层 | verified | 5/5 | `memory-layer-governance` |
| M03 | P1 | 记忆治理 | verified | 5/5 | `memory-layer-governance` |
| M04 | P1 | 每日/每周摘要 | verified | 5/5 | `enterprise-report` |
| M05 | P1 | Skills 能力中心 | verified | 5/5 | `skills-capability-center` |
| M08 | P1 | 企业统一搜索 | verified | 5/5 | `enterprise-unified-search` |
| M09 | P1 | 搜索体验 | verified | 5/5 | `enterprise-search-ux` |

## Batch 6

| ID | 优先级 | 任务 | 状态 | 子任务已验收 | 证据 |
| --- | --- | --- | --- | --- | --- |
| A06 | P1 | 应用边界 | verified | 5/5 | `app-boundary` |
| B19 | P2 | 桌面交互效率 | verified | 5/5 | `desktop-interaction-state` |
| N02 | P1 | 安全 IPC 与窗口 | verified | 5/5 | `desktop-host-policy` IPC |
| N03 | P1 | 本地文件与目录授权 | verified | 5/5 | `desktop-host-policy` grants |
| N04 | P1 | 本地/远程执行环境 | verified | 5/5 | `desktop-host-policy` exec |
| N05 | P1 | Git 与本地项目 | verified | 5/5 | `desktop-host-policy` git |
| N06 | P1 | 后台任务与恢复 | verified | 5/5 | local vs server task |
| N07 | P1 | 本地缓存与离线 | verified | 5/5 | offline cache policy |
| N08 | P1 | 系统集成 | verified | 5/5 | deeplink authz |
| N09 | P1 | 客户端发布与更新 | verified | 5/5 | [发布盘点](n09-release-inventory.md) · N09.05 本机 macOS 安装/运行时/失败 + 更新契约已验（主人豁免生产公证） |
| O11 | P1 | 评测数据集 | verified | 5/5 | `eval-dataset-governance` |
| O12 | P1 | 分业务评测 | verified | 5/5 | deterministic > judge |
| O13 | P1 | 可观测性大盘 | verified | 5/5 | `observability-board-policy` |
| O14 | P1 | 性能与容量验证 | verified | 5/5 | `perf-baseline` |
| O15 | P1 | 端到端自动化测试 | blocked | 4/5 | mock/sandbox + 阻塞≠通过已验 · O15.03 live 企业用例待凭证 |
| O16 | P1 | 数据保留与生命周期 | verified | 5/5 | `data-retention-policy` |
| O17 | P1 | 可访问性与发布质量 | verified | 5/5 | `release-quality-gate` |

## Batch 7

| ID | 优先级 | 任务 | 状态 | 子任务已验收 | 证据 |
| --- | --- | --- | --- | --- | --- |
| A07 | P2 | 模块注册机制 | verified | 5/5 | `batch7-extensibility` ModuleRegistry |
| C10 | P2 | 业务模板发布 | verified | 5/5 | `publishTemplate` |
| D08 | P2 | 主管 Agent 与委派 | verified | 5/5 | `buildDelegation` |
| E16 | P2 | 跨部门协作 | verified | 5/5 | `assertCrossDeptDispatch` |
| G11 | P2 | ProjectTemplate | verified | 5/5 | `assertProjectTemplate` |
| G12 | P2 | 专业面板注册机制 | verified | 5/5 | `PanelRegistry` |
| G13 | P2 | 多业务项目管理 | verified | 5/5 | `filterProjects` |
| H13 | P2 | 运营自动化 | verified | 5/5 | `assertOpsAutomationRule` |
| H19 | P2 | 定时经营分析 | verified | 5/5 | [项目定时分析订阅](verification.md#项目定时分析订阅) |
| H25 | P2 | 事件驱动故障响应 | verified | 5/5 | [事件驱动故障响应](verification.md#告警合同和内部投递) |
| I16 | P2 | 策略化执行选择 | verified | 5/5 | `selectExecStrategy` |
| J11 | P2 | 独立岗位机器人 | verified | 5/5 | [岗位机器人调研](j11-role-bots-research.md) |
| J18 | P2 | 多渠道扩展 | verified | 5/5 | `registerChannelAdapters` |
| L07 | P2 | 跨系统自动化 | verified | 5/5 | `assertConnectorStep` |
| L08 | P2 | 主管跨部门汇总 | verified | 5/5 | `collectDeptSummary` |
| M06 | P2 | 经验转 Skill | verified | 5/5 | skill candidate publish gate |
| M07 | P2 | 持续优化反馈 | verified | 5/5 | `clusterFeedback` |
| N10 | P2 | 本地 MCP | verified | 5/5 | `assertLocalMcpLaunch` |
| N11 | P2 | 多窗口/多项目 | verified | 5/5 | `MultiWindowStore` |
| N12 | P3 | 浏览器工具与本地模型 | verified | 5/5 | `assertBrowserAutomation` |
