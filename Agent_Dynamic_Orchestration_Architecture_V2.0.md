# Agent 动态编排架构方案 V2.0

> 基于 `monstereatai/RAG` 当前 main 分支设计\
> 方案原则：V2 独立入口、双链路并行、底层能力复用、稳定后逐步迁移并退役
> V1\
> 版本：v2.0

------------------------------------------------------------------------

## 1. 建设目标与核心决策

### 1.1 建设目标

在现有 RAG 系统之外，新增一条独立的 Agent 动态编排入口。V2
面向普通问答、复杂研究、多工具任务、多 Agent
协作、工作流和编码任务等场景，根据任务类型与执行要求选择合适的执行引擎。

V2 不直接覆盖或改造 V1 的 Chat / RAG
主链路。两条链路在一段时间内并行运行，经过功能、质量、稳定性、成本和业务验证后，再逐步将流量迁移到
V2。只有迁移完成且满足退役条件后，才关闭 V1 的旧入口和旧编排链路。

### 1.2 必须遵守的架构决策

1.  **入口隔离**：V1 与 V2 使用不同 API 入口、请求协议和运行标识。
2.  **执行隔离**：V2 不通过调用 V1 的 `ChatService -> AgenticRagService`
    整条链路来实现自己的编排。
3.  **能力复用**：可以复用底层检索、向量库、混合检索、Reranker、LLM
    Provider、Tool Registry、权限、存储和观测能力。
4.  **状态隔离**：V1、V2 的
    Plan、Run、Checkpoint、事件和恢复逻辑必须可区分，不允许使用对方的
    checkpoint 恢复执行。
5.  **渐进迁移**：先独立开发和验证 V2，再灰度、切换默认入口，最后退役
    V1；任何阶段都必须支持回滚。
6.  **不做超级编排器**：不让一个 LLM 任意生成并执行所有图结构。LLM
    只提出受约束的计划，后端负责校验、授权、预算和调度。
7.  **专用执行器优先**：RAG、Loop、Workflow、Coding Task
    各自保留清晰的职责边界，编排层负责选择和协调，不重复实现底层执行引擎。

### 1.3 V1 与 V2 的关系

  --------------------------------------------------------------------------------------------
  维度                    V1：现有链路                            V2：新链路
  ----------------------- --------------------------------------- ----------------------------
  入口                    现有 Chat API                           新增 Agent Runtime V2 API

  主流程                  ChatService 驱动                        Task Router、Typed
                          QueryPlanner、RetrievalPolicy、Simple / Planner、Plan
                          Agentic RAG                             Validator、Runtime
                                                                  Dispatcher、Evaluator

  规划                    现有 QueryPlan / RetrievalExecutionPlan V2 独立的 OrchestrationPlan

  执行                    现有 RAG LangGraph                      受控任务图 + 专用 Runtime

  状态                    现有 Agent Run / LangGraph Checkpoint   V2 独立 Run 标识和
                                                                  checkpoint 命名空间

  迁移策略                初期保持不变                            新增、验证、灰度、逐步接管

  退役策略                稳定迁移后关闭旧入口和旧编排            成为后续主链路
  --------------------------------------------------------------------------------------------

------------------------------------------------------------------------

## 2. 当前代码基础与复用边界

本方案基于仓库当前 `main` 分支进行设计。检查时对应提交：

-   Commit：`735724ed8083bf4f757ddb5d08a73dbf24e54b3b`
-   Commit message：`feat(rag): add WeCom RAG group query`

### 2.1 当前已经存在的能力

  -----------------------------------------------------------------------------------------------------------------------------------------
  现有模块                          当前职责                                       V2 处理方式
  --------------------------------- ---------------------------------------------- --------------------------------------------------------
  `ChatService`                     现有 Chat 入口与主链路                         保持 V1 原样；V2 不依赖它作为总入口

  `QueryPlannerService`             生成 RAG QueryPlan                             不直接复用为通用任务 Planner；可借鉴其结构化输出和 Zod
                                                                                   校验方式

  `RetrievalPolicyService`          根据查询计划生成检索策略                       检索策略可抽取为共享能力，但 V2
                                                                                   应有独立的调用入口和任务上下文

  `AgenticRagService`               现有 Agentic RAG 执行                          V1 保持；V2 不把它当作总编排入口

  `AgentLoopService`                受预算约束的 Agent Loop                        可作为 V2 Worker 执行能力，需通过适配器或受控接口调用

  `ProductionWorkflowService`       当前产品、设计、前后端、QA、运维等岗位工作流   可作为现有固定岗位工作流执行器；不能把它误认为通用动态
                                                                                   DAG 引擎

  `CodingTaskService`               编码任务和沙箱执行                             可作为 V2 编码任务执行能力

  `AgentRuntimeService`             能力查询、阶段计划和 Skill 选择                可复用 Skill 选择等能力；需要新增真正的 V2 Run 执行入口

  `RuntimeAdapterRegistryService`   `rag`、`loop`、`workflow`、`coding_task`       可以复用其适配器思想和部分执行器；必须避免默认选择把 V2
                                    执行器注册与能力选择                           RAG 请求重新送入 V1 ChatService

  `AgentRuns` / Runtime Events      Run、事件、审计和运行观察                      可复用底层持久化能力，但必须增加入口版本、Plan
                                                                                   版本和独立 checkpoint 标识

  Langfuse / Metrics                Trace、指标和模型调用观察                      复用基础设施，增加 V2 维度和统一关联 ID
  -----------------------------------------------------------------------------------------------------------------------------------------

