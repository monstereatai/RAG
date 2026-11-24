# RAG Admin Web 桌面端 AI 工作台验收记录

日期：2026-11-24

## 交付结果

- P0：工作台按容器宽度响应布局；布局偏好兼容旧值并在拖拽结束后保存；预览请求可取消、缓存有上限并清理 Blob URL；会话附件明确展示解析文本，TXT/PDF/DOCX/图片结果不伪装成原始文件；删除会话二次确认并检查运行任务；无效导航与重复入口已处理；搜索选择一次消费；任务轮询限并发、终态降频且旧会话响应不会覆盖新状态。
- P1：右侧工作区按真实数据显隐 Tab；任务面板显示后端提供的 Workflow 阶段、修订历史、QA 审核信息和验证结果；文件支持筛选、排序、代码行号/搜索/复制；无真实行级 Diff 时只展示路径和哈希摘要；审批有确认与驳回原因；Artifact 分享列表、撤销、下载已接入；会话可重命名，历史消息搜索可跨 thread 定位并打开会话。
- P2/P3：专注/全屏退出、任务标签状态隔离、搜索和发送快捷键、焦点/ARIA 修复、轮询退避与页面隐藏降频、大文件预览限制和文件名安全处理。
- API：新增会话标题更新与消息搜索 API；附件访问代理传递租户上下文，并由 RAG 校验会话 owner/thread/tenant；纯文本附件解析返回 `text/plain`。无数据库 schema 变更、迁移或新增依赖。

## 自动化验证

- `pnpm --dir apps/admin-web exec vitest run src/pages/qa-ops src/components/AdminShell/index.spec.tsx --reporter=dot`：10 个测试文件、95 项通过。
- `pnpm --dir apps/admin-web run lint`：Biome lint 与 TypeScript 通过。
- `pnpm --dir apps/admin-web exec antd lint ./src`：通过。
- `pnpm --dir apps/admin-web run build`：生产构建通过。
- `pnpm --dir apps/rag-api exec jest --runInBand src/modules/agui/agui.controller.spec.ts src/modules/agui/conversation-attachment.service.spec.ts src/modules/chat/conversation.service.spec.ts`：3 suites、24 项通过。
- `pnpm --dir apps/rag-api run build`：通过。
- `pnpm --dir apps/admin-api exec jest --runInBand src/modules/qa-ops/qa-ops.controller.spec.ts`：1 suite、20 项通过。
- `pnpm --dir apps/admin-api run build`：通过。
- Admin/RAG API 本轮涉及的生产源码 ESLint 与 `git diff --check` 通过。既有 RAG API 测试文件的全文件 ESLint 仍有旧格式/类型告警，本轮不作无关清理。

## 浏览器验收

- 本地 Admin Web `localhost:8000` 与 Admin API `localhost:3001` 正在运行；Admin API `/health` 返回 HTTP 200。
- 使用桌面 Chrome 打开 `http://localhost:8000/qa-ops` 后，页面重定向至 `/user/login?redirect=%2Fqa-ops`。未输入或提交凭证，登录态下的真实会话/任务流程和不同窗口缩放验收未完成。

## 未完成项与后端限制

- 会话附件只保存解析文本，不保存原始 Blob/URL；原文件下载不可用，已在界面明确提示。
- Artifact API 没有版本历史或版本差异接口；CodingTask 只返回路径/哈希时不展示行级 Diff。
- 没有稳定 task-file 关联接口，界面不会推测文件与任务归属。
- 会话置顶/归档没有持久化字段或 API；消息编辑、完成回答重新生成、普通消息反馈没有适用的会话消息接口。
- 搜索可跨 thread 搜索历史消息；文件、Artifact 和任务搜索使用当前已加载工作区数据，尚无全资源搜索接口。
- 删除前的运行任务检查是 UI 侧快照，检查和删除并非同一后端事务；并发启动任务的窗口仍需后端提供原子约束。
- 未接入统一遥测/诊断 ID，也未进行 Network/Performance 面板实测或登录态 E2E。
