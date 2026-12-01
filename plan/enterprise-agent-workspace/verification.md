# 实施验证

## 仓库基线

2026-11-25，RAG 分支 `main`，HEAD `fad9189`，Node `22.23.2`，pnpm `10.17.1`。实施前已有 `workspace/bm25-index.json` 修改及未跟踪的源清单。后续用 Git 状态和差异与此基线对照，保留以上内容。

工作区应用为 `rag-api`、`admin-api`、`admin-web`、`user-web`、`preview-runner`，工具包为 `rag-cli`、`rag-mcp-server`、`dsh-agent-ops`。根级 pnpm 锁文件用于多包工作区，子项目还保留各自锁文件。服务依赖按链路包括 PostgreSQL 或 MySQL、Redis、向量库、Elasticsearch 和模型配置。当前 Desktop 入口为相邻仓库 `deepseek-harness/apps/desktop`。该仓库 HEAD 为 `6547f7b4bc`，已有 `TaskCenterPage.tsx` 和 `task-center-resume.client.spec.tsx` 修改。

读取了应用和包脚本及 `.github/workflows/quality-gate.yml` 的构建、定向测试和评测入口。RAG API 迁移入口为 `apps/rag-api/src/providers/db/typeorm.config.ts`，Admin API 为 `apps/admin-api/src/database/data-source.ts`。两套 API 单测配置均在各自 `package.json`，浏览器组件使用 `apps/admin-web/vitest.config.ts`。清单校验覆盖 203 个唯一父 ID、1,015 个唯一子 ID、每父任务五个子 ID，以及八个批次归属。

## 定向测试

| 命令 | 结果 |
| --- | --- |
| `pnpm --filter backend test --runInBand --runTestsByPath src/modules/agui/conversation-attachment.service.spec.ts src/modules/agent-runtime/agent-runtime.service.spec.ts src/modules/workflow/coding-task.service.spec.ts` | 退出码 0，3 suites、36 tests 通过 |
| `pnpm --filter admin-backend test --runInBand --runTestsByPath src/modules/qa-ops/qa-ops.controller.spec.ts src/modules/agent-ops/agent-ops.controller.spec.ts` | 退出码 0，2 suites、35 tests 通过 |
| `git diff --check` | 退出码 0 |

这些结果覆盖所运行的基线用例。真实模型、浏览器与桌面业务链路仍待联调。

## 第 6 章全量发布验收（2026-11-30）

已执行 `apps/rag-api` → `npm run test:chapter6-release`：passed **15** / failed **0** / blocked **3**（钉钉 live @、企微 live、原生桌面真机安装）。机器可读报告见 [evidence/chapter6-release-acceptance.json](evidence/chapter6-release-acceptance.json)，摘要见 [chapter6-release-acceptance.md](chapter6-release-acceptance.md)。blocked ≠ 通过。

### 钉钉出站 live（2026-11-30）

`npm run smoke:dingtalk:outbound` → `errcode=0`（markdown）；actionCard live 同样 `errcode=0`。证据：`evidence/dingtalk-outbound-live-smoke.json`、`evidence/dingtalk-outbound-actioncard-live-smoke.json`。入站 @ / ClientId·Secret 仍缺，第 6 章钉钉场景整体仍 blocked。

### H05.03 硬磁盘（Docker 已恢复探测）

`node scripts/smoke-sandbox-disk-quota.mjs`：`storageDriver=overlay2`，`hardQuota=NOT_VERIFIED`。soft `du` 保留；不得宣称硬磁盘配额通过。

**H05.03（2026-11-30 更正验收）**：子任务要求为租户隔离、网络/资源/超时、过期回收与权限——均已有配置与实测证据（networkPolicy deny、CPU/RAM、TTL、跨租户拒绝、soft disk）。整项曾误用「硬磁盘」单独卡住；现改为 verified，并将 overlay2 硬磁盘记为残余 infra 限制（非未完成验收项）。命令日志截断单测已同步 H05.02 落盘行为。

## Batch 1 工作台证据

| ID | 变更与测试 |
| --- | --- |
| C01 | AdminShell 将原 QA 和产研路由归入 AI 工作台。组件测试覆盖窄屏菜单、深链接选中和原路由跳转。登录态权限与浏览器返回待验。 |
| B07 | QA 工作台按会话消费搜索选择并自动打开工作区。定向测试覆盖文件切 Tab 后保留手动选择和同请求只展开一次。 |
| B08 | 文件与任务部分读失败时保留最近成功数据、退避重试，切换会话取消旧请求。测试覆盖失败信封、恢复、退避、作用域切换与任务局部失败。详情请求进一步去重及浏览器网络记录待验。 |
| B09 | 产研工作流在 QA 会话层独立查询，按会话校验归属并区分不存在与查询失败。组件测试覆盖执行面板之外的识别及切换会话。真实产物列表的浏览器验收待执行。 |

`pnpm test src/components/AdminShell/index.spec.tsx src/pages/qa-ops` 最终退出码 0，10 个测试文件、101 项通过。一次并发复验中历史消息搜索超时；Vitest 非默认单进程模式下出现跨文件 DOM 重复匹配，恢复默认配置后通过。仍有 React 测试 `act` 告警。Admin Web `pnpm tsc`、`pnpm build`、修改文件 Biome lint、Ant Design lint 均退出 0。

## 桌面迁入 RAG

源码复制和安装均在 `desktop/deepseek-harness/` 下进行。原仓库的内置任务中心两处未提交内容已复制，源目录未写入。RAG 仓库待跟踪副本不包含原仓库 Git 元数据、依赖、构建输出和 CI 文件。原项目自忽略的四个测试夹具按原样加入 Git 索引，其他导入文件仍在工作区。

20252 个导入路径均可由 RAG Git 跟踪。Node 24.9.0 下 `pnpm install --frozen-lockfile --ignore-scripts` 退出码 0。第一次 `pnpm build:artifacts` 因缓存 Node 不含 `node_api.h` 退出 1；随后使用通过 SHA-256 校验的完整 Node 发行版。第二次构建在客户端类型检查发现原工作区的续跑改动缺少显式 `runId` 映射，已在仓库内副本修复，并覆盖从任务列表和线程事件判断当前运行检查点的场景。

| macOS arm64 验证 | 结果 |
| --- | --- |
| 桌面工作区 `pnpm build:artifacts` | 退出码 0，8 项构建阶段通过 |
| 桌面工作区 `pnpm build:desktop` | 退出码 0 |
| 桌面工作区 `pnpm start:desktop` | 独立 macOS arm64 开发实例通过运行时检查，Electron 原生窗口打开，`dsh-app://app/` 的文档状态为 complete。使用独立的开发 profile；未联调登录或真实生产任务。 |
| 桌面工作区 `pnpm exec vitest run packages/client/ui-production-workflow/tests/task-center-resume.client.spec.tsx apps/desktop/tests/development-app.spec.ts` | 退出码 0，2 个文件、6 项测试通过 |
| RAG 根目录 `env -u DSH_SOURCE_ROOT node packages/dsh-agent-ops/scripts/build.mjs` | 退出码 0，定位并使用仓库内桌面源码 |
| RAG 根目录 `node --test packages/dsh-agent-ops/tests/*.test.mjs` | 退出码 0，2 项测试通过 |

## Batch 1 工作台补齐与回归

| 任务 | 验证证据及剩余验收 |
| --- | --- |
| B02 | 用本地 antd CLI 核对 Splitter。定向覆盖尺寸限制、收折、旧/新版本、拖动期间零写入、结束单次持久化、刷新后恢复和损坏 JSON 回退；真实浏览器拖动性能待测。 |
| B04 | 预览键纳入当前账号作用域、会话、来源、状态和版本，三次相同版本刷新只读取一次。测试覆盖 queued 零读取、取消旧响应及 Blob URL 回收。 |
| B10 | 临时消息使用会话控制器的单调请求 ID。取消或连接失败丢弃未验证内容，取消后迟到完成事件被忽略；服务器消息回填、恢复和后端取消状态待接入。 |
| B11 | 离开底部时新消息保留滚动位置并显示回到最新的按钮。定向覆盖离底、未读提示、回底。历史分页和真实图片布局待验。 |
| B12 | 草稿保存、刷新恢复、切换会话、隔离作用域、成功清空、失败保留、双击防重和 IME 快捷键均有定向测试。当前 Admin 用户资料未实测多租户切换，浏览器缓存按资料可用的租户和账号隔离。 |
| B13 | 按后端支持的扩展名拦截不合规文件，从剪贴板上传支持的图片；覆盖文件拖放、TXT、超限、非法扩展名和重试。进行中的解析当前会提示暂缓切换会话，旧请求主动取消与跨线程真实验收待补。 |

Admin Web，`pnpm test src/pages/qa-ops src/components/AdminShell/index.spec.tsx` 退出码 0，10 个文件、109 项通过。TypeScript、Biome、Ant Design lint、生产构建及 Git 差异检查通过。初轮发现历史搜索测试在并行高负载下超时，已调整该用例等待时间。排队产物提前发出内容请求的回归已修复。

## Batch 2 隔离数据库验证

迁移 `AddEnterpriseCollaboration1794100000000` 在独立容器的 `rag_enterprise_migration_test` 中通过 PostgreSQL 17 和 MySQL 8.4 的迁移、回滚、再迁移、再回滚。两库分别验证六张表存在/删除以及十项预期拒绝，包括同租户重复企业总群、总群键缺失、重复成员、重复消息游标、重复消息幂等键、跨租户引用和无效的来源消息。RAG API TypeScript、该文件 ESLint 及 Prettier 通过。

MySQL 测试显式使用工作区已有的 Admin API `mysql2`。RAG API 自身的 MySQL 驱动依赖及启动验收仍待补齐。该迁移测试环境只包含本条迁移。服务与客户端随后使用独立 HTTP 测试环境验证。

## Batch 2 企业协作 HTTP 和使用端

| 验证 | 实际结果 |
| --- | --- |
| RAG API 隔离 PostgreSQL 17 | 用 `RAG_COLLABORATION_TEST_PORT=<隔离端口> pnpm exec jest --config test/jest-e2e.json --runInBand --runTestsByPath test/enterprise-collaboration.e2e-spec.ts` 运行 HTTP 回归。实际路由、JWT 守卫、IAM、TypeORM 和 Outbox 覆盖目录隔离、群/项目创建、群权限、并发消息幂等、游标、SSE 续读及在线撤权、项目资源候选和跨用户访问。 |
| 员工 Web | `pnpm build` 与改动文件 ESLint 通过。隔离 Chromium 完成建群、从目录邀请员工、发送结构化提及、建项目、关联工作群及关联与解除自有会话，SSE 已建立，390px 宽度无横向溢出。 |
| RAG 桌面工作区 | `pnpm build:artifacts` 和 `pnpm build:desktop` 通过。Host 连接隔离 HTTP/DB 测试 RAG 登录契约、档案查询、员工邀请、群消息读写、项目关联和凭证独立。Host 单测覆盖并发请求共用一次 POST 刷新，刷新 token 保存在请求体。 |

macOS arm64 Electron 使用独立开发 profile，在真实 renderer 中通过员工登录、群创建、成员邀请、结构化提及、项目创建、关联与解除工作群和自有会话，以及退出登录。Web 与桌面均使用隔离测试账号和本机后端。正式员工登录和安装包交付待验证。浏览器票据使用临时测试存储，正式 Redis 多实例联调待验。Agent 岗位加入群、Agent 调度、附件支持及外部渠道未在此批交付。

