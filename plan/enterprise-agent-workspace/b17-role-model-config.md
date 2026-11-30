# B17 岗位与模型配置收纳

| 子项 | 状态 | 证据 |
| --- | --- | --- |
| B17.01 配置来源盘点 | verified | 模式固定 `auto`；模型/默认启用列表 `qa_ops_model_config`；插件 `/qa-ops/plugins`；岗位 `/qa-ops/role-presets`；无 temperature UI |
| B17.02 常用显式 + 高级收纳 | verified | 岗位选择在输入区；模型/插件在「模型与工具设置」`<details>` |
| B17.03 显式覆盖 + 生效展示 | verified | `rolePresetId` + `model` 下发 AG-UI；模式保持 auto（意图路由）；摘要显示岗位/模型/路由·自动；回答侧 route 标签 |
| B17.04 禁用/失败/切换确认 | verified | 禁用模型不进选项；岗位目录失败回空列表；有消息时切换岗位/模型 Confirm |
| B17.05 测试 | verified | `qa-ops-role-presets.spec.ts`；controller 透传既有 stream 参数 |

权限：目录与 stream 均需 `admin:qa-ops:read`；未知 `rolePresetId` 由后端拒绝。
