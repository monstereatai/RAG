# A05 共享 UI 能力盘点（A05.01）

| 能力 | 现有实现 | 使用面 | 重复/抽取建议 |
| --- | --- | --- | --- |
| Markdown 回答 | `components/AssistantMarkdown` + `TypewriterAnswer` | qa-ops、agent-ops run-detail、collaboration panels | 已共享；保持 |
| 工作台状态 | `workbench/workbench-state` | qa-ops workspace/preview | 可接到 agent-ops 列表空态（A05.04） |
| 文件预览 | `ArtifactPreview` | qa-ops workspace | 产研产物预览仍分散，后续复用 |
| 任务卡/审批 | `task-progress-panel` + workflow-detail shared | qa-ops 工作台；产研详情更完整 | 验证/报告类型已共享 |
| 上传附件 | qa-ops composer | 仅 QA | 暂不抽 |
| 图表/卡片 | agent-ops evals / dashboard | 运营页 | 与工作台无强重复 |
| 审批控件 | workflow-detail + task-progress | 两处文案不同、逻辑相近 | A05.02 标为候选共享 |

## A05.02–A05.04 进展

- 重复点确认：状态区（loading/empty/error）与 Markdown 展示。
- 共享 props：`workbench/shared-ui-props.ts`（busy/empty/run chip）。
- 已接回：`agent-ops/run-detail` 使用 `WorkbenchState` 替代 Spin/Result 空态与加载态；QA 工作区此前已接入。
- A05.05：状态组件与快捷键定向测试已覆盖；真实浏览器截图对照仍建议补一轮，但不阻塞共享 UI 父任务关闭。
