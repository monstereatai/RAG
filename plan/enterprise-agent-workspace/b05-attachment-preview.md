# B05 会话附件真实预览

## 服务侧（B05.01）

`ConversationAttachmentService`（`apps/rag-api/src/modules/agui/conversation-attachment.service.ts`）：

- 上传后解析图片/MD/TXT/DOCX/PDF，持久化 **解析文本**，`contentSource: 'parsed-content'`。
- Redis/存储 TTL：`ATTACHMENT_TTL_SECONDS = 30 * 24 * 60 * 60`（30 天）。
- 不向工作台暴露原始二进制下载口；图片可含 `## OCR 文字` / `## 图片内容`，PDF/DOCX 保留页码类 Markdown 标题。

## 资源键与接口（B05.02）

工作区统一 `WorkspaceFile`：

| source | key 前缀 | 预览 | 下载 |
| --- | --- | --- | --- |
| `attachment` | `attachment:` | 内联 `content` | 禁止（`canDownloadWorkspaceFile` = false） |
| `qa-artifact` | `qa-artifact:` | download API → blob/text | 允许 |
| `production-artifact` | `production-artifact:` | 源文件/下载 API | 允许 |

## 前端展示（B05.03–B05.05）

- `ArtifactPreview`：附件一律走解析文本；无 Blob 请求。
- `listParsedAttachmentSections`：提取 `第N页` / `OCR` / `图片描述` 标记并展示。
- `truncated` 提示“附件内容已截断”；未知格式给降级文案；失败态说明无原文件。

定向测试：`artifact-preview.spec.tsx`、`parsed-attachment-sections.spec.ts`。
