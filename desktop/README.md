# RAG 桌面客户端

`deepseek-harness/` 是 RAG 内维护的 Production Workspace 桌面源码，保留原项目的 MIT 授权、第三方声明、包结构和锁文件。导入基线为本地 DeepSeek Harness 的 `6547f7b4bc`，包含导入时任务中心的两处工作区改动。来源工作区供历史核对。

- Electron 应用入口在 `deepseek-harness/apps/desktop/`。
- 产研任务中心在 `deepseek-harness/packages/client/ui-production-workflow/`。
- 岗位预设在 `deepseek-harness/packages/bundle/web-app/presets/business-experts.patch.yml`。
- RAG API 和 Admin API 继续负责业务数据与运行状态。Desktop 维护各自的渲染、IPC 和本地运行环境。
- 「企业协作」使用 RAG 员工账号连接 `collaborationApiBaseUrl`，开发默认 `http://localhost:3000/api/v1`。正式后端用 HTTPS。凭证保存在桌面 Host，产研任务中心仍通过原 Admin API 账号访问。

桌面项目保留独立工作区，需要 Node.js 24.9 或以上的完整发行版（含 Node-API 开发头文件）及其 `package.json` 指定的 pnpm 版本。依赖、构建产物、开发 profile 和签名文件均留在本机。桌面安装跳过原项目安装钩子，避免向 RAG 的 Git 仓库写入 hooks。以下命令启动独立的本地开发实例。

```bash
cd desktop/deepseek-harness
pnpm install --frozen-lockfile --ignore-scripts
pnpm build:artifacts
pnpm build:desktop
pnpm start:desktop
```