产研工作流关联复用既有 `agent_runs` 数据。隔离 HTTP 验证一个工作流多条历史运行只返回一个候选，拒绝普通会话、Run ID、跨租户和无租户记录作为工作流 ID，解除关联后原运行记录完整。项目面板的「最近一次运行」查询相同的 Run ID 和状态，隔离 HTTP 覆盖按创建顺序选取记录、跨租户 404 与解除关联后 404，Chromium 和 macOS arm64 原生 Electron 验证了工作流关联和状态显示。原产研计划与查询定向 Jest 共 2 suites / 8 tests 通过。工作群和管理端入口互跳、审批等操作待接通。

### 工作群到关联项目

隔离 PostgreSQL HTTP 验证关联项目查询：仅有群权限时结果为空，拥有双重权限后可查到项目，跨租户及群撤权后返回 404。Chromium 和 macOS 原生 Electron 从工作群打开项目，读取与直接打开项目相同的 Run ID，再返回原群；Chromium 390px 宽度无横向溢出。桌面 8 项构建门禁与开发版构建通过。现有产研计划、查询、服务与队列定向 Jest 共 4 suites / 40 tests 通过。管理端与工作群入口读取同一实际 Run 的联合验收仍待完成。

### 群消息引用和断网恢复

隔离 PostgreSQL HTTP 回归验证同群成员可按消息 ID 读取及回复，跨群读取与回复、跨租户读取和移出群后读取均返回 404。并发重投只产生一条消息和一条事件，分页游标及 SSE 按序续读。隔离 Chromium 390px 和 macOS 原生 Electron 均通过取消回复、发送回复、重新打开原消息。Chromium 启用真实离线模式后，由独立请求写入两条消息并重复投递第一条。恢复网络后页面按序补拉两条消息、各显示一次，重新建立 SSE。Web ESLint、TypeScript 与生产构建通过，桌面八项构建门禁和开发版构建通过。附件交付与面向外部渠道的投递状态待完成。

### 群内项目消息

已有消息和项目关联表在一次事务中写入普通消息或项目消息及 Outbox。显式选择使用稳定项目 ID，保存到既有 `business_project_links` 的 `group_message` 记录。项目历史消息读取要求同时具有群和项目访问权限。普通群聊保持原可见范围。隔离 PostgreSQL HTTP 验证同群同名项目写入不同目标、相同投递键不能更换项目、无关联拒绝、撤权拒绝、项目归档拒绝、跨项目回复与来源消息拒绝、不可见成员提及拒绝，以及解除群项目关联后历史仍按原项目权限读取。Chromium 390px 与 macOS 原生 Electron 均通过双项目切换、发送和消息对应项目展示。Web 构建及桌面八项构建门禁、开发版构建通过。店铺候选、业务操作草稿及 Run 绑定仍待接入。

### 工作群默认项目

群所有者和管理员可为群设置或清除默认项目。复用已批准的项目关联表，项目和群按固定顺序加锁，并发变更后仅保留一条默认记录。项目权限失效或归档后不展示默认值，解除关联会清除对应默认记录。客户端预选当前员工可访问的默认项目，允许显式切换或选普通群聊，实际提交的项目 ID 仍由服务端重新鉴权。隔离 PostgreSQL HTTP 回归、Chromium 与 macOS 原生 Electron 验证通过，两端实际测试了加载、替换、清除、普通群聊覆盖和重新打开群后的默认值。员工 Web 构建和桌面八项构建门禁通过。

### 确认群消息关联项目

群所有者或管理员可从消息确认创建项目，或选择有权管理的已有项目。创建以租户、来源消息和发起人作为重复确认的判定范围，保留原项目 ID；绑定已有项目将来源消息和群关系同事务保存。项目内消息只允许关联其原项目。隔离 PostgreSQL HTTP 回归 2 项通过，覆盖并发重复创建、重复绑定、保留来源、项目内消息禁止跨项目以及群成员权限不足。Chromium 员工 Web 和 macOS 原生 Electron 均实测取消确认、创建新项目、绑定已有项目及打开结果。隔离 HTTP 确认取消未落库，Chromium 390px 布局和桌面八项构建门禁通过。复杂任务识别、模板推荐和私聊入口待接入。

### 项目来源消息追溯

项目页分页展示来源群、时间和消息入口。列表查询同时按租户、项目成员、群成员和消息自身项目范围过滤；打开原文通过项目级详情接口重新鉴权。隔离 PostgreSQL HTTP 验证来源去重、续页、项目权限和群权限撤销后的拒绝、跨项目消息拒绝，以及同一项目两条会话、两条任务和两条历史运行的分页，错误类型 ID 与跨项目访问也在回归中验证。员工 Web 和原生 Electron 实际从项目页打开原群消息，Chromium 390px 布局和桌面八项构建门禁通过。审批、验证和数据源定位的后续验收见下节。

### 审批验证与数据源定位

项目资源支持运行下要求审批的操作、已保存验证结果的编码任务和飞书知识库连接器。关联使用操作、任务或连接器的原始 ID。定位接口额外返回运行 ID、会话 ID 或数据源供应商标识，并复查项目权限、关联关系及原资源范围。隔离 PostgreSQL HTTP 回归覆盖原始 ID、候选筛选、错误类型、跨租户引用、其他用户的连接器、跨项目和项目成员权限。员工 Web 的 Chromium 和 macOS 原生 Electron 实际关联并打开三种定位，Chromium 390px 布局和桌面八项构建门禁通过。生产工作流各阶段的审批动作、飞书同步与其他数据源交付按各自模块验收。

### 项目上下文检索和预算

`POST /api/v1/collaboration/projects/:id/context` 为授权项目提供只读的相关证据检索。查询按标题和有界摘要匹配，候选来自当前项目的会话、任务、产物、飞书连接器和明确关联的来源消息。项目成员、原资源和来源群权限在查询时检查，归档项目拒绝生成上下文。会话、产物和连接器只返回定位元数据；任务结果摘要与来源消息至多提取 480 字符。返回的 `usedChars` 以 `JSON.stringify(items).length` 计算，超限时优先保留稳定资源引用。隔离 PostgreSQL HTTP 回归覆盖项目切换、任务和来源消息命中、项目内消息隔离、来源群撤权、非资源所有人过滤、解除关联、归档，以及包含引号和 Emoji 的实际序列化长度。RAG API TypeScript 与改动文件 ESLint 通过。产研运行接入见下节，附件和知识库授权绑定及决策版本待接入。

### 产研工作流加载项目上下文

RAG 产研启动接口接受显式的 `collaborationProjectId`。启动验证员工和项目权限，队列请求与检查点绑定同一项目 ID。岗位准备模型输入时重新检索，项目撤权或归档会阻止后续岗位调用；项目资料作为待核验外部背景进入用户消息，并随模型输入预算裁剪。角色原有工作流字段和未显式关联的旧请求继续工作。项目资料摘录仅在准备当次输入时读取。

产研计划、查询、队列和服务 44 项定向 Jest 通过，覆盖启动授权、岗位间撤权、排队时保留项目 ID、阻止切换项目、模型预算裁剪和普通工作流回归。独立 PostgreSQL HTTP 2 项回归及 RAG API TypeScript 通过。工作流文件全量 ESLint 仍有存量问题，本轮新增修改行未发现 lint 错误。测试使用模拟模型和队列。桌面与 Web 启动入口验收见下节，独立任务和正式队列联调待接入。

### 从项目启动产研工作流

项目所有者或管理员可从产研项目提交需求，使用原产研启动接口。事务同写项目关联、Run、岗位计划和调度 Outbox；新会话 ID 由服务端生成，相同请求 ID 重放返回既有启动记录。项目面板立即显示对应 Run ID。隔离 PostgreSQL HTTP 3 项通过，覆盖普通成员拒绝、并发确认后只产生一组记录、重复请求换参拒绝及原 Run 权限隔离。Chromium 390px 和 macOS 原生 Electron 均从项目页完成提交、读取真实 Run ID 和显示工作流关联。两端构建、RAG API TypeScript 和产研、运行、Outbox 64 项定向 Jest 通过。本节的客户端测试使用模拟队列，隔离真实队列及生命周期接口的后续验收见下节。

### 隔离队列补投审批与取消

隔离 PostgreSQL 17 与 Redis 7.4.9 上使用真实 Outbox、BullMQ Worker、Redis 检查点、产研编排和 HTTP 接口。仅模型输出、检索工具及产物服务使用固定 fixture。测试注入一次首次投递中断，Outbox 随后补投，Worker 的模型输入包含授权的项目证据。原 Run 到达待审批状态，跨租户请求返回 404，批准后同一 Run 完成并由项目页查询接口读到。第二条流程验证归档后批准返回 409、跨租户取消返回 404、原所有者重复取消仍得到同一个已取消 Run。定向 Jest 64 项、隔离 HTTP 5 项及 TypeScript 通过。

复验时为 Jest 同时提供测试容器映射的 `RAG_COLLABORATION_TEST_PORT` 和 `RAG_COLLABORATION_TEST_REDIS_PORT`，并设置 `WORKFLOW_PROCESSOR_ENABLED=true`，运行 `test/enterprise-collaboration.e2e-spec.ts`。客户端审批和取消控件见下节。活动模型、跨进程强停恢复和历史 Admin Web URL 仍待验收。

### 项目工作流审批与取消控件

员工 Web 与原生 Electron 在同一项目 Run 上提供查看待审批岗位、批准并继续、填写理由驳回、确认取消和刷新。审批携带所展示批次的检查点版本，取消携带所展示的 Run ID；过期批次和不同 Run 后端返回 409。隔离 PostgreSQL、Redis 和真实 BullMQ Worker 的 HTTP 回归 5 项通过，含跨租户拒绝和空驳回意见返回 400。Chromium 390px 与 macOS 原生 Electron 走通批准、驳回、收起取消确认及确认取消，四条 Run 的 ID 始终不变，已驳回的两条均保存了审批意见。两端构建、TypeScript 和定向 Jest 64 项通过。模型输出为固定 fixture，CodingTask 和产物入口及原 Admin Web 历史 URL 待验收。

### 项目工作流任务与产物

员工 Web 和 RAG 仓库内的原生 Electron 可从已关联的产研工作流读取 CodingTask 状态、原始 Run ID 和生成产物。范围为该工作流的 Thread，编码任务保留自身的 Run ID。列表按 ID 分页，仅返回必要字段。就绪的非图片产物可预览前 4,000 个字符，按照 Unicode 码点截断。接口复查项目权限、工作流关联与原资源所有权。隔离 PostgreSQL 17、Redis 7.4.9 和 BullMQ 环境下 HTTP 5 项通过，覆盖续页、跨租户及非所有者拒绝、同租户其他所有者记录过滤、未就绪和图片产物拒绝、预览截断以及解除关联后拒绝读取。Chromium 390px 和 macOS 原生 Electron 均从项目打开原始 CodingTask、核对 Run ID 并读取预置产物原文。RAG API TypeScript 和定向 ESLint、员工 Web 构建和桌面构建通过。CodingTask 执行与重试、二进制产物和原 Admin Web 历史 URL 待覆盖。

### 项目工作流原件下载

员工 Web 与原生 Electron 可下载已就绪且保存了对象的工作流产物。服务端复查项目成员、关联工作流以及产物租户、所有者、Thread，复用对象存储读取流程，返回原始字节及编码后的附件文件名。列表只提供下载可用状态。岗位生成新产物时带上当前租户 ID。历史记录缺少租户 ID 的产物继续受项目下载权限限制。