### 2.2 关键复用原则：复用能力，不复用旧总链路

允许复用：

-   Embedding、向量检索、BM25、混合检索、RRF、Reranker。
-   文档解析、切片、索引、知识库权限过滤。
-   Tool Registry、工具执行安全、审批、幂等能力。
-   LLM Provider、模型配置、Token 统计。
-   Redis、PostgreSQL、对象存储。
-   Langfuse、Metrics、日志、运行事件基础设施。

V2 不应直接依赖：

``` text
V2 Entry
  -> V1 ChatService
      -> V1 QueryPlanner
          -> V1 RetrievalPolicy
              -> V1 Simple / Agentic RAG 总链路
```

如果 V2 需要 RAG 能力，应将检索能力整理成可独立调用的服务，例如：

``` text
V2 RAG Executor
  -> Retrieval Application Service
      -> Query Normalization
      -> Hybrid Retrieval
      -> RRF
      -> Rerank
      -> Evidence Assembly
      -> Evidence Sufficiency Check
```

这里的 `Retrieval Application Service`
是建议新增或抽取的边界。它可以复用现有底层检索实现，但不能依赖 V1 的
Chat 编排生命周期。抽取过程中要通过回归测试确保 V1 行为不变。

### 2.3 Runtime Adapter 的复用注意事项

当前 `RuntimeAdapterRegistryService` 支持
`rag`、`loop`、`workflow`、`coding_task`，并可按 `requiredCapabilities`
或 `preferredExecutor` 选择执行器。

需要注意：

-   当前 `rag` Adapter 的 `start()` 调用
    `ChatService.chat()`，因此它属于 V1 入口适配器。
-   V2 如果直接选择当前 `rag` Adapter，就会重新进入旧链路。
-   V2 应新增独立的 `V2RagExecutor`，或者为 V2 建立独立的执行器注册表。
-   Loop、Workflow、Coding Task
    可在完成接口适配、权限和状态隔离检查后复用现有执行能力。
-   不要依赖 Registry 默认顺序推断业务意图；V2 必须由 Task Router
    明确给出执行器类型，并显式校验能力。

------------------------------------------------------------------------

## 3. V2 总体架构

``` mermaid
flowchart TD
    U[用户 / API Client] --> E[V2 独立入口]
    E --> G[Input Governance]
    G --> C[Context Builder]
    C --> R[Task Router]
    R --> P[Typed Plan Builder]
    P --> V[Plan Validator + Policy Engine]
    V --> D[Runtime Dispatcher]
    D --> S[Task DAG Scheduler]

    S --> RG[RAG Executor]
    S --> LP[Loop / ReAct Executor]
    S --> WF[Workflow Executor]
    S --> CD[Coding Task Executor]

    RG --> EV[Evaluator]
    LP --> EV
    WF --> EV
    CD --> EV

    EV -->|通过| O[Output Composer]
    EV -->|局部缺口 / 可恢复失败| RP[Targeted Replanner]
    RP --> V
    O --> OUT[最终结果]

    subgraph Shared Infrastructure
      ST[Run / Checkpoint / Event Store]
      BU[Budget / Permission / Idempotency]
      OB[Trace / Metrics / Audit]
      TL[Tool Registry / LLM Provider]
      RET[Retrieval Primitives]
    end

    E -.-> ST
    V -.-> BU
    D -.-> TL
    S -.-> ST
    RG -.-> RET
    EV -.-> OB
    S -.-> OB
```

### 3.1 各层职责

  -----------------------------------------------------------------------------------------------------
  层                模块              负责什么                                   不负责什么
  ----------------- ----------------- ------------------------------------------ ----------------------
  入口层            V2 Controller     启动、查询、恢复、取消 V2 Run              不做复杂规划

  输入治理层        Input Governance  输入校验、租户、用户、权限、风险识别       不决定执行图

  上下文层          Context Builder   历史摘要、记忆、Skill、知识范围            不越权扩大数据范围

  路由层            Task Router       判断任务类型、复杂度、所需能力             不生成任意执行代码

  规划层            Typed Plan        生成对应任务模板和子任务                   不直接执行工具
                    Builder                                                      

  校验层            Plan Validator /  Schema、依赖、权限、预算、能力、审批校验   不信任 LLM 自报权限
                    Policy                                                       

  调度层            DAG Scheduler     就绪节点、依赖、并行、失败传播             不负责生成业务答案

  执行层            Runtime Executors RAG、Loop、Workflow、Coding                不随意修改全局计划

  评估层            Evaluator         产物、证据、质量、完成条件检查             不只依赖 LLM Judge

  重规划层          Targeted          根据执行反馈调整未完成任务                 不随意重写已完成任务
                    Replanner                                                    

  基础设施          Run / Budget /    状态、预算、审计、恢复和观测               不混用 V1/V2 状态
                    Trace                                                        
  -----------------------------------------------------------------------------------------------------

