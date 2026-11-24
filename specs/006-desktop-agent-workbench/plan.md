# WorkBuddy 风格桌面 Agent 工作台实施计划

## 交付范围

- 在 DSH Web App overlay 中新增营销、海外推广、商务合作、行政四个 Desktop-only Agent Preset；Web profile 不注册。
- 专家沿用 DSH `/` Skill 目录与 `tool-skill` 执行协议，不复制 Skill 存储或日志机制。
- 新增 Host MCP connector controller 和 Desktop Plugins 设置页，支持 Streamable HTTP、启用/停用、重连、移除、状态和工具目录查看。
- 专家 preset 加入现有 subagent、fork、workflow 委派工具。单 Agent 仍由用户当前 prompt 决定；不启用实验性 Agent Teams profile，也不新建 roster 或成员看板。

## 主要改动位置

- `deepseek-harness/packages/bundle/web-app/presets/business-experts.patch.yml`、`packages/preset/agent-preset-registry/src/display.ts`、`packages/client/ui-agent-preset/src/client/locales.ts`：专家 preset 注册及本地化。
- `deepseek-harness/packages/api/mcp-connectors-controller/`：MCP Host fiber、volatile profile 配置、凭据引用和脱敏 Remote 投影。
- `deepseek-harness/packages/client/ui-mcp-connectors/`、`packages/api/remotes/`、`packages/bundle/web-app/cordis.patch.yml`：设置 UI、Remote 汇总与 Desktop-only Host/Client 挂载。
- `packages/mcp/mcp-client/`：导出连接状态快照供管理页面展示。
- `RAG/ROADMAP.md` 与本目录：记录状态及尚待目标环境验证的项目。

## 安全与兼容边界

- Bearer token 只经 Host Credentials API 写入和解析；renderer 与 profile 配置不读取或回显 token，Remote 仅提供是否已配置/可写。
- 连接器目前仅支持 Streamable HTTP。远端必须使用 HTTPS；普通 HTTP 仅允许 localhost、127.0.0.1、::1；拒绝 URL userinfo、query 和 fragment。
- 连接器工具继续使用 DSH 的工具注册和现有权限/审批链路；专家 preset 不新增 shell 或 filesystem 工具。
- 不改数据库 schema、`.env`、CI/CD、RAG 工作流角色或实验性 Agent Teams；保留 DSH 工作区原有未提交改动。
- 按后续“继续”指示追加本地 unsigned `--dir` Desktop 构建与 packaged runtime smoke；不安装或替换现有桌面 App，不制作公开分发包、不上传、不部署、不提交。
- DSH packaging 输出为 `.desktop-build/targets/mac-arm64/unsigned-artifacts/mac-arm64/Production Workspace.app`；本轮已确认版本 `0.2.2-alpha.2` 与覆盖该仓库产物，`/Users/monster/Applications/Production Workspace.app` 保持不动。

## 已执行验证

- DSH 全仓 build gate：10/10；MCP connector UI/Agent Preset 定向：9 files / 228 tests；主题 radius/elevation：2 suites / 16 tests；Node 24.21.0 全量 GUI：726 files、12,442 passed、1 skipped、0 failed（`--maxWorkers=4 --testTimeout=10000`）。
- Controller/UI 17 tests、MCP Streamable HTTP client E2E 4 tests通过；本地 loopback fixture 收到 7 次请求，验证连接、Bearer 头、工具发现与 `ping → pong`、reconnect、disable/remove，renderer 投影不含 token。
- Playwright 1.61.1 精确 revision 1228 的 Chrome 149 headless shell 已在 ignored cache 安装并校验；`preview-boot.e2e.ts` 1/1 通过。完整 Web build gate 10/10；Web lane 配置 `fileParallelism: false`，全量 E2E 跑约 32 分钟后中止于 9/232 files（34 passed / 12 failed / 4 skipped），未获得全量汇总；所见失败均在未改 Web 模块。
- 版本 `0.2.2-alpha.2` macOS arm64 unsigned `--dir` 重打包成功：10 gates、runtime preparation、Electron assembly、`smoke-packaged-runtime.ts --unsigned` 均通过。正式的 packaging record 为 `deepseek-harness/apps/desktop/.desktop-build/packaging-runs/2026-11-22T17-39-43.798Z-sGuZHi/result.json`。本地 unsigned app 未安装或公开分发；已安装 app 未触碰。桌面 CUA 连接窗口超时，未完成手动视觉检查；没有真实外部 MCP endpoint 可连接，loopback mock 已验证协议生命周期。

## 交付策略

仅提供本地、可审查代码变更，不提交、不推送。