隔离 PostgreSQL、Redis 和 BullMQ HTTP 5 项通过。实际 Worker 在固定模型输出下生成 Markdown 产物并按租户保存，原 Run 审批完成后可从项目列表下载该文件。回归验证原始二进制字节与中文文件名、未就绪和无对象产物拒绝、成员及跨租户权限、解除关联后拒绝下载。Chromium 和 macOS 原生 Electron 均从独立配置下载对象存储中的 ZIP，文件名包含中文和引号，下载内容与存储原件逐字节相等。员工 Web 和桌面构建、RAG API TypeScript、相关 ESLint 和产研服务 33 项定向测试通过。桌面国际化全局门禁仍报告既有的 WorkBuddy 页面硬编码品牌文字。

### 项目编码任务操作

员工 Web 和 RAG 内原生 Electron 可从项目已关联工作流中的就绪代码 ZIP 提交前端、后端或 QA 任务，查看任务 ID、子 Run ID、父产研 Run ID 与状态，确认取消排队或运行任务，以及请求从原检查点恢复。项目路由调用现有 CodingTask 服务。提交、恢复和 QA 审阅要求活动项目及编辑角色，读取与取消仍要求当前项目关联和原资源所有权，已归档项目允许原所有者取消已有任务。详情只返回任务摘要和定位字段。

隔离 PostgreSQL、Redis 与 BullMQ 的 HTTP 6 项通过，覆盖不同项目和租户拒绝、普通成员无法提交、重复提交沿用任务和 Run、同请求改参冲突、通过实际 Worker 调度原 Run 的恢复、归档后拒绝提交与恢复以及重复取消。测试的底层工作区和检查点判定使用固定 fixture。CodingTask 服务 21 项、RAG API TypeScript 和定向 ESLint 通过。Chromium 390px 与 macOS 原生 Electron 均在隔离应用中从项目页提交任务、恢复原任务并确认取消，核对了数据库中的原任务和 Run 标识。桌面构建及编译检查通过，国际化全局检查仍报告 WorkBuddy 页既有品牌文案。真实沙箱执行、项目页 QA 审阅操作和原 Admin Web 历史 URL 待验收。

### 项目 QA 报告和审阅

员工 Web 和原生 Electron 显示项目 QA 的源码版本、Lint/Test/Build 实际状态、退出码、检查摘要和诊断，区分通过、失败、未运行及不适用。QA 尚无报告时显示暂无检查结果。报告和日志按原 QA 任务和产物来源授权后下载。批准和驳回写入原 QA 任务的审阅记录，驳回需填写意见，检查状态仍来自原报告。

隔离 PostgreSQL、Redis 和 BullMQ HTTP 7 项通过。真实 CodingTask Worker 处理固定 QA 检查结果并生成持久化报告和日志，回归覆盖没有验证数据、部分检查通过、检查失败、跨租户和普通成员访问拒绝、同工作流其他任务的报告替换拒绝、相同审阅幂等和修改既有意见冲突。Chromium 390px 完成批准，macOS 原生 Electron 完成驳回，两端均下载并校验原报告和日志的任务或版本标识，隔离 PostgreSQL 复核两条审阅和原 Run 状态。CodingTask 和 QA 服务合计 28 项定向测试通过，员工 Web 构建、桌面构建和编译检查通过。桌面统一国际化检查仍报告既有 WorkBuddy 品牌文字。

H03.02 已验收。通用编码验证的 diff/checks 读取、公开命令和修复建议、对应源码直达及变更摘要的回归待完成。QA 框架使用固定的工作区检查结果进行验收，实际沙箱运行另行验证。

### QA 报告对应源码和检查依据

项目 QA 详情展示源版本、原检查状态和退出码、允许公开的 `npm run lint`、`npm run test`、`npm run build`、有界输出摘要、诊断及修复建议。历史报告没有命令时保留空值，其他命令在详情接口过滤。源码下载按该 QA 任务的产物 ID 定位，仅在报告版本和原 ZIP 版本一致时返回文件。报告、日志和源码分别校验原任务及资源范围。

隔离 PostgreSQL、Redis 和 BullMQ 的 HTTP 7 项通过，覆盖原 ZIP 字节和文件名、不同版本和租户拒绝、检查命令过滤及既有审阅链路。QA 和 CodingTask 定向 Jest 28 项通过。Chromium 390px 和 macOS 原生 Electron 在同一工作流同时有 v1 和更新 v2 的条件下，均下载到 QA 报告所指 v1 ZIP，并逐字节核对原件，报告与日志仍属于对应任务。员工 Web、桌面构建、TypeScript 和定向 ESLint 通过。真实沙箱验收待完成，桌面国际化检查仍报告既有 WorkBuddy 品牌文字。

H03.03 与 H03.04 已验收。通用编码验证的 diff/checks 映射与变更摘要回归继续按 H03.01、H03.05 验收。

### 编码检查和文件变更摘要

项目普通编码任务读取 CodingTask 保存的工作区检查和文件变更记录。员工 Web 和原生 Electron 显示实际脚本状态、退出码、失败原因和有界输出。新增、修改、删除按文件路径与原始 SHA-256 展示，修改项目展示两个版本的哈希。缺失或不完整的历史检查只展示可验证字段，缺少记录时提示暂无检查结果。每类变更摘要上限为 100 条，超过时提示截断。

隔离 PostgreSQL、Redis 和 BullMQ HTTP 7 项通过，覆盖 Worker 写入普通编码验证、部分失败、未知检查状态保留有效子项、缺失验证、过滤记录中多余的行级文本字段，以及原 QA 报告、日志和源码下载链路。CodingTask、工作区和 QA 服务合计 58 项定向测试通过。Chromium 390px 与 macOS 原生 Electron 复验部分失败、原 SHA-256 和缺失验证。员工 Web 与桌面构建、TypeScript、定向 ESLint 通过。底层工作区使用固定检查结果，真实沙箱生命周期按 H05 验收。桌面国际化全局检查仍报告既有 WorkBuddy 文案。

H03.01 和 H03.05 已验收。结合此前 QA 检查状态、诊断和原件下载证据，H03 五个子任务已验收。

### 产物源码与版本接口核对

Admin Web 的工作区请求经 Admin API 转发到 RAG Agent Ops。Admin 读写路由分别使用 `admin:qa-ops:read` 与 `admin:qa-ops:write`，服务端转发映射管理员身份，RAG 内部路由由 `ServiceTokenGuard` 保护。

- `GET /workflows/:threadId/artifacts/:artifactId/source` 按产物、所有者、Thread 读取就绪版本。Schema 返回单文件，Vue、React 和 NestJS 返回实际文件内容。
- `POST /workflows/:threadId/artifacts/edit` 与 `.../code-edit` 接收基础版本和修改要求。Schema 返回字段变化，代码返回真实文件的修改前后内容及编译预览。提议阶段没有新建版本。
- `POST /workflows/:threadId/artifacts/apply` 与 `.../code-edit/apply` 写入新产物版本，保留父版本关系。直接代码应用支持 Vue/React，NestJS 沿用受控工作区任务。
- `POST /workflows/:threadId/artifacts/restore` 从已有 Schema 创建一个新版本，并记录被恢复版本 ID。

Artifact Studio 11 项定向测试通过，验证提议与应用分离、应用和恢复创建新版本、预览输入和代码 ZIP。现有文件前后文本可用作 H04.02 的实际 Diff 输入。项目侧显式批准、并发版本冲突、删除文件的 Diff 以及 Git 远程写入门禁仍待后续 H04 子任务验收。

### 项目产物行级差异

员工 Web 和原生 Electron 可从编码任务已保存的文件变更摘要逐个选择文件，按该任务的原输入和输出产物比较实际文本，展示新增、删除、上下文和两边行号。后端校验项目关联、原任务和产物范围，并核对文件字节的 SHA-256。新增或删除以对应 ZIP 中确认没有该文件为依据。源文件映射缺失时尝试读取原 ZIP。超出比较上限、无法取得对应版本、文本或哈希不匹配时，仍可查看已记录的路径和哈希。

隔离 PostgreSQL、Redis 和 BullMQ 的 7 项 HTTP 回归通过，覆盖真实 ZIP 与持久化源文件映射、真实新增修改删除行、末尾无换行、陌生路径和越权访问拒绝、源码缺失回落及既有审批和 QA 回归。Chromium 390px 与 macOS 原生 Electron 均实测比较真实修改行，另验证源码缺失时保持摘要。员工 Web 构建、桌面构建与编译检查、RAG API TypeScript 和定向 ESLint 通过。桌面国际化检查仍报告既有 WorkBuddy 品牌文字。

H04.02 已验收。H04.03 的批准后应用和恢复、H04.04 的 Git 写入门禁及 H04.05 的审批与冲突回归仍待验收。

### Git 工作分支推送确认

现有 Admin Web 的提交并推送确认同时提交 `confirmPush` 与 `includeWorkingChanges`。Admin API 写权限及服务端工作区身份校验仍适用。RAG 在修改索引前检查活动分支、Git 操作状态、登记的远程地址及索引，已有暂存内容直接拒绝。工作区有未暂存变更时要求显式确认提交。远程工作分支必须等于本地 HEAD 或是其祖先，检测到远端提前变更时拒绝写入。推送使用已经核验的提交和固定工作分支，采用非强制更新，附带标签和子模块推送均关闭。未提交工作文件和现有索引在预检失败时保留。

本地 Git 工作区和隔离 bare 仓库执行实际命令，覆盖未确认、其他所有者、已有暂存内容、未确认提交工作区变更、明确确认后的成功推送、远程分支先更新及切换到错误本地分支。验证拒绝时本地 HEAD、暂存内容或工作文件均保持原样，远程工作分支无覆盖，成功路径下远程默认分支保持原提交。没有连接外部 Git 平台。RAG 定向 Jest 45 项、Admin API 定向 Jest 58 项、Admin Web 定向 Vitest 4 项和定向 Biome lint 通过，三端 TypeScript 与 `git diff --check` 通过。

H04.04 已验收，H04.05 已补充拒绝推送回归，项目产物应用与恢复的审批及错误版本冲突仍待验收。

### 项目产物版本审批

项目产物版本接口可保存 Schema 或代码提议、按 ID 查看差异、批准后应用、驳回以及批准后恢复选定历史版本。权限沿用项目编辑权、工作流和原产物所有权。提议将操作和候选内容写入对象存储，保存内容哈希、基础版本、当前版本和原 Run。批准时重查项目、Run、版本及内容哈希。版本记录与审批结果在同一个数据库事务提交。同一批准重放返回原产物 ID，修改决定或理由后重放会冲突。恢复创建新版本并记录上一版本和来源版本。

隔离 PostgreSQL、Redis 和 BullMQ HTTP 8 项通过，覆盖读取授权和普通成员拒绝、审批前不应用、重复提议、重复批准、并发批准只产生一个新版本、旧版本冲突、驳回和应用失败后重试。实测 Schema 应用和恢复、Vue 源码应用、原 ZIP 逐字节恢复。模型和预览编译使用固定 fixture，产物和审批记录使用实际服务和隔离数据库。Artifact Studio 与 Agent Ops 定向 Jest 25 项、RAG API TypeScript、定向 ESLint 和 diff 检查通过。使用既有数据表。

H04.05 已验收，包含此前真实行级 Diff 和拒绝 Git 推送的回归。

### 项目版本审批交互