------------------------------------------------------------------------

## 4. 动态编排模式：正确的组合关系

Supervisor、Plan-Execute、DAG、ReAct
不是四个互斥选项，它们处于不同层级，可以组合使用。

  --------------------------------------------------------------------------------------
  概念                    定位                    典型使用场景
  ----------------------- ----------------------- --------------------------------------
  Supervisor              多 Agent 协调策略       需要分配任务、协调角色、处理交接

  Plan-Execute            规划与执行控制方式      复杂目标先拆解，再逐步完成

  DAG                     任务依赖和调度结构      多任务有明确前后依赖，部分任务可并行

  ReAct                   单个 Worker 的决策循环  Worker
                                                  需要观察结果、调用工具、继续行动
  --------------------------------------------------------------------------------------

典型组合：

``` text
Supervisor
  |
  +-- Plan-Execute：制定任务计划
         |
         +-- DAG Scheduler：安排任务依赖和并行
                |
                +-- Worker A：ReAct
                +-- Worker B：直接执行
                +-- Worker C：Plan-Execute
```

### 4.1 使用规则

-   简单问答：直接进入 RAG Executor，不启动 Supervisor。
-   多个互相独立的问题：拆成并行子任务，不必启动复杂的 Supervisor。
-   有明确先后关系的任务：使用 DAG。
-   单个任务需要多轮工具观察：Worker 内部使用 ReAct。
-   多角色、任务需要动态分配或协调：使用 Supervisor。
-   长任务：Plan-Execute + DAG + Checkpoint。
-   高风险操作：由后端 Policy 决定审批要求，不能由 LLM 自行取消审批。

------------------------------------------------------------------------

## 5. Task Router：任务路由设计

### 5.1 路由输出

Task Router 输出结构化的
`TaskClassification`，而不是直接生成可执行代码。

建议字段：

  -----------------------------------------------------------------------------------------------------------------------------
  字段                                含义
  ----------------------------------- -----------------------------------------------------------------------------------------
  `taskType`                          `rag_qa`、`research`、`analysis`、`tool_task`、`workflow`、`coding_task`、`multi_agent`

  `complexity`                        `simple`、`moderate`、`complex`

  `needsRetrieval`                    是否需要知识检索

  `needsTools`                        是否需要工具

  `needsMultipleWorkers`              是否需要多个 Worker

  `needsHumanApproval`                风险策略建议；最终以服务端 Policy 为准

  `requiredCapabilities`              执行器所需能力

  `confidence`                        路由置信度

  `reasonCode`                        可审计的路由原因
  -----------------------------------------------------------------------------------------------------------------------------

### 5.2 路由策略

采用规则优先、LLM Fallback：

1.  先通过显式 API 参数、任务类型、固定业务场景和规则判断。
2.  规则无法确定时，调用 LLM 做分类和补充。
3.  低置信度时，优先选择安全、低成本、可解释的执行路径，或向用户澄清。
4.  最终执行器由后端映射和能力校验确定。
5.  LLM 不允许决定租户、用户权限、数据范围、工具白名单和预算上限。

### 5.3 任务类型到执行器的映射

  Task Type       首选执行器                      备注
  --------------- ------------------------------- ----------------------------
  `rag_qa`        `V2RagExecutor`                 简单问答、知识检索
  `research`      `V2RagExecutor` + Loop Worker   多轮检索、证据整理
  `analysis`      RAG + Loop                      先获取证据，再分析
  `tool_task`     Loop Executor                   单 Agent 工具执行
  `workflow`      Workflow / DAG Executor         多任务依赖和协作
  `coding_task`   Coding Task Executor            沙箱内编码、测试、产物管理
  `multi_agent`   Supervisor + DAG                多角色分工与协调

映射是默认策略，不是硬编码所有场景。具体任务仍要经过能力、权限和预算验证。

------------------------------------------------------------------------

## 6. Typed Plan：统一计划合同

不要用一个包含大量可选字段的万能 Plan。建议采用统一外壳 +
不同任务类型的强类型 Payload。

### 6.1 ExecutionPlanV2

``` ts
type TaskType =
  | 'rag_qa'
  | 'research'
  | 'analysis'
  | 'tool_task'
  | 'workflow'
  | 'coding_task'
  | 'multi_agent';

type WorkerMode = 'direct' | 'react' | 'plan_execute';

interface ExecutionPlanV2 {
  planId: string;
  planVersion: number;
  schemaVersion: '2.0';
  objective: string;
  taskType: TaskType;

  orchestration: {
    coordinator: 'none' | 'supervisor';
    execution: 'direct' | 'plan_execute';
    scheduler: 'single' | 'dag';
  };

  tasks: PlannedTask[];
  budget: PlanBudget;
  completionCriteria: CompletionCriterion[];
}
```

