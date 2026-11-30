# D06 数字员工状态

| 子项 | 状态 | 证据 |
| --- | --- | --- |
| D06.01 状态来源定义 | verified | `enterprise-agent-status.ts`：enabled / maintenance / activeTaskCount / lastSeenAt |
| D06.02 忙碌计算 | verified | 有任务计数且心跳新鲜 → busy/idle；缺信号 → unknown（不伪造在线） |
| D06.03 展示 | verified | `/agent-ops/digital-employees` 状态列 + summary |
| D06.04 变更后刷新 | verified | 启停后 reload 列表重算 status |
| D06.05 测试 | verified | `enterprise-agent-status.spec.ts` |

心跳/任务计数接入真实调度源后可替换 unknown；当前诚实显示未知。