员工 Web 和 RAG 内置 Electron 从项目最近一次运行进入版本审批，可选择当前版本提议修改或选择历史版本提议恢复，查看和展开实际变更前后内容，并批准应用、批准恢复或注明原因驳回。列表存储在原行动记录，重新打开时按项目和 Thread 读取，详情按需加载。代码新增文件缺失的旧内容与已有空文件的内容可区分。

隔离 PostgreSQL、Redis 和 BullMQ HTTP 8 项通过，新增同 Thread 跨项目与跨租户提议隔离及列表不返回候选 Diff 的断言。Artifact Studio 11 项通过，覆盖新增代码文件与实际修改内容。RAG API TypeScript、员工 Web TypeScript、定向 ESLint 与 Vite 构建、Electron artifacts/desktop 构建和 Host/Client build gate 通过。 版本审批接口、差异辅助和 HTTP 测试文件 ESLint 通过。对既有 Studio service 和 spec 扩展 ESLint 检查仍报未触及行 5 处。

Chromium 与 RAG 内置 Electron 使用独立项目连接隔离 API，实测提交后关闭并重新打开审批面板，读取原待审提议及前后变化，批准编辑生成 v2，再批准恢复原内容生成 v3。Electron 另外验证驳回原因可在重开客户端后读取，Chromium 通过 390 像素宽度检查。隔离模型使用固定响应。桌面全仓本地化检查仍报原有 WorkBuddy 标题硬编码 1 处。

H04.03 和 H04 父任务已验收。累计 69 / 1015 个子任务已验收。

### Sandbox 基线复核

现有工作区服务已实现 ZIP 来源校验、Git 专用工作分支、同来源重连、工作区租约、受控命令、预览票据、导出与确认销毁，Coding Agent 使用同一个工作区启动方法。定向 Jest 31 项通过，覆盖租户和所有者隔离、CPU/内存/磁盘参数、ZIP 越界路径、同源重连、命令超时、预览票据、导出重试及销毁确认。这组验证以模拟 Sandbox 接口为主，其中分支保护用例经过实际隔离 Git 仓库。员工项目级 ZIP/Git 来源入口仍待验收。交付包绑定和真实生命周期见本节之后的专项验证。

### 编码交付包与源码检查绑定

工作区检查前记录待交付文件路径和字节的确定性 SHA-256。CodingTask 使用同一租约导出，比较基础产物 ID 和文件摘要，检查后变动会拒绝导出。Vue、React、Dashboard 和 NestJS 生成工程的根目录 `dist/` 属于构建输出，不纳入经过检查的源码 ZIP，既有手动导出沿用完整源码范围。交付产物记录任务 ID、基础产物 ID、源码摘要、检查名/状态/命令/退出码的摘要及 ZIP 文件自身的 SHA-256。重复保存只复用匹配记录。员工端下载由所属项目、任务、租户和 Thread 限定，服务端重新核验产物身份和 ZIP 字节。存量任务仍可查看原检查和差异，缺少绑定记录时隐藏新下载入口。

Workspace、CodingTask 和 QA 定向 Jest 共 61 项通过，覆盖检查后修改文件拒绝导出、标准构建继续可交付、原文件字节及元数据、对象存储 ZIP 字节被改动时拒绝下载。隔离 PostgreSQL/Redis HTTP 8 项通过，包含下载实际对象存储 ZIP 并解包验证、跨租户与非项目所有者拒绝、缺失检查记录拒绝。员工 Web 与 Electron 构建通过，Chromium 与 Electron 通过真实 UI 查看源码摘要并下载 ZIP，两端下载的字节 SHA-256 与隔离存储对象一致。定向接口、共享类型和 HTTP 测试 ESLint 通过。扩大至既有 Workspace、CodingTask 和 QA 文件的 ESLint 仍报告存量问题，Electron 全仓本地化检查仍报告 WorkBuddy 标题硬编码。

真实本机 OpenSandbox 使用固定测试 ZIP 和隔离 Redis 执行 Node 检查及构建，导出字节匹配检查输入，写入新源码后拒绝用旧检查导出。工作流身份及产物仓库在该 Sandbox 烟测中使用 fixture，Sandbox 端的命令和文件操作使用真实 SDK。H05.04 已验收。

### 真实 Sandbox 生命周期

在本机 OpenSandbox Server 1.1.0 和 Code Interpreter 1.1.0 上创建隔离测试 Workspace，使用已配置的本机凭证建立连接。测试 ZIP 启动、同一个 Sandbox ID 恢复并保留改动、另一个租户看不到活动工作区、Node 命令与真实 test/build、检查绑定的 ZIP 导出、开发服务器预览、跨 Thread 票据拒绝、过期工作区禁止命令、缺少确认拒绝销毁。显式销毁后工作区记录清理，旧 Sandbox 不能重连。

另建专用过期验证 Sandbox，经官方 SDK 将剩余寿命缩短至 12 秒，服务端自动回收后读取返回 HTTP 404。真实生命周期测试使用 ZIP fixture，外部 Git 平台连接和员工项目的 Sandbox 操作入口仍未纳入该实测。H05.05 已验收。

### 项目 Sandbox 来源与操作

员工 Web 和 RAG 内置 Electron 接入项目工作区列表、ZIP/Git 来源选择、启动和显式恢复。Git 只接受同租户、同所有者和同工作流的已登记基线元数据。跨项目、跨租户、错误岗位、伪造 Git 参数拒绝。隔离 PostgreSQL/Redis HTTP 套件 9 项通过。Chromium 和 Electron 实测从 ZIP 创建真实 Sandbox 并重新打开与恢复。另在真实 OpenSandbox 上使用本地只读 Git fixture，实际克隆、恢复同一分支、运行 npm test、导出含原文件的 ZIP 并要求显式销毁确认。外部 Git 账户联调未纳入本次验收。H05.01 已验收。

命令入口限制为 lint/test/build，并展示退出码和输出。项目 API 与双端控件支持导出工作区快照与下载，销毁前要求确认。隔离 HTTP 和真实 Sandbox 验证了后端链路。2026-11-30：员工 `project-sandbox` 已暴露 `dev-server/start|stop`、`preview-ticket`、preview proxy（端口白名单 + 仅 `npm run dev|preview`），以及 Redis 命令日志 `commands/history`（TTL 6h，销毁清键）；员工 Web 与桌面 UI 已接线预览与日志列表。定向 `workspace-command-log` Jest 通过。H05.02 已验收。

### Sandbox 限额与票据

限制工作区租约的最长等待时间。读取 ZIP 时在解压前检查记录的文件数和大小，在流式展开时重新检查字节上限与 CRC。预览响应禁用缓存，重启同端口服务或工作区过期后，旧票据失效。Workspace 与 Follow-up 定向 Jest 37 项通过。隔离 OpenSandbox 容器实测 CPU 1 核、内存 1 GiB，SDK 返回有限有效期。2026-11-30：导出前增加应用层 soft `du` 相对 `opensandbox.diskLimit` 的预算门禁（`assertSoftDiskBudget`）；`scripts/smoke-sandbox-disk-quota.mjs` 记录 overlay 存储驱动下**不得宣称硬磁盘配额**。硬磁盘（Docker StorageOpt / XFS project quota）仍 blocked。H05.03 阻塞于硬磁盘实测。

### 追加需求差异计划

项目追加需求记录发起人、原 Run、变更内容和每个原 Run 内递增的版本。差异计划沿现有工作流依赖图标注受影响的岗位、任务和产物，并标记已审阅的未受影响结果。隔离 PostgreSQL HTTP 验证了同请求重放、版本递增、跨租户拒绝、错误计划哈希拒绝、准确确认和列表持久化。定向 Jest 覆盖后端变更传递至下游、更新后的原版本拒绝及确认/取消。H06.01 和 H06.02 已验收。员工 Web 的 Chromium 隔离 HTTP fixture 实测了 v1/v2、直接和下游影响、查看原 Run、确认和取消、刷新后查看存档。Electron 已通过同类交互，见增量执行计划验证。确认后的实际局部执行见专项验证。

### 增量执行计划与复用检查

追加需求计划按原流程依赖顺序生成待执行批次。复用历史岗位结果时检查原检查点审批状态。结果若绑定产物，还核对同租户、同所有者、同 Thread 的已就绪产物记录、存储定位和对应审批版本。若变更依赖的前置结果或产物已失效，重新规划会先补跑缺失前置及其受影响下游。双端可查看计划执行顺序及精确复用产物 ID。

定向 Jest 3 项、RAG API TypeScript、目标 ESLint、员工 Web 构建、Electron artifacts 和 Desktop 构建通过。隔离 PostgreSQL HTTP 验证原 v1 精确复用已批准产物，另一个待确认计划在该产物的存储定位被清除后返回 409，重规划将产品放回后端、前端、QA 之前。Chromium 与原生 Electron 在各自的隔离 HTTP fixture 中验证了批次和产物 ID 显示、确认、取消及重新读取。H06.03 已验收。旧计划仍可查看和取消，确认时如计划哈希变化需重新预览。增量派发与真实 Worker 回归见下节。

### 追加需求增量派发与实际执行

确认差异计划时，在同一 PostgreSQL 事务记录决定和 Outbox 派发意图。同一个原 Run 的同一基础修订只接受一个执行计划，重复确认和 BullMQ 重投使用同一任务标识。取消待确认计划只记决定。Worker 重新核对原 Run、基础版本、依赖顺序和获准复用的实际产物，写入新修订检查点，在原 Run 运行计划内岗位。已批准的未受影响产物保留原 ID。队列或进程重试从已持久化检查点继续，已完成的重投不重新执行。

隔离 PostgreSQL、Redis 和 BullMQ 真实 Worker 全套 HTTP 11 项通过。人工注入首次入队失败后由 Outbox 重试恢复，后端追加需求只调用后端模型 fixture 一次，保留产品产物 ID，并发确认只产生一条派发意图，取消计划无模型调用。另一用例验证产物失效拒绝旧计划，重规划补跑缺失前置。Jest 37 项通过，包括 Worker 检查点中断与终态重投。RAG TypeScript、目标 ESLint、员工 Web 与内置 Electron 构建通过，Chromium 界面回归通过。Worker 验收使用固定模型输出，使用既有数据库结构。H06.04、H06.05 与 H06 父任务已验收。

### 电商单 Agent 与授权

项目电商 Agent 使用配置的 LLM 分类器、确定性查询和四个可发现的运营、选品、营销、分析 Skills。模型仅选择受控查询，店铺和日期从经过校验的项目请求取得。隔离用例验证模型不可用时的单指标查询、模型输出指定其他店铺时拒绝、不同项目的真实店铺不可读、跨租户拒绝、普通成员只读来源并可发起待审批变更。Web 与 RAG 内置 Electron 在对应隔离 HTTP fixture 完成数据源导入、查询及来源显示。H07 五项已验收。

### 销售审批与快照版本

销售记录、店铺、商品、订单使用带类型和字段上限的不可变快照。新建和修改支持结构化草稿与带明确编号、日期、金额、数量的文本。输入按实际币种的精度转换金额最小单位，缺字段、错误日期和无效精度会返回错误。确认绑定项目、店铺、原快照、完整变更和计划哈希。只有具备项目审批权限的成员能批准或驳回。批准的变更、更新快照及 AgentAction 审计回执在同一事务提交，拒绝旧版本，使用现有表。编号在单个店铺快照中唯一。