### 6.2 PlannedTask

``` ts
interface PlannedTask {
  taskId: string;
  taskType: string;
  executor: 'rag_v2' | 'loop' | 'workflow' | 'coding_task';

  objective: string;
  dependsOn: string[];

  workerMode: WorkerMode;

  inputRefs: string[];
  outputSchema: Record<string, unknown>;

  retryPolicy: {
    maxRetries: number;
    retryableErrors: string[];
  };

  approvalPolicy: {
    required: boolean;
    reason?: string;
  };

  status:
    | 'pending'
    | 'ready'
    | 'running'
    | 'completed'
    | 'failed'
    | 'blocked'
    | 'waiting_approval'
    | 'cancelled';
}
```

### 6.3 计划示例

用户目标：研究竞品活动，整理需求，完成开发和测试。

``` json
{
  "planId": "plan-001",
  "planVersion": 1,
  "schemaVersion": "2.0",
  "objective": "研究竞品活动并完成开发交付",
  "taskType": "multi_agent",
  "orchestration": {
    "coordinator": "supervisor",
    "execution": "plan_execute",
    "scheduler": "dag"
  },
  "tasks": [
    {
      "taskId": "research",
      "taskType": "research",
      "executor": "rag_v2",
      "objective": "检索竞品活动资料并整理证据",
      "dependsOn": [],
      "workerMode": "react",
      "status": "pending"
    },
    {
      "taskId": "requirements",
      "taskType": "requirements",
      "executor": "loop",
      "objective": "根据研究证据形成需求",
      "dependsOn": ["research"],
      "workerMode": "plan_execute",
      "status": "pending"
    },
    {
      "taskId": "backend",
      "taskType": "development",
      "executor": "coding_task",
      "objective": "完成后端开发",
      "dependsOn": ["requirements"],
      "workerMode": "direct",
      "status": "pending"
    },
    {
      "taskId": "frontend",
      "taskType": "development",
      "executor": "coding_task",
      "objective": "完成前端开发",
      "dependsOn": ["requirements"],
      "workerMode": "direct",
      "status": "pending"
    },
    {
      "taskId": "qa",
      "taskType": "testing",
      "executor": "workflow",
      "objective": "执行测试并汇总问题",
      "dependsOn": ["backend", "frontend"],
      "workerMode": "react",
      "status": "pending"
    }
  ]
}
```

说明：以上是结构示例。正式实现时，每种任务需要自己的 Zod
Schema、输入输出合同和执行器参数，不能直接接受任意 JSON 作为执行指令。

------------------------------------------------------------------------

## 7. Plan Validator：执行前必须校验

LLM 生成的 Plan 只是候选计划，必须先经过服务端验证。

### 7.1 必须校验的项目

1.  Schema：字段类型、枚举、必填字段。
2.  DAG：依赖节点存在、无环、无自依赖。
3.  Executor：执行器已注册，且具备任务所需能力。
4.  Permission：当前用户、租户和部门有权执行。
5.  Tool Policy：工具已注册、参数符合 Schema、权限允许。
6.  Budget：总预算、节点预算、工具调用和执行时限未超限。
7.  Approval：高风险操作必须经过审批。
8.  Idempotency：同一任务重试不能重复产生不可逆副作用。
9.  Output Contract：每个任务声明明确的输出结构。
10. Graph Limits：限制节点数、并发数、动态扩展轮数和最大深度。

### 7.2 不允许 LLM 决定的内容

-   是否拥有管理员权限。
-   是否可以跨租户检索。
-   是否可以访问未授权知识库。
-   是否可以绕过工具权限。
-   是否可以突破预算。
-   是否可以跳过强制审批。
-   是否可以执行任意代码或任意外部请求。

------------------------------------------------------------------------

## 8. DAG Scheduler：动态任务调度

### 8.1 执行流程

``` mermaid
flowchart TD
    A[加载已校验 Plan] --> B[找到依赖已完成的任务]
    B --> C{是否有 Ready Task}
    C -->|有| D[按并发限制分发]
    D --> E[调用对应 Executor]
    E --> F[校验产物并持久化]
    F --> G[更新任务状态]
    G --> B
    C -->|没有| H{是否全部完成}
    H -->|是| I[进入最终评估]
    H -->|否| J[检查失败、阻塞或审批]
    J --> K{可恢复}
    K -->|是| L[定向重试 / 重规划]
    K -->|否| M[暂停或失败]
```

### 8.2 任务状态

  状态                 含义
  -------------------- ------------------------
  `pending`            等待依赖完成
  `ready`              依赖已满足，可以调度
  `running`            执行中
  `completed`          执行成功且产物已持久化
  `failed`             执行失败
  `blocked`            依赖失败或策略阻止
  `waiting_approval`   等待人工审批
  `cancelled`          已取消

### 8.3 调度规则

