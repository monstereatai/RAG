# E14 群消息体验

| 子项 | 状态 | 证据 |
| --- | --- | --- |
| E14.01 引用/未读/置顶/免打扰 | verified | Redis `GroupMessagePrefsService` + `GET/PATCH .../message-prefs` |
| E14.02 长消息折叠 | verified | `shouldCollapseLongMessage` / `previewLongMessage` |
| E14.03 编辑/撤回语义与审计 | verified | `applyMessageEdit` / `applyMessageRecall` |
| E14.04 副作用不随撤回回滚 | verified | `correctionRequired` + 独立纠错入口 |
| E14.05 测试 | verified | `group-message-experience.spec.ts`（置顶/未读同步除外） |
