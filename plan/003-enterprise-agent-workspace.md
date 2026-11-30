# 企业数字员工协作平台实施方案

状态：进行中

范围为根目录源清单的 203 个父任务、1,015 个子任务及第 6 章发布验收。按原批次依赖实施。Batch 0 开始于源码盘点和定向基线，已有实现经对应验收后可直接登记证据。

| 批次 | 实施顺序 | 验收重点 |
| --- | --- | --- |
| 0 | 补齐 A01、A02、N01 的盘点和执行记录 | 从使用入口追到服务、存储和测试，核实原生端入口及权限边界，确认已有能力与缺口 |
| 1 | 领域 ID、事件契约、资源授权；工作台和后台导航回归 | 普通问答与产研原路由可用，布局、附件、流式和轮询正常，跨租户访问被拒绝 |
| 2 | 岗位、项目、群消息、业务数据、审批和任务 | 总群精确 @ 电商 Agent 补录并确认写入，数据 Agent 查询同一记录；越权与重复投递测试通过 |
| 3 | 四类专业工作区、任务中心、人工接管、产物与交付 | 四类工作区接真实服务，任务失败可追踪、恢复；产研回归、审批与产物交付可验收 |
| 4 | 钉钉、企业微信、通知、回调、重试和诊断 | 本地覆盖签名、重放、绑定、投递及重试；补 Key 与测试群授权后单独验收真实链路 |
| 5 | 定时与事件触发、记忆、Skills、企业搜索 | 验证触发去重、暂停、权限过滤、记忆来源及可追溯性 |
| 6 | 原生桌面与工程质量 | Electron 开发版验证授权目录、IPC、离线、恢复和通知；按可用目标环境验证安装和更新 |
| 7 | 模板、跨部门、多渠道、多 Agent、经验转 Skills 与全量回归 | 对照源清单第 6 章逐项登记测试结果及未通过项 |

RAG 仓库维护共享业务服务、Web 管理端、运行时和桌面客户端。根据已确认的调整，现有 DeepSeek Harness 源码复制到 `desktop/deepseek-harness/`，保留独立 pnpm workspace；后续桌面功能在该目录落地，通过现有 Admin API 接入共享服务。先验证已有的 RAG、AG-UI、Agent Runtime、六岗位产研、CodingTask、Sandbox、BullMQ 和 Checkpoint，增量补齐缺口。

Batch 2 先核现有身份和存储模型，再提交群/成员/消息、项目关系、确认写入和渠道幂等所需的最小 schema 方案。新增 schema 或迁移单独确认，等待期间继续契约、权限、UI、测试和其他独立工作。受控运维通过现有授权、审批及预配置 Runbook 执行，具有真实系统副作用的验收使用已授权测试环境。

实施跟踪见 [父任务进度](enterprise-agent-workspace/implementation-progress.md)、[子任务记录](enterprise-agent-workspace/implementation-subtasks.jsonl)、[技术决策](enterprise-agent-workspace/decisions.md)、[验证记录](enterprise-agent-workspace/verification.md) 和 [阻塞记录](enterprise-agent-workspace/blockers.md)。下一步是完成 A02.02 调用链跟踪，同时补齐 N01 的原生能力与发布环境盘点，为 Batch 1 的权限和契约任务提供证据。