-   只调度依赖全部完成的节点。
-   同一批 Ready 节点可以并行，但必须限制并发度。
-   任务执行前检查剩余预算、权限和取消状态。
-   任务完成后先校验输出，再持久化结果，最后更新节点状态。
-   节点重试使用幂等键，不能因 Worker 重启产生重复副作用。
-   一个节点失败时，根据依赖关系判断后续节点是重试、阻塞还是可继续。
-   只重新执行受影响的节点，不默认重跑整张图。

### 8.4 不要为每个 LLM 计划任意编译一张不受控 LangGraph

建议把 Plan 作为数据结构，由固定的 Scheduler 和 Executor
执行。底层可以使用 LangGraph 管理状态和节点，也可以使用受控 DAG
Scheduler；但不应把 LLM 生成的任意节点名、代码和边直接编译执行。

------------------------------------------------------------------------

## 9. Dynamic Replanning：真正的动态规划

动态规划不是每轮都让 LLM
重写整个计划。它应该根据执行结果，仅调整尚未完成的任务。

### 9.1 触发条件

-   检索证据不足，出现明确的信息缺口。
-   某个子任务执行失败，且存在替代路径。
-   上游产物变化，导致下游输入或依赖需要调整。
-   Evaluator 发现产物不满足验收条件。
-   用户提出新的要求或修改意见。
-   执行中发现原计划遗漏必要任务。

### 9.2 重规划流程

``` text
当前 Plan V1
    |
    v
执行任务 A、B
    |
    v
观察执行结果与产物
    |
    v
Evaluator 识别缺口
    |
    v
Replanner 生成 Plan Patch
    |
    v
Validator 校验 Patch
    |
    v
生成 Plan V2
    |
    v
只调度新增或受影响的任务
```

### 9.3 Plan Patch 示例

``` ts
interface PlanPatch {
  basePlanVersion: number;
  reason: string;

  addTasks?: PlannedTask[];
  updateTasks?: Array<{
    taskId: string;
    changes: Partial<PlannedTask>;
  }>;

  invalidateTasks?: string[];
}
```

### 9.4 重规划约束

-   已完成任务默认不可修改。
-   只有上游输入变化或用户明确要求时，才允许使已完成任务失效。
-   Patch 必须基于当前 Plan Version，避免并发更新覆盖。
-   Patch 重新经过 DAG、权限、预算和输出合同校验。
-   限制最大重规划次数和动态扩展节点数。
-   如果缺口无法自动解决，应暂停并请求用户补充，而不是无限循环。

------------------------------------------------------------------------

## 10. Evaluator：任务完成与质量评估

Evaluator 不应该只用一个 LLM Judge 判断"看起来不错"。

建议分为四层：

  -----------------------------------------------------------------------------------
  评估层                  检查内容                         方式
  ----------------------- -------------------------------- --------------------------
  Contract Eval           输出字段、格式、必填内容         Zod / 规则

  Execution Eval          工具执行状态、任务是否完成       运行状态、业务规则

  Evidence Eval           证据覆盖、引用、来源和相关性     检索指标、规则、Reranker

  Semantic Eval           正确性、完整性、任务目标满足度   LLM Judge + 人工抽检
  -----------------------------------------------------------------------------------

### 10.1 评估结果

``` ts
interface EvaluationResult {
  passed: boolean;
  score?: number;

  missingCriteria: string[];
  failedChecks: string[];

  attribution:
    | 'retrieval_miss'
    | 'execution_miss'
    | 'tool_miss'
    | 'llm_miss'
    | 'planning_miss'
    | 'policy_block';

  suggestedAction:
    | 'complete'
    | 'retry_task'
    | 'replan'
    | 'request_human'
    | 'fail';
}
```

评估要能回答：失败是检索没找到、任务没执行、工具调用失败、模型回答错误，还是规划本身有问题。

------------------------------------------------------------------------

## 11. Worker 设计

每个 Worker 都必须有明确输入、输出、权限和完成标准。

``` ts
interface WorkerContract<TInput, TOutput> {
  taskId: string;
  objective: string;

  input: TInput;
  outputSchema: unknown;

  allowedTools: string[];
  maxSteps: number;
  maxToolCalls: number;
  timeoutMs: number;

  execute(): Promise<TOutput>;
}
```

### 11.1 Worker 内部执行模式

  模式           使用条件
  -------------- ------------------------------------
  Direct         输入明确、步骤固定、不需要工具探索
  ReAct          需要观察工具结果并决定下一步
  Plan-Execute   单个任务内部包含多个明确子步骤

Worker 可以在自己的局部任务范围内决策，但不能自行修改全局
DAG、扩展权限或突破预算。

### 11.2 标准化产物

每个 Worker 的输出至少包含：

-   `artifactId`
-   `taskId`
-   `artifactType`
-   `schemaVersion`
-   `content`
-   `sourceRefs`
-   `createdAt`
-   `producer`
-   `validationStatus`
-   `revision`

下游任务通过 `inputRefs` 引用上游产物，不直接依赖上游 Worker
的临时上下文。

------------------------------------------------------------------------

## 12. Run、Checkpoint、Budget 与 Observability

### 12.1 V2 独立运行身份

建议统一：

