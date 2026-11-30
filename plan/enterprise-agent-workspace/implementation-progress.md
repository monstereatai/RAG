# 企业数字员工协作平台实施进度

状态更新见 [子任务记录](implementation-subtasks.jsonl)。批次级依赖、范围和验收顺序见 [实施方案](../003-enterprise-agent-workspace.md)。父任务完成需要核对源清单的父任务验收条件。已验收 215 / 1015 个子任务，覆盖仓库基线及 Batch 1 至 Batch 3、Batch 7 的部分交付。

## Batch 0

| ID | 优先级 | 任务 | 状态 | 子任务已验收 | 证据 |
| --- | --- | --- | --- | --- | --- |
| A01 | P0 | 仓库基线 | verified | 5/5 | [基线](verification.md#仓库基线) |
| A02 | P0 | 现有能力矩阵 | verified | 5/5 | [能力矩阵](capability-matrix.md) |
| N01 | P0 | 桌面架构盘点与选型 | verified | 5/5 | [桌面迁入](verification.md#桌面迁入-rag) |

## Batch 1

| ID | 优先级 | 任务 | 状态 | 子任务已验收 | 证据 |
| --- | --- | --- | --- | --- | --- |
| A03 | P0 | 公共领域标识 | in_progress | 0/5 | [HTTP 与使用端](verification.md#batch-2-企业协作-http-和使用端) |
| A04 | P0 | 共享 API 与事件契约 | in_progress | 0/5 | [HTTP 与使用端](verification.md#batch-2-企业协作-http-和使用端) |
| A05 | P0 | 共享 UI 能力 | pending | 0/5 |  |
| B01 | P0 | 容器响应式布局 | pending | 0/5 |  |
| B02 | P0 | 三栏拖拽和持久化 | in_progress | 5/5 | [工作台回归](verification.md#batch-1-工作台补齐与回归) |
| B03 | P0 | 清理重复导航与按钮 | pending | 0/5 |  |
| B04 | P0 | 文件预览重复请求 | verified | 5/5 | [工作台回归](verification.md#batch-1-工作台补齐与回归) |
| B05 | P0 | 会话附件真实预览 | pending | 0/5 |  |
| B06 | P0 | 删除语义与一致性 | pending | 0/5 |  |
| B07 | P0 | 搜索选择一次性消费 | in_progress | 3/5 | [工作台](verification.md#batch-1-工作台证据) |
| B08 | P0 | 请求与轮询治理 | in_progress | 1/5 | [工作台](verification.md#batch-1-工作台证据) |
| B09 | P0 | 独立工作流检测 | in_progress | 4/5 | [工作台](verification.md#batch-1-工作台证据) |
| B10 | P0 | 流式消息正确性 | in_progress | 1/5 | [工作台回归](verification.md#batch-1-工作台补齐与回归) |
| B11 | P0 | 自动滚动与历史锚点 | in_progress | 3/5 | [工作台回归](verification.md#batch-1-工作台补齐与回归) |
| B12 | P0 | 输入与草稿 | verified | 5/5 | [工作台回归](verification.md#batch-1-工作台补齐与回归) |
| B13 | P0 | 附件上传 | in_progress | 3/5 | [工作台回归](verification.md#batch-1-工作台补齐与回归) |
| B20 | P0 | 基础 UI 质量 | pending | 0/5 |  |
| C01 | P0 | 菜单归组 | in_progress | 4/5 | [工作台](verification.md#batch-1-工作台证据) |
| C02 | P0 | 配置与执行分离 | pending | 0/5 |  |
| C03 | P0 | 任务与产物联动 | pending | 0/5 |  |
| O01 | P0 | 组织与身份体系 | pending | 0/5 |  |
| O02 | P0 | 资源级权限 | pending | 0/5 |  |
| O03 | P0 | 有效授权计算 | pending | 0/5 |  |
| O04 | P0 | Prompt Injection 防御 | pending | 0/5 |  |
| O05 | P0 | 敏感数据与凭证 | pending | 0/5 |  |
| O06 | P0 | 业务操作一致性 | pending | 0/5 |  |
| O07 | P0 | 请求层与资源释放 | pending | 0/5 |  |
| O08 | P0 | 运行追踪与审计 | pending | 0/5 |  |
| O09 | P0 | 成本与资源限制 | pending | 0/5 |  |
| O10 | P0 | 安全与功能回归 | pending | 0/5 |  |

## Batch 2

| ID | 优先级 | 任务 | 状态 | 子任务已验收 | 证据 |
| --- | --- | --- | --- | --- | --- |
| D01 | P0 | Agent Registry | pending | 0/5 |  |
| D02 | P0 | 岗位能力配置 | pending | 0/5 |  |
| D03 | P0 | 数字员工通讯录 | in_progress | 0/5 | [HTTP 与使用端](verification.md#batch-2-企业协作-http-和使用端) |
| D04 | P0 | 独立业务 Agent | pending | 0/5 |  |
| D05 | P0 | Agent 私聊 | pending | 0/5 |  |
| E01 | P0 | 群聊模型 | in_progress | 1/5 | [HTTP 与使用端](verification.md#batch-2-企业协作-http-和使用端) |
| E02 | P0 | 群创建与成员操作 | in_progress | 2/5 | [HTTP 与使用端](verification.md#batch-2-企业协作-http-和使用端) |
| E03 | P0 | 群消息持久化 | in_progress | 3/5 | [引用与断网恢复](verification.md#群消息引用和断网恢复) |
| E04 | P0 | @ 选择器 | in_progress | 0/5 | [HTTP 与使用端](verification.md#batch-2-企业协作-http-和使用端) |
| E05 | P0 | 精确调度 | pending | 0/5 |  |
| E06 | P0 | 群内项目选择 | in_progress | 1/5 | [工作群默认项目](verification.md#工作群默认项目) |
| E07 | P0 | 群上下文构建 | pending | 0/5 |  |
| E08 | P0 | 群消息授权 | in_progress | 0/5 | [HTTP 与使用端](verification.md#batch-2-企业协作-http-和使用端) |
| E09 | P0 | 消息与任务卡片 | pending | 0/5 |  |
| E10 | P0 | 群内业务操作 | pending | 0/5 |  |
| F01 | P0 | 业务数据权威来源 | pending | 0/5 |  |
| F02 | P0 | 业务 Tool Registry | pending | 0/5 |  |
| F03 | P0 | 结构化字段提取 | pending | 0/5 |  |
| F04 | P0 | 多轮补录 | pending | 0/5 |  |
| F05 | P0 | 写入预览与确认 | pending | 0/5 |  |
| F06 | P0 | 受控业务写入 | pending | 0/5 |  |
| F07 | P0 | 受控查询 | pending | 0/5 |  |
| F08 | P0 | Text2SQL 安全 | verified | 5/5 | [验证](verification.md#text2sql-执行前安全约束) |
| F09 | P0 | 业务数据分析 | verified | 5/5 | [验证](verification.md#确定性分析与报告模板) |
| F10 | P0 | 读写审计 | pending | 0/5 |  |
| G01 | P0 | Project 容器 | in_progress | 2/5 | [HTTP 与使用端](verification.md#batch-2-企业协作-http-和使用端) |
| G02 | P0 | 项目资源关联 | verified | 5/5 | [项目来源消息追溯](verification.md#项目来源消息追溯) · [审批验证与数据源定位](verification.md#审批验证与数据源定位) |
| G03 | P0 | 项目上下文 | in_progress | 0/5 | [项目上下文检索和预算](verification.md#项目上下文检索和预算) · [产研运行接入](verification.md#产研工作流加载项目上下文) |
| G04 | P0 | 项目入口 | in_progress | 2/5 | [确认群消息关联项目](verification.md#确认群消息关联项目) |
| G05 | P0 | 现有产研接入 | in_progress | 2/5 | [从项目启动产研工作流](verification.md#从项目启动产研工作流) · [隔离队列](verification.md#隔离队列补投审批与取消) · [审批与取消控件](verification.md#项目工作流审批与取消控件) · [任务与产物](verification.md#项目工作流任务与产物) · [原件下载](verification.md#项目工作流原件下载) · [编码任务操作](verification.md#项目编码任务操作) · [QA 审阅](verification.md#项目-qa-报告和审阅) |
| H01 | P0 | 岗位与依赖 | pending | 0/5 |  |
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
| I09 | P0 | Checkpoint 与恢复 | pending | 0/5 |  |
| I10 | P0 | 任务预算与终止 | pending | 0/5 |  |
| J01 | P0 | Channel Gateway 契约 | pending | 0/5 |  |
| J02 | P0 | 身份与群绑定 | pending | 0/5 |  |
| J03 | P0 | 事件幂等与安全 | pending | 0/5 |  |
| K01 | P0 | 统一审批中心 | pending | 0/5 |  |
| K02 | P0 | 风险分级 | pending | 0/5 |  |
| M01 | P0 | 统一知识接入 | pending | 0/5 |  |

## Batch 3

| ID | 优先级 | 任务 | 状态 | 子任务已验收 | 证据 |
| --- | --- | --- | --- | --- | --- |
| B14 | P1 | 消息与引用体验 | pending | 0/5 |  |
| B15 | P1 | 会话管理 | pending | 0/5 |  |
| B16 | P1 | 动态右侧工作区 | pending | 0/5 |  |
| B17 | P1 | 岗位与模型配置收纳 | pending | 0/5 |  |
| B18 | P1 | 全局/工作台搜索入口 | pending | 0/5 |  |
| B21 | P1 | 组件拆分与性能 | pending | 0/5 |  |
| C04 | P1 | 数字员工与组织管理 | pending | 0/5 |  |
| C06 | P1 | 业务连接器管理 | pending | 0/5 |  |
| C07 | P1 | 平台运营中心 | pending | 0/5 |  |
| C08 | P1 | 知识与评测治理 | pending | 0/5 |  |
| C09 | P1 | 数据大盘与权限治理 | pending | 0/5 |  |
| D06 | P1 | 数字员工状态 | pending | 0/5 |  |
| D07 | P1 | 角色与能力组合 | pending | 0/5 |  |
| E11 | P1 | 群内协作任务 | pending | 0/5 |  |
| E12 | P1 | 群内审批 | pending | 0/5 |  |
| E13 | P1 | 群到项目/任务联动 | pending | 0/5 |  |
| E14 | P1 | 消息体验 | pending | 0/5 |  |
| E15 | P1 | 群调度防循环 | pending | 0/5 |  |
| F11 | P1 | 批量导入与补录 | pending | 0/5 |  |
| F12 | P1 | 纠错与回滚 | pending | 0/5 |  |
| F13 | P1 | 业务系统集成 | pending | 0/5 |  |
| F14 | P1 | 数据质量与语义层 | pending | 0/5 |  |
| G06 | P1 | 通用 ProjectShell | pending | 0/5 |  |
| G07 | P1 | 项目级 AI 助手 | pending | 0/5 |  |
| G08 | P1 | 项目计划与协作 | pending | 0/5 |  |
| G09 | P1 | 项目状态与交付 | pending | 0/5 |  |
| G10 | P1 | 项目级知识与记忆 | pending | 0/5 |  |
| H02 | P1 | Coding Agent 工作区 | pending | 0/5 |  |
| H03 | P1 | 验证中心 | verified | 5/5 | [项目 QA 报告和审阅](verification.md#项目-qa-报告和审阅) · [源码和检查依据](verification.md#qa-报告对应源码和检查依据) · [编码检查和变更摘要](verification.md#编码检查和文件变更摘要) |
| H04 | P1 | Git 与版本 | verified | 5/5 | [源码与版本接口核对](verification.md#产物源码与版本接口核对) · [原产物行级差异](verification.md#项目产物行级差异) · [Git 推送确认](verification.md#git-工作分支推送确认) · [版本审批](verification.md#项目产物版本审批) · [双端审批](verification.md#项目版本审批交互) |
| H05 | P1 | Sandbox 与交付 | in_progress | 3/5 | [Sandbox 基线](verification.md#sandbox-基线复核) · [交付包绑定](verification.md#编码交付包与源码检查绑定) · [真实生命周期](verification.md#真实-sandbox-生命周期) · [项目入口](verification.md#项目-sandbox-来源与操作) · [限额和票据](verification.md#sandbox-限额与票据) |
| H06 | P1 | 追加需求 | verified | 5/5 | [差异计划](verification.md#追加需求差异计划) · [复用检查](verification.md#增量执行计划与复用检查) · [实际执行](verification.md#追加需求增量派发与实际执行) |
| H10 | P1 | 电商专业面板 | verified | 5/5 | [验证](verification.md#电商专业面板) |
| H11 | P1 | 外部店铺与竞品数据 | pending | 0/5 |  |
| H12 | P1 | 运营任务与受控执行 | pending | 0/5 |  |
| H17 | P1 | 数据分析专业面板 | verified | 5/5 | [验证](verification.md#分析面板与版本化交付) · [受控 SQL](verification.md#受控-sql-编辑与执行) |
| H18 | P1 | 分析交付 | verified | 5/5 | [验证](verification.md#确定性分析与报告模板) |
| H20 | P1 | 运维 Agent 接入 | verified | 5/5 | [项目运维 Agent 与监控](verification.md#项目运维-agent-与监控) |
| H21 | P1 | 告警与证据查询 | verified | 5/5 | [告警与根因证据](verification.md#运维告警与根因证据) |
| H22 | P1 | 运维专业面板 | verified | 5/5 | [运维面板、群告警与任务定位](verification.md#运维面板群告警与任务定位) |
| H23 | P1 | 修复审批与 Runbook | verified | 5/5 | [受控 Runbook 验收](verification.md#受控-runbook-阶段验证) |
| H24 | P1 | 恢复验证和复盘 | verified | 5/5 | [恢复验证和复盘](verification.md#恢复验证与复盘接入) |
| I11 | P1 | 执行计划与轨迹 | pending | 0/5 |  |
| I12 | P1 | 统一任务中心 | pending | 0/5 |  |
| I13 | P1 | 任务分配与人工接管 | pending | 0/5 |  |
| I14 | P1 | 多 Agent 协作 | pending | 0/5 |  |
| I15 | P1 | 统一事件展示 | pending | 0/5 |  |
| K03 | P1 | 人工确认与驳回 | pending | 0/5 |  |
| K04 | P1 | 统一文件中心 | pending | 0/5 |  |
| K05 | P1 | 安全预览 | pending | 0/5 |  |
| K06 | P1 | 原文件持久化 | pending | 0/5 |  |
| K07 | P1 | 真实版本与 Diff | pending | 0/5 |  |
| K08 | P1 | 交付与分享 | pending | 0/5 |  |
| K09 | P1 | 统一验证视图 | pending | 0/5 |  |

## Batch 4

| ID | 优先级 | 任务 | 状态 | 子任务已验收 | 证据 |
| --- | --- | --- | --- | --- | --- |
| C05 | P1 | 工作群与渠道管理 | pending | 0/5 |  |
| J04 | P1 | 钉钉接入调研与配置 | pending | 0/5 |  |
| J05 | P1 | 钉钉消息接收 | pending | 0/5 |  |
| J06 | P1 | 钉钉回复与任务卡片 | pending | 0/5 |  |
| J07 | P1 | 企业微信接入调研与配置 | pending | 0/5 |  |
| J08 | P1 | 企业微信消息接收 | pending | 0/5 |  |
| J09 | P1 | 企业微信回复与任务卡片 | pending | 0/5 |  |
| J10 | P1 | 单机器人多岗位路由 | pending | 0/5 |  |
| J12 | P1 | 群数据与消息同步 | pending | 0/5 |  |
| J13 | P1 | 外部审批交互 | pending | 0/5 |  |
| J14 | P1 | 消息投递可靠性 | pending | 0/5 |  |
| J15 | P1 | 附件与内容安全 | pending | 0/5 |  |
| J16 | P1 | 渠道管理与诊断 | pending | 0/5 |  |
| J17 | P1 | 双平台真实端到端验收 | pending | 0/5 |  |
| L05 | P1 | 通知中心 | pending | 0/5 |  |
| L06 | P1 | 多渠道通知 | pending | 0/5 |  |

## Batch 5

| ID | 优先级 | 任务 | 状态 | 子任务已验收 | 证据 |
| --- | --- | --- | --- | --- | --- |
| L01 | P1 | 定时任务 | pending | 0/5 |  |
| L02 | P1 | 业务事件触发 | pending | 0/5 |  |
| L03 | P1 | 主动调查与建议 | pending | 0/5 |  |
| L04 | P1 | 智能日报/周报 | pending | 0/5 |  |
| M02 | P1 | 记忆分层 | pending | 0/5 |  |
| M03 | P1 | 记忆治理 | pending | 0/5 |  |
| M04 | P1 | 每日/每周摘要 | pending | 0/5 |  |
| M05 | P1 | Skills 能力中心 | pending | 0/5 |  |
| M08 | P1 | 企业统一搜索 | pending | 0/5 |  |
| M09 | P1 | 搜索体验 | pending | 0/5 |  |

## Batch 6

| ID | 优先级 | 任务 | 状态 | 子任务已验收 | 证据 |
| --- | --- | --- | --- | --- | --- |
| A06 | P1 | 应用边界 | pending | 0/5 |  |
| B19 | P2 | 桌面交互效率 | pending | 0/5 |  |
| N02 | P1 | 安全 IPC 与窗口 | pending | 0/5 |  |
| N03 | P1 | 本地文件与目录授权 | pending | 0/5 |  |
| N04 | P1 | 本地/远程执行环境 | pending | 0/5 |  |
| N05 | P1 | Git 与本地项目 | pending | 0/5 |  |
| N06 | P1 | 后台任务与恢复 | pending | 0/5 |  |
| N07 | P1 | 本地缓存与离线 | pending | 0/5 |  |
| N08 | P1 | 系统集成 | pending | 0/5 |  |
| N09 | P1 | 客户端发布与更新 | pending | 0/5 |  |
| O11 | P1 | 评测数据集 | pending | 0/5 |  |
| O12 | P1 | 分业务评测 | pending | 0/5 |  |
| O13 | P1 | 可观测性大盘 | pending | 0/5 |  |
| O14 | P1 | 性能与容量验证 | pending | 0/5 |  |
| O15 | P1 | 端到端自动化测试 | pending | 0/5 |  |
| O16 | P1 | 数据保留与生命周期 | pending | 0/5 |  |
| O17 | P1 | 可访问性与发布质量 | pending | 0/5 |  |

## Batch 7

| ID | 优先级 | 任务 | 状态 | 子任务已验收 | 证据 |
| --- | --- | --- | --- | --- | --- |
| A07 | P2 | 模块注册机制 | pending | 0/5 |  |
| C10 | P2 | 业务模板发布 | pending | 0/5 |  |
| D08 | P2 | 主管 Agent 与委派 | pending | 0/5 |  |
| E16 | P2 | 跨部门协作 | pending | 0/5 |  |
| G11 | P2 | ProjectTemplate | pending | 0/5 |  |
| G12 | P2 | 专业面板注册机制 | pending | 0/5 |  |
| G13 | P2 | 多业务项目管理 | pending | 0/5 |  |
| H13 | P2 | 运营自动化 | pending | 0/5 |  |
| H19 | P2 | 定时经营分析 | verified | 5/5 | [项目定时分析订阅](verification.md#项目定时分析订阅) |
| H25 | P2 | 事件驱动故障响应 | verified | 5/5 | [事件驱动故障响应](verification.md#告警合同和内部投递) |
| I16 | P2 | 策略化执行选择 | pending | 0/5 |  |
| J11 | P2 | 独立岗位机器人 | pending | 0/5 |  |
| J18 | P2 | 多渠道扩展 | pending | 0/5 |  |
| L07 | P2 | 跨系统自动化 | pending | 0/5 |  |
| L08 | P2 | 主管跨部门汇总 | pending | 0/5 |  |
| M06 | P2 | 经验转 Skill | pending | 0/5 |  |
| M07 | P2 | 持续优化反馈 | pending | 0/5 |  |
| N10 | P2 | 本地 MCP | pending | 0/5 |  |
| N11 | P2 | 多窗口/多项目 | pending | 0/5 |  |
| N12 | P3 | 浏览器工具与本地模型 | pending | 0/5 |  |
