# D01–D05 数字员工注册表（进程内实现）

## 范围

在 **不新增 DB migration** 的前提下落地注册表契约与行为（`enterprise_agent_*` 表仍待主人确认迁移红线）。

| 能力 | 实现 | 证据 |
| --- | --- | --- |
| D01 定义模型 | `enterprise-agent.types.ts` + `EnterpriseAgentRegistry` 种子 agentId/岗位/启停 | `enterprise-agent.registry.spec.ts` |
| D02 岗位版本 | `publishVersion` 冻结 prompt/model/runtime/skills/KB/tools/审批/预算/评测引用 | 同上 |
| D03 通讯录 | `buildCollaborationDirectory` 合并真人+Agent；`listEmployees` 返回混合 `items` | `enterprise-agent-directory.spec.ts` |
| D04 独立角色 | 五类 `roleFamily` 作用域工具不交叉 | registry spec |
| D05 私聊绑定 | `bindOrGetThread` / `getThread`，换 conversation 拒绝 | registry spec |

## 阻塞

持久化三表 migration（`enterprise_agent_definitions/versions/threads`）需主人确认后才能替换内存存储。