``` ts
interface OrchestrationRunContext {
  runId: string;
  traceId: string;
  threadId?: string;

  entryVersion: 'v2';
  planId: string;
  planVersion: number;

  userId: string;
  tenantId?: string;

  createdAt: string;
}
```

V1、V2 必须能通过 `entryVersion` 和 `runId` 区分。不要只依赖 `threadId`
区分运行。

### 12.2 Checkpoint

建议 V2 使用独立 namespace：

``` text
agent:v2:run:{runId}
agent:v2:plan:{planId}
agent:v2:task:{runId}:{taskId}
agent:v2:checkpoint:{runId}
```

实际存储键可以按当前 Redis / LangGraph Checkpointer
设计调整，但必须做到：

-   V1 不读取 V2 checkpoint。
-   V2 不恢复 V1 checkpoint。
-   Resume 必须验证用户、租户、Run ID、Plan Version 和运行状态。
-   已消耗的时间、Token、工具调用预算不能在恢复时重置。
-   任务状态、产物和 checkpoint 的更新要具备幂等与一致性保护。

### 12.3 Budget

统一预算建议包含：

  预算                 说明
  -------------------- ---------------------
  `maxSteps`           最大执行步数
  `maxModelCalls`      最大模型调用次数
  `maxToolCalls`       最大工具调用次数
  `maxDelegations`     最大 Agent 委派次数
  `maxRetries`         最大重试次数
  `maxReplans`         最大重规划次数
  `maxTokens`          Token 总量
  `maxCost`            费用上限
  `maxDurationMs`      总执行时间
  `maxParallelTasks`   最大并发任务数
  `maxGraphNodes`      最大任务节点数

预算必须由服务端配置和策略控制。Plan
中的预算只能进一步收紧，不能提高服务端上限。

### 12.4 事件模型

建议统一事件：

``` text
run.created
task.classified
plan.created
plan.validated
plan.revised
task.ready
task.started
tool.called
task.completed
task.failed
evaluation.completed
approval.requested
run.paused
run.resumed
run.completed
run.failed
run.cancelled
```

每个事件关联 `runId`、`traceId`、`taskId`、`planVersion` 和
`entryVersion`。

------------------------------------------------------------------------

## 13. V2 独立入口与 API 设计

### 13.1 入口原则

现有 Chat API 不改动。新增独立 API：

``` text
POST /agent-runtime/v2/runs
GET  /agent-runtime/v2/runs/:runId
POST /agent-runtime/v2/runs/:runId/resume
POST /agent-runtime/v2/runs/:runId/cancel
GET  /agent-runtime/v2/capabilities
```

现有入口继续服务 V1：

``` text
POST /chat
```

V2 不应通过给旧 Chat DTO
增加一个默认参数，悄悄改变旧链路行为。客户端明确调用 V2 API
才进入新链路。

### 13.2 Start 请求示例

``` json
{
  "objective": "研究竞品活动，形成需求并完成开发测试",
  "context": {
    "projectId": "project-001"
  },
  "options": {
    "planningMode": "auto",
    "allowDynamicReplanning": true,
    "approvalMode": "policy"
  }
}
```

### 13.3 返回示例

``` json
{
  "runId": "run-v2-001",
  "entryVersion": "v2",
  "status": "running",
  "planId": "plan-001",
  "planVersion": 1,
  "selectedExecutor": "workflow",
  "eventsUrl": "/agent-runtime/v2/runs/run-v2-001"
}
```

### 13.4 V2 模块建议

``` text
modules/
  agent-orchestration-v2/
    agent-orchestration-v2.module.ts
    agent-orchestration-v2.controller.ts

    application/
      orchestration-v2.service.ts
      run-lifecycle.service.ts

    routing/
      task-router.service.ts
      task-classification.schema.ts

    planning/
      typed-plan-builder.service.ts
      dynamic-planner.service.ts
      plan.schema.ts
      plan-validator.service.ts
      plan-patch.service.ts

    scheduling/
      dag-scheduler.service.ts
      task-dependency.service.ts
      task-state.service.ts

    executors/
      v2-rag.executor.ts
      loop.executor.ts
      workflow.executor.ts
      coding-task.executor.ts
      executor.registry.ts

    evaluation/
      evaluator.service.ts
      evaluation.schema.ts

    runtime/
      run-context.ts
      run-budget.service.ts
      checkpoint.service.ts
      runtime-event.service.ts

    contracts/
      orchestration-plan.ts
      planned-task.ts
      worker-contract.ts
```

这是建议的模块边界，不要求一次性全部创建。先实现最小可运行闭环，再逐步拆分。

------------------------------------------------------------------------

## 14. 双链路并行与迁移方案

### 阶段 A：V1 冻结与基线建立

目标：保证新旧链路可以独立比较。

-   固定 V1 当前行为和主要接口。
-   整理现有 Golden QA、检索评测集和典型业务请求。
-   记录 V1 的答案质量、证据覆盖率、延迟、成本、失败率。
-   对 V1 核心链路补充回归测试。
-   为 V1/V2 请求增加可区分的入口版本标识。

交付：V1 基线报告、回归测试集、V2 设计合同。