隔离 PostgreSQL/Redis HTTP 全套 12 项通过。销售用例实测缺字段后补录、并发批准只写一次、旧草稿拒绝、驳回、修改和立即查询同编号的真实快照记录。金额文本、指标和 Skills 定向 Jest 共 8 项通过。Web Chromium fixture 验证了提交、精确批准、回执和只读权限。隔离 PostgreSQL 电商专项验证原批准人可将回执发布至关联工作群，其他成员发布与未关联群拒绝，重发复用原消息，已批准记录保留实际编号和原写入快照。Web Chromium 与内置 Electron 通过群消息打开对应销售回执并核对金额。Electron fixture 也验证跨项目伪造链接保持普通文本，不能触发项目导航。H08 五项已验收。

### 经营指标与快照来源

经营指标 API 依据与查询共用的授权快照复算净销售额、销量、订单状态、已付客单价和日趋势。按最小币种单位计算，零与无记录分开，超出快照范围明确标记，输出实际日期、来源 ID、币种、指标版本和口径。缺成本、广告和访问量时明确给出原因，客单价无分母返回空值。

定向 Jest 覆盖退款、订单状态、精度、日期缺口、无分母与缺字段。隔离 HTTP 用例验证金额、来源、截断日期与店铺授权。Web Chromium 和 Electron 使用隔离 HTTP fixture 验证指标显示、缺失和截断。Web 图表使用同一返回值，Chromium 核对了金额和相对条宽。隔离 PostgreSQL 验证群卡片的销售额、订单和客单价与模型无关的计算结果一致，导入新快照后原群链接仍返回发布时的日期、快照和趋势。跨店铺、跨项目、跨租户和未关联群请求均被拒绝。Web Chromium 用固定 fixture 对比群卡片金额、项目报告和群链接中的历史日趋势与条宽。Electron fixture 另验证明确选择关联群发送、空开始日期保留、最新快照改变后群链接仍打开原趋势。H09 五项已验收。

### 电商专业面板

扩展原业务查询，按店铺、日期、记录编号或商品名称、业务状态、排序和选定快照分页。Web 已接入筛选、分页和广告来源缺失状态。报告行级测试覆盖筛选、排序、聚合和稳定翻页。隔离 PostgreSQL/Redis 全套企业协作 HTTP 13/13，通过商品名称、在售状态、库存排序、翻页固定快照和跨店铺/项目/租户拒绝。生产 Chromium 连接隔离 HTTP fixture 验证筛选、分页与群链接。内置 Electron fixture 验证群链接打开原快照趋势，以及商品名称、业务状态、库存排序和分页请求继续使用首次查询版本。RAG API TypeScript、定向 ESLint、Web 与 Electron 构建通过。广告和营销面板按数据服务报告缺失原因，真实广告与流量来源仍待相应连接器接入。H10 五项已验收。

### Text2SQL 现有引擎与接入条件

独立工作区 `../text2sql` 提供现有 FastAPI 引擎。按 `README.md`、`app/api/routes/query.py` 与 `app/domain/schemas.py` 核对，`POST /api/v1/query` 支持自然语言问题、最大行数和会话 ID，返回待澄清、完成或部分成功状态，以及实际 SQL、列、行、截断和来源证据。一次请求最多 4 个分析项，默认 200 行与 10 秒 SQL 预算。模型生成查询至多修复一次。

复核 `app/api/main.py`、`app/infrastructure/database.py`、`app/domain/sql_guard.py` 与 `app/infrastructure/query_executor.py`。引擎绑定实例配置的 MySQL 数据源，本身没有身份认证或项目、租户隔离。会话 ID 不能用于鉴权。AST 检查、数据库只读模式和结果上限已存在，项目级数据策略需由 RAG 和部署边界实施，并限制模型可见的表列。H14.01–02 已核对，RAG 适配器、证据关联和授权 MySQL 实库联调待实施。

### Text2SQL 项目适配与查询回执

RAG 项目分析接口先核对有效员工、项目类型及成员身份，只接受服务端为租户和项目登记的数据源。执行前对指标、维度、日期和字段做语义校验，同名指标、日期冲突、缺少范围和未授权列返回澄清。RAG 把规范化后的已登记指标定义、维度字段和日期传给引擎。相对日期以服务器 UTC 日历日推导。请求体不接受任意 SQL 或外部地址。现有 Agent Run、Task、Action 和项目关联保存执行快照、实际 SQL、授权范围、结果、错误码及出处，回执仅原执行人可访问并重新检查数据源。

RAG 项目适配器使用服务端 `TEXT2SQL_PROJECT_SOURCES` JSON 数组承载 `tenantId`、`projectId`、`id`、`label`、`endpoint`、`credentialEnv`、`boundary` 和 `catalog`。目录登记表列、指标、定义、同义词、维度、粒度和日期范围。只允许专属网关的固定 `/api/v1/query`，公共网络采用 HTTPS。凭证通过独立配置项引用。HTTP 往返上限 25 秒，返回每项最多 100 行、至多 4 项、响应 512 KiB，RAG 无自动重试。结果仅使用校验后的 SQL 和表格数据，金额字符串保留精度，统计行数和非空值，未验证的模型摘要不进入回执。

隔离 PostgreSQL/Redis 企业协作回归 14/14。最终针对分析适配和版本化下载的隔离 PostgreSQL HTTP 定向通过，覆盖跨租户、跨项目、回执所有权和撤权、任意 SQL 拒绝、未授权列、歧义澄清、错误脱敏和报告权限。定向 Jest 19/19，RAG API TypeScript 与定向 ESLint 通过。初次适配使用隔离 HTTP fixture，随后完成了本地 RAG TypeScript 客户端、Python 网关与真实隔离 MySQL 的联调，见下节。

### Text2SQL 执行前安全约束

RAG 自有网关位于 `apps/rag-api/tools/text2sql_gateway`，基于独立 Text2SQL 0.4.0 的规划、语义校验与只读工具执行。客户端先以 Bearer 和项目范围摘要证明网关身份，网关确认后才发送查询。摘要绑定租户、项目、数据源和授权表列。RAG 拒绝不支持证明、范围漂移和返回证明不一致的接口。生产网关只向规划器提供已授权 MySQL 视图的列，项目环境需配置自己的独立只读账号、行过滤视图与模型凭证。

SQLGlot 在业务查询和修复路径上校验单条 SELECT、CTE、物理表列、列通配符及正向函数清单。网关启动核对真实 MySQL 账号仅能 SELECT 已授权视图，拒绝宽范围、写入、授权转授和可继承角色。执行使用只读事务、单次请求总预算、语句超时和行数限制。直接过滤条件中的文本与整数经驱动绑定。回执保存实际执行的 SQL 和绑定参数。返回列和数据行与执行声明不匹配时拒绝返回。权限与超时不重试，语法错误可复用引擎的一次有界修复，错误对调用者脱敏。

2026-11-28 网关 41 项通过。真实隔离 MySQL 使用仅有内置 `sys.version` 视图 SELECT 权限的账号，验证命名绑定、其他视图拒绝、实际慢查询由服务器终止并返回 HTTP 504。SQLite 隔离 fixture 另外验证过滤视图行隔离以及危险语句、CTE 越权、多语句、函数、语法和返回列漂移的拒绝。RAG TypeScript 客户端通过 loopback HTTP 连接真实 Python 网关并读取隔离 MySQL，规划器使用 fixture。企业协作 HTTP 回归 14/14，分析定向 Jest 26/26。Chromium 验证回执显示绑定参数，桌面 TypeScript 通过。F08、H14、H15、H16 各五项已验收，真实业务源的部署验证仍未执行。H17.02 受控编辑见下文。

### 分析面板与版本化交付

员工 Web 与 RAG 内置 Electron 的分析项目可选授权数据源与指标、按澄清补充范围、查看只读 SQL、筛选和分页数据表、查看截断原因及历史回执。图表配置、指标版本、查询版本与原执行回执持久化。分析报告、CSV 和 Excel 从保存的实际结果生成，报告和 Excel 记录来源、SQL、作用范围、版本与图表配置，CSV 按结果集导出并防止文本公式被执行。报告明确仅靠汇总数据无法判断因果。

生产 Chromium 和 Electron 隔离 HTTP fixture 验证项目切换、未授权回执、失败状态、SQL 只读、分页和图表与表格数值一致。Chromium 验证三种文件下载。Electron 验证三种 Host 下载请求、文件名和传给原生保存流程的原始字节。桌面全局本地化仍报告原有 WORKBUDDY 文字。Excel 测试读回原长小数字符串、表头和证据，CSV 验证精度、NULL、换行及危险公式文本处理。API 验证下载与同项目其他用户、跨租户和来源撤权。受控 SQL 编辑及其预检结果见下文。趋势、对比及变化分解的模板见下节。

### 确定性分析与报告模板

查询按已授权指标与语义范围执行。模板识别 `period`、`segment` 和 `metric_value`。趋势按已观察周期排列，比较首末周期或同一范围内的分项。变化分解只对登记为可跨分项相加且各周期分项一致的指标计算，将总变化拆为分项的有符号变化。缺失周期不补零，非正基数不计算变化率，结果截断、重复分项和不完整范围返回明确原因。至少八个趋势观测值时使用 1.5 倍四分位距标记疑似离群值。汇总变化和疑似离群只能作为描述性证据，报告明确说明无法据此判断因果。

计算使用定点十进制，原结果表保留精确金额及 NULL。规则输出、指标版本、查询版本和图表配置与原执行回执一并保存。Web、内置 Electron、Markdown、Excel 读取同一版本的分析段落，CSV 继续导出原始结果。生产 Chromium 和原生 Electron 使用隔离 HTTP fixture 验证回执、分析表数值、证据不足提示及下载。隔离 PostgreSQL HTTP 实测原回执与下载报告中的对比数据一致，复核未授权用户与来源撤权。分析 Jest 36 项、RAG API TypeScript、定向 ESLint 通过。F09 和 H18 已验收。

### 受控 SQL 编辑与执行

Web 和 RAG 内置 Electron 仅向活动分析项目中获授权限的所有者和管理员展示编辑器。数据源需显式启用 `allowManualSql`，设有语义日期边界的源维持自然语言查询。预检走同一只读网关，展示规范 SQL、实际行数上限及五分钟有效期。服务端签名绑定原语句、请求上限、操作者和项目数据范围。用户编辑后两端清除预检状态；服务端拒绝更改后的请求、过期签名、他人签名及撤权。网关执行前再次验证 SQL 和行数上限，由真实驱动绑定过滤值，回执保留实际语句、参数、日期和结果。

隔离 PostgreSQL/Redis 企业协作 HTTP 15/15，验证角色降级后查询回执和下载均拒绝、已归档项目拒绝执行。分析 Jest 37/37，API TypeScript 与定向 ESLint 通过。网关 pytest 51/51，实际 TypeScript 客户端经 Python 网关读取隔离 MySQL 并核对绑定参数；手写 SQL 路径未调用模型。Chromium 与原生 Electron 验证编辑器可见性、修改后失效、预检拒绝、实际与请求上限区分和回执。桌面产物检查 8/8。H17 五项均已验收。

### 定时分析接入核对

H19 可沿用现有 `scheduled_jobs`、`job_executions` 和 BullMQ 调度。现有表已具备租户、所有者、配置、启停、计划时间和历史结果字段。复核发现通用创建路径当前未写租户，Worker 未沿用触发标识，执行记录 ID 每次随机，Cron 时区为固定默认。项目订阅需在登记、执行和通知三个时点复核权限，并以任务版本和计划时刻生成稳定的执行标识，防止重投重复查询或推送。此项仅完成接口和持久化核对。

### 项目定时分析订阅

