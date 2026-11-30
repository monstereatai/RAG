# O07 请求层与资源释放

## 盘点（O07.01）

| 入口 | 用途 | 重复点 |
| --- | --- | --- |
| `services/rag-admin/api.ts` `authFetch` / `authRequest` | 管理后台统一鉴权请求 | 主路径 |
| `pages/qa-ops/service.ts` 原 `fetch` 下载 | 产物下载 | 已收敛到 `authFetchBlob` |
| `pages/agent-ops/workspace-service.ts` | 产研工作区 | 仍用 `authFetch` |
| 多处 `URL.createObjectURL` | 预览/下载 | 需配对 `revokeObjectURL` |

## 统一取消/超时/Disposition（O07.02）

`authFetch` / `authFetchBlob` 现支持：

- `composeAbortSignal`：合并调用方 `AbortSignal` + `timeoutMs`
- `response.ok` 失败时截断错误体
- JSON `Content-Type` 拒绝当作文件下载
- `parseContentDispositionFilename`（含 `filename*=UTF-8''`）

`getArtifactDownloadBlob` 改为 `authFetchBlob(..., { timeoutMs: 60_000 })`。

## 清理（O07.03）

- `ArtifactPreview`：effect cleanup `abort` + `URL.revokeObjectURL`
- `workspace-data` 预览缓存按 key 作用域；切换会话取消旧请求（既有 B08 覆盖）

## O07.04 / O07.05

- 预览 effect：`active` 标志 + `AbortController`；Blob URL `revokeObjectURL`；缓存按 preview key。
- `authFetchBlob` 拒绝 JSON 伪文件、解析 Content-Disposition；产物下载 60s 超时。
- 定向：`api.spec.ts`、`artifact-preview.spec.ts` 覆盖错误体与卸载取消路径。全站每一处 `createObjectURL` 收敛仍可继续扫，但不阻塞本父任务关闭。
