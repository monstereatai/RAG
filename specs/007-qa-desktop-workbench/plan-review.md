# Plan 独立复审：RAG Admin Web 桌面端 AI 工作台

## P0：阻塞问题

- 无。

## P1：需处理或明确接受的问题

- 无。上一轮提出的两项 P1 已解决：
  - Plan 现明确 T001–T004 没有功能依赖、状态机不登记固定顺序，当前共享工作区只允许一次启动一个任务，建议顺序可调整。Tasks/state.json 保持空依赖与此一致；状态机的单一 `current_task` 限制会阻止并发任务，因此范围快照不会互相污染。
  - T002 将文件选择与拖放统一到 `handleAttachmentFiles(files)`；T005 明确在聊天视图绑定拖放，并在 `qa-ops-view.spec.tsx` 覆盖消息/代码复制与拖放绑定。T005 登记的 `src/pages/qa-ops` 测试命令会运行该视图测试。

## 已接受的工具约束

- T007 的 allow pattern 仍包含 `specs/007-qa-desktop-workbench/**`，而 `scope-internal` 会把整个目录排除在范围快照外。因此范围门禁本身不会发现其中 Spec/Plan/Tasks 的意外改写。
- **判断**：可作为状态机、范围快照和命令证据必须保存在该目录的工具约束接受。Plan 限定业务写入为 `ROADMAP.md` 与 `verify.md`，最终验收计划也要求复核 Diff；复核时应确认 Spec/Plan/Tasks/本审查报告没有非预期修改，状态与证据通过状态机命令写入。

## 一致性与验证核对

- Plan、Tasks、state.json 中 T001–T007 的任务 ID、AC 映射、产品文件白名单和状态机登记命令一致；T001–T004 无依赖、T005/T006/T007 的依赖与计划一致。
- T001 的命令覆盖布局组件渲染、面板约束/折叠和偏好边界；T003 的定向用例覆盖 thread 隔离、工作区选择、空态、下载与预览；T005 的 QA Ops 全目录测试包含视图复制和拖放用例。
- 最终验证包含 1280/1440/1920 浏览器视口检查、登录态核心路径、定向 Vitest、Biome + TypeScript、Ant Design lint、生产构建和 `git diff --check`。真实服务或登录态不可用时如实标记未实测。

## 结论

- **状态**：pass
- **审查范围**：最终修订后的 Plan、Tasks、state.json；可实现性、任务顺序、文件白名单、验证命令和 AC 覆盖。
- **审查人**：独立审查 Agent