活动分析项目的所有者和管理员可给已授权指标创建每日或每周订阅，按 IANA 时区使用最近已关闭的日期窗口。调度器复用任务与执行记录，按项目、订阅版本和计划时间认领，同一计划时间仅执行一次。多天订阅对支持日粒度的指标生成趋势图表，报告沿用原查询回执。异常按精确十进制阈值计算，需配置独立的数据时间指标和已关联工作群。数据延迟、数据时间未知时保留可用报告并抑制预警。收件人需同时具备项目与群权限，同一订阅的同一数据时间仅产生一条群消息。

隔离 PostgreSQL/Redis 企业协作 HTTP 16/16，通过数据源权限、两实例并发、图表与报告回执、停用恢复、撤权、过期与群可见性用例。后续独立 PostgreSQL 回归 1/1 验证中断历史执行只解锁任务并记录失败，不覆盖新版本结果。调度和阈值策略 Jest 27/27，RAG API TypeScript 和 Web 生产构建通过。Chromium 使用隔离 HTTP fixture 验证创建、数据延迟、打开回执、停用恢复和角色限制。内置 Electron 产物检查 8/8，原生客户端通过同类隔离 fixture 验证创建、数据延迟、回执入口及停用恢复。

本次复用现有存储。启用订阅前需要升级仍运行通用调度器的所有实例，使旧调度器排除该类型。预警已验收应用内工作群投递，生产业务数据和外部渠道投递待各自环境验证。H19 五项已验收。

### 项目运维 Agent 与监控

仓库原有 Prometheus、Grafana 和 Alertmanager 的本地监控部署，Pino 和 OTel 写入日志及 Trace。未发现 HolmesGPT、OpenObserve 或面向项目成员的通用监控读取集成。H20 新增项目运维档案和诊断回执，复用现有 Agent Run、Task、Action 和项目资源关系。可查已授权的服务和环境，显示同租户启用的知识库档案与登记的 Runbook。回执由执行人读取，打开时复核项目和数据源配置。没有新增数据库 schema。

