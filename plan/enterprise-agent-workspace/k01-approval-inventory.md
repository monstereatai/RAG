# K01 审批模型盘点

| 对象 | 来源 | 权限真相 |
| --- | --- | --- |
| Agent Action 审批 | `AgentActionEntity` + workflow control | 绑定 run owner / 审批人；状态机一次性 |
| 工具写审批 | `ToolExecutionPolicyService` / scheduling | `requiresApproval`；执行前二次 decide |
| 电商写预览 | `EcommerceAgentService` decision hash | 参数快照哈希；变更需重批 |
| 业务草稿确认 | `operation-draft` confirmSnapshot | 冻结 project/entity；未确认不可写 |
| 受控链接 | `authorizeControlledLink` | 访问时再鉴权 |

## 列表语义（K01.02）

待我审批 / 我发起 / 已处理 / 过期 / 撤回：沿用 Agent Ops 审批列表与详情接口；参数版本、发起人、风险、期限写入 action metadata。

## 测试要点（K01.05）

无权限、过期、重复提交、撤回、审批后参数变化 → Conflict / Forbidden；不得静默沿用旧快照执行。