### 阶段 B：建设 V2 独立入口

目标：不影响 V1 的前提下，跑通 V2 最小闭环。

-   新增 V2 Controller 和独立 API。
-   新增 Task Router。
-   新增 Typed Plan Builder。
-   新增 Plan Validator。
-   新增独立 Run / Plan / Checkpoint 标识。
-   新增 Executor Registry。
-   先支持简单 RAG、工具任务和一个固定 DAG 场景。

交付：V2 可以独立创建、执行、查询、取消和恢复 Run。

### 阶段 C：完善动态执行

-   支持 DAG 依赖和并行调度。
-   支持 Worker 输入输出合同。
-   支持局部失败、重试和幂等。
-   支持 Evaluator。
-   支持 Plan Patch 和 Targeted Replanning。
-   支持审批暂停和恢复。
-   增加预算、并发和动态扩展上限。

交付：V2 能处理复杂任务，而不是只能生成一份计划。

### 阶段 D：内部验证与灰度

-   先使用离线请求回放和 Golden QA。
-   内部用户显式选择 V2 入口。
-   按用户、租户或业务项目开启 V2 白名单。
-   对只读任务可进行受控对比；对写入、编码、审批等有副作用的任务，不允许无保护地双跑。
-   记录 V1/V2 质量、成本、延迟和稳定性差异。
-   发现问题时关闭 V2 开关，V1 继续服务。

交付：V2 灰度验证报告和问题清单。

### 阶段 E：逐步迁移默认流量

-   先迁移低风险、只读、简单任务。
-   再迁移复杂检索、工具调用和多步骤任务。
-   最后迁移多 Agent、长任务和高风险工作流。
-   每个阶段保留回滚开关。
-   不迁移正在运行的
    checkpoint；运行中的任务继续由创建它的版本负责完成或恢复。

交付：V2 成为默认入口，V1 进入只读维护或兼容期。

### 阶段 F：退役 V1

满足下述退役条件后：

-   关闭 V1 新请求入口。
-   处理完 V1 在途 Run。
-   完成客户端和调用方迁移。
-   移除旧 Chat 编排入口和不再使用的旧执行图。
-   保留仍被 V2 使用的底层检索、切片、Rerank、权限和存储能力。
-   删除旧代码前再次运行完整回归测试。

**退役的是 V1 的旧入口和旧编排链路，不是把所有 RAG 底层能力一起删除。**

------------------------------------------------------------------------

## 15. 灰度、回滚和退役条件

### 15.1 功能开关

建议配置：

``` text
agent.orchestration.v2.enabled
agent.orchestration.v2.allowedTenants
agent.orchestration.v2.allowedUsers
agent.orchestration.v2.defaultEntry
agent.orchestration.v2.canaryPercentage
agent.orchestration.v2.maxParallelTasks
```

初期 `defaultEntry` 保持 V1。只有显式调用 V2 或命中灰度策略时才进入 V2。

### 15.2 回滚原则

-   V2 失败不自动把运行中的 V2 checkpoint 交给 V1 恢复。
-   新请求可以切回 V1。
-   已经开始的 V2 Run 应由 V2 完成、暂停或失败收敛。
-   涉及写入的任务必须有幂等键和副作用记录，避免回滚后重复执行。
-   回滚开关不能绕过权限、审批和数据隔离。

### 15.3 V1 退役验收条件

  维度         验收要求
  ------------ -----------------------------------------------
  业务覆盖     已迁移的核心场景均能由 V2 承担
  答案质量     Golden QA 不低于约定基线，关键场景无明显退化
  检索质量     Recall、Hit@K、证据覆盖和引用准确性达到目标
  执行稳定性   失败率、超时率和异常终止率达到上线标准
  恢复能力     Checkpoint 恢复、取消、审批恢复经过故障测试
  安全         租户隔离、权限、工具治理和审批无回归
  成本         Token、模型调用、工具调用和单任务费用在预算内
  性能         P50/P95 延迟满足业务 SLA
  可观测性     Run、Task、Tool、Plan、Trace 可以完整关联
  迁移完成     所有调用方已切换，V1 在途任务已收敛

不要仅凭"V2 能跑通几个 Demo"就关闭
V1。需要经过真实业务流量和连续稳定性观察。

------------------------------------------------------------------------

## 16. 测试与验收清单

### 16.1 Planner 测试

-   简单问题是否选择简单路径。
-   多意图问题是否合理拆分。
-   有依赖的任务是否生成正确依赖。
-   无依赖的任务是否允许并行。
-   模糊任务是否触发澄清或安全降级。
-   LLM 输出非法 Schema 是否被拒绝。
-   Planner 是否可能产生无限任务或循环依赖。

### 16.2 Scheduler 测试

-   拓扑排序正确。
-   并行任务数量不超过限制。
-   上游失败时下游状态正确。
-   节点重试不重复产生副作用。
-   单节点重试不重跑无关节点。
-   取消后不再分发新任务。
-   并发更新 Plan Version 不发生覆盖。

### 16.3 Runtime 测试