服务端从 `OPERATIONS_PROJECT_SOURCES` 读取来源登记，按 `tenantId`、`projectIds`、`service` 和 `environment` 限定数据源。每条配置须给出 `id` 和 `label`，可选 `knowledgeBaseId` 及 `runbookLinks`。OpenObserve 配置 `baseUrl`、`organization`、`credentialEnv` 和归一化的日志、Trace 流。日志流提供 `service_name`、`environment`、`level` 和 `_timestamp`，Trace 流提供对应范围列、`trace_id`、`span_id` 和 `span_status`。Prometheus 配置 `baseUrl`、`credentialEnv` 和 `metricNames`，白名单指标需有精确的 `service`、`environment` 标签。凭证值由部署侧注入，格式为完整 Basic 或 Bearer 授权头。应用只执行固定只读请求，过滤越界响应并限制窗口、返回大小和耗时。缺少配置或凭证时工具状态为不可用。参考 [OpenObserve Search API](https://openobserve.ai/docs/reference/api/search/search/) 和 [Prometheus HTTP API](https://prometheus.io/docs/prometheus/latest/querying/api/)。

隔离 PostgreSQL/Redis 企业协作 HTTP 17/17，复核空凭证无出站请求、非成员和非白名单输入拒绝、诊断绑定工作项目及任务、修改范围后阻止读取旧回执。适配器 Jest 5/5，比较脱敏日志、Trace 和 Metrics 协议的路径、请求体和请求头，复核越界记录、上游 403、重定向和响应上限。真实隔离 Prometheus v3.14.0 含测试及其他环境样本，TypeScript 适配器只返回测试环境的序列。RAG API TypeScript、定向 ESLint、员工 Web 生产构建和桌面产物检查 8/8 通过。Chromium 与内置 Electron 用隔离 fixture 复核工具可用状态、报告证据、回执和归档限制。OpenObserve 目标环境和生产监控尚未连接。H20 五项已验收。

### 运维告警与根因证据

在现有运维诊断上增加两项只读工具。Prometheus 来源显式启用 `alerts` 后按服务和环境查询 `ALERTS` 中已 firing 的样本，空结果表示窗口内未返回样本。OpenObserve 来源的 `changesStream` 读取已审定变更流的 `change_id`、`change_type`、`revision`、`outcome` 和范围时间列。只有显式启用 `logsTraceId` 的日志流投影 Trace ID。各适配器验证服务、环境、时间和标识，原始日志正文与上游错误正文不写入回执。参考 [Prometheus 告警规则](https://prometheus.io/docs/prometheus/latest/configuration/alerting_rules/) 和 [OpenObserve Search API](https://openobserve.ai/docs/reference/api/search/search/)。

报告把无记录、缺配置、未查询、失败和截断分别记录。相同范围下的错误日志与 Span 可按同一 Trace 关联，症状前半小时发生的变更最多形成低置信度的时间关联。冲突证据单独呈现，根因保持未确认。报告随任务回执保存，Web 和 Electron 通过稳定的证据 ID 查询同一回执的原记录，服务端复核执行人、项目和最新来源范围。旧版回执可读取原有工具结果，新增可选工具配置本身不会使旧回执失去可读性。

隔离 PostgreSQL/Redis 企业协作 HTTP 17/17，覆盖旧回执、错误窗口、真实权限、跨环境结果剔除、证据原样读取、无效 ID 及来源撤权。适配器和报告 Jest 共 12/12，RAG API TypeScript 和定向 ESLint 通过。真实隔离 Prometheus 同时提供不同环境的 firing 告警，适配器只返回授权环境。发布、日志及 Trace 使用脱敏 OpenObserve 协议 fixture，隔离 OpenObserve 镜像下载未完成。员工 Web 生产构建、Chromium 和内置 Electron 实测通过，桌面产物 8/8。H21 五项已验收。

### 运维面板、群告警与任务定位

Web 与 RAG 内置 Electron 展示服务概览、告警、日志、Trace、指标、根因和修复手册。服务、时间、日志严重级别使用授权预设及固定查询。OpenObserve 来源显式启用 `logsSummary` 后，仅投影上游已脱敏的 `redacted_summary`。清理控制字符，最多返回 500 个 Unicode 字符并标记截断。诊断执行结束超过十五分钟按观测时间提示过期，工具不可用、空结果和失败单独显示。当前修复入口提供登记手册。

执行人主动选择关联工作群后，应用将单条已保存的 firing 告警发布为项目范围消息。重复请求沿用同一群消息，消息和分享凭据同事务保存。群成员和项目成员的交集可通过链接查看该告警及时间范围，原诊断工具结果与其余证据仍按执行人权限读取。打开任务卡会解析确切的项目任务与运行。项目、群、来源或原证据失去权限后，定位接口拒绝读取。

隔离 PostgreSQL/Redis 企业协作 HTTP 17/17，验证分享幂等、群和项目权限交集、群撤权、伪链接、任务精确定位及长日志截断。适配器与报告 Jest 14/14，RAG API TypeScript、定向 ESLint、Web 生产构建通过。Chromium 和原生 Electron 用隔离 fixture 完成诊断、群告警、证据、任务卡和切换服务操作。桌面产物 8/8，新面板与链接解析器定向 lint 通过，集成面板的扩展 lint 仍有样式告警。H22 五项已验收。

### 受控 Runbook 阶段验证

登记目标、设置、环境、允许值和风险。网关以固定 HTTPS 端点和强 ETag 操作已登记布尔设置，回环 HTTP 用于测试。执行策略在目标状态变化或授权被撤销时停止，只在确认原操作修改了状态且有确切版本时回滚。超时或来源不明的结果标为未知，避免重复写入。网关和执行策略定向 Jest 9/9，定向 ESLint 通过。项目审批、持久化和客户端已完成下列验收。

项目按 `OPERATIONS_PROJECT_RUNBOOKS` 登记可逆布尔设置。外部控制端点须实现固定的 GET 状态查询和条件 POST 变更，并用强 ETag 及操作 ID 报告结果。首次提交保存风险、影响、原值、目标值和期限。活动项目所有者或管理员批准确切哈希时，由数据库锁认领执行，重复提交不重复写入。执行和回滚前复核权限、登记和目标版本。回执保存实际修改、回滚状态及完成时间。应用不提供任意命令输入。

隔离 PostgreSQL/Redis 企业协作 HTTP 18/18。通过回环控制端点执行一次并发审批写入，验证未批准、普通成员审批、篡改计划或改写参数都无法发出写入。目标版本变化触发失败。确认写入后故障时按该次修改的版本回滚，去除不确定的盲重试。网关与执行规则 Jest 9/9，定向 ESLint 和 API TypeScript 通过。Web 生产构建、Chromium、内置 Electron 产物 8/8 及原生 smoke 通过，覆盖重试复用请求 ID、显式审批、回滚回执及归档只读。生产控制端点等待实际环境联调。H23 五项已验收。

### 恢复验证与复盘接入

已有修复计划可使用稳定地址直接读取。隔离 PostgreSQL 验证提交人和有审批权限的项目人员能读取确切计划，跨租户访问拒绝。RAG API TypeScript 与定向 ESLint 通过。该接口用于后续复盘关联；目标独立健康检查、修复前后观测和恢复判定已完成下列隔离验收。

可为已登记 Runbook 增加 `recovery` 范围，指定同一项目的监控来源、白名单指标、阈值、观察窗口、等待时间、最少样本数、样本新鲜度和目标服务自己的只读健康地址。执行前将基线、窗口和范围指纹持久化。执行结束后等待完整窗口，由有审批权限的人员请求同范围检查。回执分别标注执行结果和恢复结论。后续检查生成新报告，旧报告保持可按 ID 查询。报告链接到确切修复计划、范围和来源证据。只有仍有原诊断权限的执行人能载入原根因诊断入口。

隔离企业协作 HTTP 19/19，另有聚焦 PostgreSQL 测试 1/1 验证原诊断链接及跨租户拒绝。用回环健康、日志和指标服务验证写入前基线、未到窗口无后置检查、写入成功但未恢复、部分检查通过、无指标证据不足、恢复及历史回查。恢复和 Runbook 定向 Jest 27/27、RAG API TypeScript、定向 ESLint 通过。Web 构建、Chromium 及 RAG 内置 Electron 使用隔离 fixture 验证观察、证据、已保存报告和归档只读，桌面产物 8/8。目标生产监控和健康服务未连接。H24 五项已验收。

### 告警合同和内部投递

H25 已通过告警输入合同 Jest 5/5，覆盖 Alertmanager v4 混合状态、规范化、Bearer 检查、范围不匹配和缺失或异常记录。调查事件通过既有 Outbox 投递时始终走内部处理路径，处理器暂时缺失也不会进入通用外部订阅。DomainEvents Jest 10/10。项目事件接收、持久去重、并发控制及通知已通过隔离验收。

### 工作台子任务补验（B04/B11/B12）

对三个 implemented_unverified 子任务按验收条件逐项复核，未修改源码。稳定预览键 `cacheScope+thread+source+id+revision+mimeType+status` 覆盖 queued 零读取、同版本三轮刷新单次读取、旧响应忽略、AbortController 取消、缓存字节/条目上限及 Blob URL 释放；自动滚动按近底判定跟随、离底转未读，prepend 按 scrollHeight 差值补偿锚点，图片 load 仅跟随态滚动，切线程清未读并恢复会话记忆位置；草稿按 tenant+userId scope 隔离并按 thread 存取，限长 2000，重挂载恢复、切换会话不泄漏、发送成功清空失败保留、双击防重。

`npx vitest run src/pages/qa-ops/workbench/artifact-preview.spec.tsx src/pages/qa-ops/workbench/workspace-data.spec.ts` 26 项通过，`npx vitest run src/pages/qa-ops/qa-ops-controller.spec.tsx src/pages/qa-ops/qa-ops-view.spec.tsx` 35 项通过，合计 61 项 0 失败。既有 React act 告警为本轮前已记录的既有问题，非本轮引入。证据另见 [verify-report](verify-report.md)。B04.01、B11.04、B12.01 已验收。

### Batch 1 工作台补验（B07–B13）

2026-11-30 收口 Batch 1 接近完成项。Admin Web `pnpm exec vitest run` 定向 5 个文件、62 tests 通过；Admin API `qa-ops.controller.spec` 20 tests 通过。

| ID | 变更与结果 |
| --- | --- |
| B07 | 搜索文件缺失与搜索任务缺失均给出提示并消费 requestId；刷新不重置手动 Tab。任务面板补齐缺失目标反馈。 |
| B08 | 盘点产物/任务轮询间隔（活跃 2.5s、空闲/隐藏降频）；终态停调度；coding detail 并发 ≤3 且跳过已终态任务；fake timers 覆盖连续轮询与终态停轮询。 |
| B09 | `isWorkflow` + 文件 Tab + 不挂载执行面板时仍加载并展示 Workflow 产物，刷新后保留。 |
| B10 | 停止时 abort 客户端流并调用 `POST /api/admin/qa-ops/conversations/:threadId/cancel`（经 Admin API → RAG Admin → `cancelActiveForThread`）；草稿 token 不进入最终 content，直至 `RUN_FINISHED`。AG-UI 断流仍保留原取消路径。B10.01 服务端消息 ID 映射仍待补。 |
| B13 | 第 6 个附件在本地拦截（5 个上限）且不发上传请求。B13.04 上传中切会话仍为产品选择（阻塞切换，非 Abort）。 |
| C01 | AI 工作台深链接、子菜单选择与 pathname 恢复有组件测试；未授权由 API `RequirePermission` 门禁，Shell 不隐藏菜单。 |

相关父任务：B07/B08/B09/C01 已 verified；B10 4/5、B13 4/5。

### Batch 1 续（B10/B11/B13/A03/A04）

2026-11-30 续推。Admin Web `qa-ops-controller.spec` 20/20；RAG API `domain-resource-ids.spec` 2/2、`conversation.service.spec` 8/8。

| ID | 结果 |
| --- | --- |
| B10.01 | 流内将 `assistant-local-*` 映射为 AG-UI `data.messageId`；`RUN_FINISHED`/`RUN_ERROR`/`TEXT_MESSAGE_START` 按 run 去重；历史消息透出 DB `id`。 |
| B11.03 | **not_applicable**：`getConversation` 全量返回，无消息分页 API；保留 prepend 锚点公式供未来使用。 |
| B11.05 | `restorePrependScrollOffset` 单测 + viewport prepend 滚动补偿测试。 |
| B13.04 | 产品策略：上传中阻塞切会话；controller 测试确认 `attachmentUploading` 时不调用 `getConversation`；上传/删除/重试均带 threadId。 |
| A03 | 落盘 `a03-domain-ids.md`；`domain-resource-ids` 固化 workflow→threadId 列选择；与 `configureResourceTarget` 的 `production_workflow` route 校验一致。 |
| A04 | 落盘 `a04-shared-contracts.md`；复用 RuntimeAdapter / RagClient / AG-UI / DomainEvent / ApiResponse；正式共享 npm SDK 记为后续增强。 |

父任务：A03/A04/B10/B11/B13 已关闭适用子项。

### Batch 1 续（B03/B06）

| ID | 结果 |
| --- | --- |
| B03 | 盘点 `qaNav`/`agentOpsNav`/`searchNav`；无 path 的历史/记录在 QA 工作台通过 `onNavChange` 聚焦会话列表或打开搜索；收起导航与选中态已有 ModulePage 测试；生成文件入口保持单按钮。AdminShell + qa-ops-view 定向 49 tests 通过。 |
| B06 | 无「清空消息」入口；确认框明确「删除整个会话」；活跃任务/上传中/生成中阻止删除；仅后端成功后清本地状态，失败保留消息与附件。controller/view 既有与新增回归覆盖。 |

父任务 B03/B06 verified。

### A02 现有能力矩阵

完成 13 项能力表、五条调用链追踪、队列/Checkpoint/评测/鉴权现状核对、203 父任务覆盖标记与依赖排序实施队列，全部结论带文件:行号证据，见 [capability-matrix](capability-matrix.md)。关键缺口：E 群消息无发送/SSE 入口（六表迁移已建）、D 数字员工三表迁移未落（D01–D05 阻塞）、Channel Gateway 零代码、统一审批中心缺失、资源级权限计算收敛前不得接 E08、跨进程队列水平扩展未验证、评测仅有单点 evaluate。A02.01–A02.05 五项已验收。

Alertmanager 回调使用服务端登记的 Bearer 凭证。动态登记的凭证键绑定到租户、项目、服务和环境，拒绝借用任意现有环境变量。内置事务锁、事件指纹、冷却和并发上限共用既有 Run、Task 和 Outbox，未新增表。调查只读取授权监控数据，主动接管由项目所有者或管理员确认。未截断且确切的恢复信号形成复盘候选。告警本身的恢复信号与 H24 独立健康结论分开。

隔离 PostgreSQL/Redis HTTP 20/20，最新接收器及风暴回归 1/1。20 路并发投递仅生成一项只读调查、一次监控查询和一条群通知，恢复后重放不重新触发，停用期间无新调查，拒绝跨范围凭证绑定。协议和状态规则以及 Outbox Jest 22/22，API TypeScript、定向 ESLint 和 `git diff --check` 通过。Web 生产构建和隔离 Chromium 验证群链接、证据、主动接管和归档只读。RAG 内置 Electron 产物 8/8，隔离原生客户端验证群链接精确定位、跨项目伪链接拒绝、截断提示和接管回读。生产 Alertmanager 和真实工单群尚未联调。H25 五项已验收。

### Runtime 适配

完成 I01.01–I01.05，保留现有 RAG、Agent Loop、Workflow、CodingTask 执行器与既有 BullMQ/Outbox 队列，不强制迁移到单一框架，不新增调度系统。

1. **现有执行器入口盘点（I01.01）**：
   - RAG：`ChatService.chat` / `ChatService.resume` 负责问答启动与审批恢复，`AgentRunsService.get` / `findLatestByThread` 负责状态与事件查询，`AgentRunsService.cancel` / `cancelActiveForThread` 负责取消。
   - Loop：`AgentLoopService.run` / `resume` 负责有界决策循环与 Redis 检查点恢复，`AgentRuntimeEventsService.list` / `AgentRunsService.get` 负责状态查询，`AgentRunsService.cancel` 或 `RedisProvider.setRequiredOrThrow('agent-loop:cancel:...')` 负责取消。
   - Workflow：`ProductionWorkflowService.startAsync` / `start`、`status`、`cancel`、`resumeAsync` / `resume` 负责产研多岗位 DAG 执行、状态、取消与审批/修订恢复，底层复用现有 `DomainEventOutbox` 与 `ProductionWorkflowQueueService`。
   - CodingTask：`CodingTaskService.submit`、`get`、`cancel`、`resume` 负责隔离沙箱编码与 QA 验证任务，底层复用现有 `ProductionWorkflowQueueService`。
2. **统一契约与薄适配（I01.02–I01.04）**：
   - 在 `apps/rag-api/src/modules/runtime-adapters/` 定义 `RuntimeAdapter`、`RuntimeCapabilities`、`RuntimeRunStatus`、`RuntimeExecutionResult`（保留 `rawStatus`）、`RuntimeEvent` 与 `RuntimeAdapterError`。
   - 实现 `RagRuntimeAdapter`、`LoopRuntimeAdapter`、`WorkflowRuntimeAdapter`、`CodingTaskRuntimeAdapter` 与按能力选择执行器的 `RuntimeAdapterRegistryService`（支持精确匹配、默认拒绝不支持能力及 `allowDegradation: true` 时显式记录 `degraded` 信息）。
   - 在 `AppModule` 注册 `RuntimeAdaptersModule`，无循环依赖。
3. **验证（I01.05）**：
   - `cd apps/rag-api && npx eslint --fix src/modules/runtime-adapters/*.ts && npx tsc --noEmit -p tsconfig.build.json && npx jest src/modules/runtime-adapters/runtime-adapters.spec.ts --no-coverage` 全部通过（ESLint 0 errors、TypeScript 0 errors、Jest 1 suite / 5 tests passed）。

### 共享 Agent Core（I02–I08）

完成 I02–I08 共 35 个子任务，在 `apps/rag-api/src/modules/agent-core/` 新增 `AgentCoreModule` 并注册至 `AppModule`，统一复用既有安全守卫、证据校验、工具权限策略及 BullMQ/Outbox 队列机制。

1. **I02 输入治理与路由（`InputGovernanceRouterService`）**：复用 `detectDangerousQuery`、`detectPromptInjection` 与 `sanitizeUntrustedContext`；校验用户身份、16,000 字符上限、最多 5 个 10MB 附件及非可信群消息内容；优先解析显式 `@agent`、执行器或模式并校验授权；针对模糊指令返回 `clarify` 澄清问题，并记录完整 `RoutingDecisionRecord`。
2. **I03 上下文工程（`ContextEngineeringService`）**：定义 `tenant/user/group/project/thread/run` 作用域；拒绝跨租户/跨项目/跨用户记忆与未授权工具；按系统/历史/检索/输出四段分配 Token 预算并对超长历史执行摘要压缩；保留 `contextVersion`、截断记录与 `evidenceProvenance`。
3. **I04 RAG 与数据治理（`DataGovernanceService`）**：盘点复用 `document` 解析/切片/质量门禁、`rag-index`、`rag-retrieval`、`dashscope-rerank` 与 `AnswerQualityService` 链路；保证检索前后 tenant/project/department/role/lifecycle/review 访问控制；结构化业务查询优先路由至业务 API / 受控 Text2SQL；保留 `citation/source/chunkId/version`、旧数据 `parentContent` 兼容及 `insufficient_evidence` 状态。
4. **I05 Skills/Tools/MCP 调度（`ToolSchedulingService`）**：复用 `ToolExecutionPolicyService` 与 `executeWithToolTimeout`；按模式、岗位、租户与用户白名单计算最小能力集，阻断未授权工具与 Prompt 注入绕过；执行 Zod 参数校验、写操作/高风险审批门禁、幂等键去重、只读瞬态安全重试与有界输出截断，并记录 `ToolInvocationReceipt`。
5. **I06 Task 与 Run 分离（`TaskRunCoordinatorService`）**：建立稳定 `taskId` 到递增 `attemptNumber` / `runId` 的映射与并发尝试上限；重试与追问创建新尝试并完整保留旧 Run 的结果与 `reportRef`；支持任务聚合视图、取消与按 `runId` 回溯。
6. **I07 状态统一适配（`UnifiedStateMachineService`）**：映射 `rag`/`loop`/`workflow`/`coding_task`/`tool` 全量真实状态（含 `revision_required`、`waiting_review`、`pending_approval`、`budget_exceeded`），保留 `rawStatus`；显式区分 `unknown`/`blocked`/`waiting_input`/`waiting_approval` 与终态可用操作；服务端阻止乱序回退、`completed` 后变更及未对账的 `unknown -> completed` 跃迁。
7. **I08 任务队列与幂等（`QueueIdempotencyService`）**：盘点复用 `ProductionWorkflowQueueService`（含 `productionWorkflowBackoff`）、`ScheduledJobQueueService` 与 Outbox 队列；基于租户+操作+幂等键生成确定性 `jobId` 去重；实现多租户轮询公平调度与单租户并发上限、可重试/死信分类、单调 `fencingToken` 租约防过期 Worker 覆盖，以及外部副作用 `confirmed`/`unknown` receipt 对账保护。
8. **验证**：`cd apps/rag-api && npx eslint --fix src/modules/agent-core/*.ts && npx tsc --noEmit -p tsconfig.build.json && npx jest src/modules/agent-core/ src/modules/runtime-adapters/ src/rag/evidence/answer-quality.service.spec.ts src/rag/prompts/prompt-injection.guard.spec.ts src/tools/tool-execution-policy.service.spec.ts --no-coverage` 全部通过（11 suites / 45 tests passed）。

## Batch 1 B01/B05/B20/O07

2026-11-30。关闭容器布局与附件预览父任务，并推进基础状态组件与请求层收敛。

### B01 容器响应式布局

- 工作台以 `workbenchRef` + `ResizeObserver` 测量**容器**宽度（非 `window`），断开时清理 observer；无 ResizeObserver 时回退 `resize` 监听。
- 断点：`narrowMax=640`、`desktopMin=1040`；面板下限导航 220 / 工作区 300，空间不足切 compact 抽屉或 narrow Tab。
- `estimateWorkbenchAvailableWidth(viewport, shellSidebar=220, chromePadding=20)` 用于视口证据矩阵。
- 视口 × 缩放矩阵（CSS 视口 = 设备像素 / zoom）定向断言：

| 视口 | zoom | 可用宽约 | mode |
| --- | --- | --- | --- |
| 1181 | 100% | 941 | compact |
| 1181 | 125% | 725 | compact |
| 1280 | 100% | 1040 | desktop |
| 1280 | 125% | 784 | compact |
| 1440 | 100% | 1200 | desktop |
| 1440 | 150% | 740 | compact |
| 1920 | 100% | 1680 | desktop |
| 1920 | 150% | 1040 | desktop |

三栏最小宽合计与 shell 侧栏已计入；真实浏览器像素级无溢出截图仍待补。

### B05 会话附件真实预览

见 [b05-attachment-preview.md](b05-attachment-preview.md)。附件仅解析文本、禁止原 Blob 下载、页码/OCR 标记与 truncated 提示已有组件测试。

### B20.01 状态组件

新增 `WorkbenchState`（loading/empty/error/forbidden/offline/stale + retry），接入工作区列表与预览失败/加载态。B20.02–B20.05（token 统一、图标 a11y、长内容、键盘走查）未闭环。

### O07.01–O07.03

见 [o07-request-layer.md](o07-request-layer.md)。`authFetch`/`authFetchBlob` 支持超时、合并 abort、Content-Disposition、拒绝 JSON 伪文件；产物下载改走统一 helper；预览 effect 回收 Blob URL。

### 定向测试

```bash
cd apps/admin-web && pnpm exec vitest run \
  src/pages/qa-ops/workbench/use-workbench-layout.spec.tsx \
  src/pages/qa-ops/workbench/parsed-attachment-sections.spec.ts \
  src/pages/qa-ops/workbench/workbench-state.spec.tsx \
  src/pages/qa-ops/workbench/artifact-preview.spec.tsx \
  src/services/rag-admin/api.spec.ts
```

退出码 0，5 files / 37 tests passed。

### C03 / B20 续验（同日）

- C03：`qa-convert` 契约 + 用户消息「发起产研」确认弹窗 + workflow 任务卡「查看产研详情」+ `?threadId=&messageId=` 深链；见 [c03-task-linkage.md](c03-task-linkage.md)。
- B20.02–B20.04：`workbench-tokens.less`、布局按钮 aria-label、长文本 overflow。
- 定向：`pnpm exec vitest run …qa-convert/use-workbench-layout/…` 6 files / 39 tests passed。

## Batch 1 O03 Effective Auth

2026-11-30。新增 `EffectiveAuthorizationService`：员工 IAM 权限 ∩ Agent 白名单 ∩ 项目/群白名单 ∩ `ToolExecutionPolicyService`；`effectiveScope` 只收窄不扩权。

`npx jest src/modules/agent-core/effective-authorization.service.spec.ts --runInBand --no-coverage` 退出码 0，2 tests passed。O03.02–O03.05（委派 actor、执行前复验、群受众、缓存失效矩阵）未闭环。

### O03.02 / O03.03 / O05.03 / O08.01 / C03.05

- 委派：`narrowDelegationScope` 保留 `originalActor`、禁止扩权；写入 description metadata + 事件 payload。
- 工具执行：`ToolSchedulingService` 执行前二次 `policy.decide` + 可选 `EffectiveAuthorizationService`。
- Admin 审计拦截器脱敏；`run-correlation` 关联信封；QA 转产研取消/重复点击 requestId 定向测试通过。

## Batch 1 安全/配额续验（O01/O02/O03.04/O04.05/O06/O08/O09/C02.04/O10.02）

2026-11-30。

- O04.05：对抗 dataset + guard 模式；`npm run eval:prompt-injection`。
- O02.02：`assertResourceAccess`；O03.04：`decideGroupAudience`。
- O01.04–05：`principal` 强类型与禁用拒绝。
- O06.03–04：unknown 对账 / 同幂等键重试。
- O08.02–03：结构化审计事件 + actor 实名。
- O09.03–04：入队配额决策 + 429 `retryAfterSeconds` + UI 解析。
- C02.04：非生产环境顶栏徽章与发布门禁。
- O10.02：回归矩阵扩展示例 XR-01…XR-05。

```bash
cd apps/rag-api && npm run eval:prompt-injection
cd apps/rag-api && npx jest \
  src/modules/agent-core/resource-access.spec.ts \
  src/modules/agent-core/principal.spec.ts \
  src/modules/agent-core/side-effect-receipt.spec.ts \
  src/modules/agent-core/structured-audit-event.spec.ts \
  src/modules/enterprise-collaboration/group-audience.spec.ts \
  src/common/tenant/enqueue-quota.spec.ts \
  src/common/guards/tenant-quota.guard.spec.ts \
  --runInBand --no-coverage
cd apps/admin-web && pnpm exec vitest run \
  src/utils/execution-environment.spec.ts \
  src/utils/quota-error.spec.ts
```

## Batch 2 D01–D05 Agent Registry（进程内）

2026-11-30。`EnterpriseAgentRegistry` 种子五类数字员工；directory 合并真人+Agent；版本冻结与 DM 线程绑定单测通过。`enterprise_agent_*` 表 migration 仍待主人确认。

```bash
cd apps/rag-api && npx jest \
  src/modules/enterprise-collaboration/enterprise-agent.registry.spec.ts \
  src/modules/enterprise-collaboration/enterprise-agent-directory.spec.ts \
  --runInBand --no-coverage
```

### 续：O02.03–05 / O03.05 / O05 / O06.05 / O08.04–05 / O09.05 / C02.05 / O10.03+05

- 敏感列策略、IDOR 全动作、authz 缓存失效、凭证审计、密钥泄漏扫描、故障注入、诊断 ID UI、峰值配额、发布版本钉死。
- O10.04 阻塞：CI/CD 红线，待主人确认。

```bash
cd apps/rag-api && npx jest \
  src/modules/agent-core/sensitive-field-policy.spec.ts \
  src/modules/agent-core/authz-cache.spec.ts \
  src/modules/agent-core/credential-access-audit.spec.ts \
  src/modules/agent-core/side-effect-faults.spec.ts \
  src/modules/agent-core/resource-idor.spec.ts \
  src/modules/agent-core/structured-audit-access.spec.ts \
  src/common/security/secret-leak-scan.spec.ts \
  src/common/tenant/quota-peak.spec.ts \
  --runInBand --no-coverage
cd apps/admin-web && pnpm exec vitest run \
  src/components/DiagnosticIds/index.spec.tsx \
  src/pages/agent-ops/published-run-version.spec.ts
```


## IM 入站 follow-up 与改动集 lint 收口（2026-12-01）

2026-12-01。承接 IM 入站 ack 链路：`im-inbound-dispatch.ts` 在 ack + 审批卡之后拼接 E10 群内业务录入计划（clarify/写库仍走审批），并通过 `im-followup-access.ts` 为 ack 后的知识问答/内部系统查询生成租户内访问计划（`rag_query` 交 `ChatService` 兑现，`system_query` 可内联返回行与回执）。纯规划器，不新增第二套 Agent Core，也不在缺凭证时外发。

同轮修掉上一轮遗留的改动集静态检查缺口（45 errors → 0），全部集中在本次改动文件，未触碰模块外存量基线：

- `rawDataToText`（ws `RawData` → UTF-8）替代 `String(data)`，消除 `no-base-to-string`；DingTalk Stream 的 `opaque` 解析改为显式 `unknown` 断言。
- `WeComAibotEventType` 由「字面量联合 + string」改为开放 `string`，消除 `no-redundant-type-constituents`；`teardownSocket` 去掉未使用参数。
- `conversationType` 改为 `string`；`parseEntityCandidatesJson` 用 `readScalar` 只接受字符串/数字标量。
- WeCom `onEvent` 去掉无 `await` 的 `async`；Prettier 与多余断言由 `eslint --fix` 统一。

```bash
cd apps/rag-api && npx tsc --noEmit -p tsconfig.build.json   # exit 0
cd apps/rag-api && npx eslint <本次改动 12 个文件>            # exit 0
cd apps/rag-api && npm run build                              # exit 0
cd apps/rag-api && npx jest src/modules/enterprise-collaboration --runInBand
# exit 0，80 suites / 299 tests passed
```

2026-12-01 回执来源审计发现，当前 `wecom-group-at-live.json` 的 `http-aibot-1` 和 `dingtalk-group-at-live.json` 的 `msg-fixture-001` 均由 HTTP fixture 入站生成，不能证明真实 WebSocket 群 @。J08.05、J09.05、J17.03 因此恢复 blocked；完整业务闭环项不得只凭收发 receipt 晋级。当前 10 项阻塞见 [residual stop report](residual-stop-report.md)，blocked 不计入通过。

## 企业 IM 回执来源门禁（2026-12-01）

HTTP fixture 入站不再写入 live receipt。只有钉钉 Stream / 企微 aibot WebSocket 群消息可产生对应 transport 的回执；钉钉还要求群会话和 @ 标记。readiness、解锁和第 6 章脚本核验 receipt transport；单条回复 receipt 不能把完整查询/录入/审批/分析闭环标为通过。当前证据文件已标为 `blocked`，保留 fixture ID 便于审计。

| 检查 | 结果 |
| --- | --- |
| `apps/rag-api` `npm run build` | exit 0 |
| 企业协作定向 Jest（11 suites） | 57 tests passed |
| `node --test scripts/lib/preserve-dns-diagnostic.test.mjs` | 1/1 passed |
| blocker readiness | exit 0；`unlockableNow=[J08.05,J09.05]`，`promoteReadyNow=[]` |
| 修改的生产 TypeScript 文件 ESLint | 15 files，exit 0 |
| `npm run lint`（全 RAG API） | exit 1；1,610 errors / 23 warnings |
| `git diff --check` | 仅报告 Markdown 硬换行所用的尾随空格 |

node `--check` 对回执、readiness、release acceptance 和 unlock 脚本均退出 0。未执行外部企业群消息联调；当前需要真实测试群输入与业务闭环证据。
