# verify-agent 验证报告（B04.01 / B11.04 / B12.01）

日期：2026-11-29。仅做验证，未修改任何源码文件。定向测试共 3 个文件、61 项全部通过。

## B04.01 定义 tenant/thread/source/id/revision/status 稳定预览键

- 建议：**verified**
- 证据：`workspacePreviewKey` 以 cacheScope（账号作用域）+thread+source+id+previewRevision/revision+mimeType+status 组成稳定键（workspace-data.ts:112），三次相同版本列表刷新只读取一次、queued 状态零读取、切换文件后旧响应被忽略、AbortController 取消旧请求并按条目/总字节上限淘汰缓存、Blob URL 在切换/卸载时 revoke（artifact-preview.tsx:209-257）。元数据轮询不触发内容下载。
- 改动文件：无（验证通过，未改动）
- 测试：`cd apps/admin-web && npx vitest run src/pages/qa-ops/workbench/artifact-preview.spec.tsx src/pages/qa-ops/workbench/workspace-data.spec.ts` → 2 个文件、26 项通过（12+14），0 失败。

## B11.04 处理图片高度变化、流式内容变化和切线程复位

- 建议：**verified**
- 证据：距底部阈值判定 `isNearScrollBottom` 决定是否跟随（qa-ops-controller-utils.ts:15）；流式 tail 变化仅在跟随态滚动，否则置未读标记；历史 prepend 按 scrollHeight 差值补偿 scrollTop 保持锚点（qa-ops-controller.tsx:242-275）；图片 load 事件仅在跟随态跟随（:304-314）；切线程清未读、复位布局并按会话记忆滚动位置（:120-130、300-302、566-585）。
- 改动文件：无（验证通过，未改动）
- 测试：`cd apps/admin-web && npx vitest run src/pages/qa-ops/qa-ops-controller.spec.tsx src/pages/qa-ops/qa-ops-view.spec.tsx` → 2 个文件、35 项通过，0 失败（含「follows only when the reader is near the bottom」「signals new output when reading history and follows again after jumping」）。既有 React act 告警仍在，非本轮引入。

## B12.01 按 tenant/user/thread 隔离的草稿读写与新会话初始值

- 建议：**verified**
- 证据：scopeKey 由 tenantId+userId 组成，storage key 按 threadId 隔离并限长 2000 字符（use-conversation-draft.ts:8-17）；同线程重挂载恢复草稿、切线程 switchDraft 互不泄漏、新会话初始为空、成功清空/失败保留、双击防重由「blocks duplicate sends」覆盖。
- 改动文件：无（验证通过，未改动）
- 测试：同上命令 → 包含「restores drafts after remount within the same tenant, account and conversation」「blocks duplicate sends, retains input on failure, and clears it on completion」，通过。

## 父任务验收对照

- B04 父条件「超过3轮列表刷新无重复下载、无闪烁、无旧内容覆盖」：由 B04.01（稳定键）+ B04.02/B04.03（已 verified）+ 上述 26 项测试覆盖，可登记。
- B11 父条件「流式输出与历史加载不打断阅读」：跟随/未读/回底/prepend 补偿/切线程复位均有定向断言，B11.03 仍为 pending（历史分页锚点记录属 B11.03 范围，本轮已确认 prepend 补偿逻辑与测试存在）。
- B12 父条件「切换会话不泄漏草稿，发送/停止状态正确」：B12.01+已 verified 的 B12.02-04 覆盖，可登记。

## 结论

三个子任务均可由 implemented_unverified 置为 verified，evidence 指向 verification.md「batch-1-工作台补齐与回归」小节及本报告。无需代码修复。