-   每种 Executor 能正确接收输入并返回标准产物。
-   不支持的能力被拒绝。
-   预算耗尽时安全停止。
-   超时和模型错误能够归因。
-   任务恢复不会重置预算。
-   审批拒绝后不执行受保护操作。

### 16.4 V1/V2 隔离测试

-   调用 V1 只进入旧入口。
-   调用 V2 只进入新入口。
-   V2 不调用旧 ChatService 作为总编排器。
-   V1 不读取 V2 Plan 或 Checkpoint。
-   V2 不恢复 V1 Checkpoint。
-   两条链路使用同一用户时，数据和权限仍然隔离。
-   关闭 V2 Feature Flag 不影响 V1。

------------------------------------------------------------------------

## 17. 实施优先级

  优先级   工作项                            完成标准
  -------- --------------------------------- -------------------------------------------
  P0       新增 V2 独立 API 入口             V1 API 和行为不变
  P0       V2 Run / Plan / Checkpoint 隔离   可独立创建、查询、取消、恢复
  P0       Task Router + Typed Plan          能识别任务并生成结构化计划
  P0       Plan Validator                    无效计划不能执行
  P0       Executor Registry                 能显式选择对应执行器
  P1       V2 RAG Executor                   不依赖 V1 Chat 主链路，可调用共享检索能力
  P1       DAG Scheduler                     依赖、并行、状态和幂等正确
  P1       Worker Contract                   输入、输出、产物标准化
  P1       Budget / Permission / Approval    服务端强制执行
  P2       Evaluator                         能识别任务未完成和失败归因
  P2       Targeted Replanning               能根据缺口调整未完成任务
  P2       Supervisor                        支持多 Agent 协调和任务委派
  P3       灰度迁移工具                      白名单、指标对比、快速回滚
  P3       V1 退役                           迁移验收后关闭旧入口

------------------------------------------------------------------------

## 18. 最终架构结论

V2 的核心不是重写一遍 RAG，也不是把 Supervisor、Plan-Execute、DAG、ReAct
全部塞进一个大 Agent。

V2 应当是一个新的、独立的动态编排入口：

1.  通过 Task Router 判断任务类型。
2.  通过 Typed Planner 生成结构化任务计划。
3.  通过 Validator 和 Policy Engine
    控制计划是否合法、是否有权限、是否在预算内。
4.  通过 DAG Scheduler 调度任务。
5.  通过专用 Runtime 执行 RAG、Loop、Workflow、Coding 等任务。
6.  通过 Evaluator 判断任务是否真正完成。
7.  必要时通过 Targeted Replanner 调整未完成任务。
8.  通过统一 Run、Checkpoint、Budget、Trace 保证可恢复、可审计、可治理。

**V1 和 V2 在建设期间保持独立并行。V2 稳定后逐步接管流量，最终只退役 V1
的旧入口和旧编排逻辑，保留仍然有价值的底层 RAG 能力。**

这是一条风险可控、可以逐步验证、也方便后续扩展到制造业、电商、互联网、外贸等业务场景的升级路线。

------------------------------------------------------------------------

## 19. 当前仓库重点参考文件

以下路径对应本方案检查时的仓库结构，实施前应再次核对最新 main 分支：

### Chat / RAG

-   `apps/rag-api/src/modules/chat/chat.service.ts`
-   `apps/rag-api/src/modules/chat/chat-context-builder.ts`
-   `apps/rag-api/src/rag/planning/query-planner.service.ts`
-   `apps/rag-api/src/rag/planning/retrieval-policy.service.ts`
-   `apps/rag-api/src/rag/agentic/agentic-rag.execution.ts`
-   `apps/rag-api/src/rag/agentic/agentic-rag.retrieval.ts`

### Runtime / Loop

-   `apps/rag-api/src/modules/agent-runtime/agent-runtime.service.ts`
-   `apps/rag-api/src/modules/agent-runtime/agent-runtime.types.ts`
-   `apps/rag-api/src/modules/agent-loop/agent-loop.service.ts`
-   `apps/rag-api/src/modules/runtime-adapters/runtime-adapter.contract.ts`
-   `apps/rag-api/src/modules/runtime-adapters/runtime-adapter.registry.ts`
-   `apps/rag-api/src/modules/runtime-adapters/rag-runtime.adapter.ts`
-   `apps/rag-api/src/modules/runtime-adapters/loop-runtime.adapter.ts`

### Workflow / Coding

-   `apps/rag-api/src/modules/workflow/production-workflow.plan.ts`
-   `apps/rag-api/src/modules/workflow/production-workflow.execution.ts`
-   `apps/rag-api/src/modules/runtime-adapters/workflow-runtime.adapter.ts`
-   `apps/rag-api/src/modules/runtime-adapters/coding-task-runtime.adapter.ts`

### 观测与运行管理

-   `apps/rag-api/src/modules/chat/chat-lifecycle.service.ts`
-   `apps/rag-api/src/modules/chat/chat-run-observability.service.ts`
-   `apps/rag-api/src/modules/agent-runtime-events/agent-runtime-events.service.ts`
