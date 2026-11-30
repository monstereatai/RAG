# B15 会话管理盘点

| 能力 | 状态 |
| --- | --- |
| 列表/详情/重命名/删除 | 已有 API + UI |
| 搜索/客户端分页/最近更新排序 | 已有 |
| 置顶/归档 | **已验收**：Redis `ConversationPrefsService` + `PATCH /api/chat/conversations/:threadId/prefs`（无 DB migration） |
| 跨设备布局/草稿偏好 | 置顶/归档已跨设备；布局草稿仍可 localStorage |

删除复用 B06；当前会话滚动位置由 controller 维护。
