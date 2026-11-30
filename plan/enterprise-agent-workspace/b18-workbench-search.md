# B18 工作台搜索入口

| 子项 | 状态 | 证据 |
| --- | --- | --- |
| B18.01 范围盘点 | verified | Cmd/Ctrl+K 在 `QaOpsView`；非 AdminShell 全局；见下表 |
| B18.02 授权结果 + 范围声明 | verified | 历史消息 API 租户+所有者；文件/任务仅当前会话，空态文案已声明无跨会话索引 |
| B18.03 键盘与取消过期请求 | verified | ↑↓/Enter/Esc + AbortController 防抖；`workbench-shortcuts` |
| B18.04 跳转与 B07 | verified | 会话切换/消息定位；文件/任务走 `WorkspaceSearchSelection`；历史消息按 index+role 解析 DOM id |
| B18.05 测试 | verified | `qa-ops-view.spec.tsx` 搜索；`search-message-focus.spec.ts`；跨模块全局入口属 M09，不在本项伪实现 |

## 数据来源

| 类型 | 来源 | 范围 |
| --- | --- | --- |
| 会话 | 已加载列表客户端过滤 | 侧栏当前页数据 |
| 消息（当前） | 内存 messages | 当前 thread |
| 消息（历史） | `GET .../conversations/messages/search` | 授权会话 |
| 文件/任务 | workspaceFiles / workbenchTasks | **仅当前会话** |
