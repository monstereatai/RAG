# Agent 动态编排架构方案（精简版）

## 1. 核心结论

采用 **受控动态编排（Dynamic Orchestration）**：

-   LLM 根据任务选择、组合已有编排模式。
-   编排引擎校验计划，Runtime 负责确定性执行。
-   统一自动记录 Trace、耗时、Token、成本、异常和评测结果。
-   不让 LLM 任意生成代码或无约束地创建执行图。

目标：**动态决策 + 预定义能力 + 确定性执行 + 全链路观测**。

## 2. 四种编排模式的职责

四种模式不是同一层级的互斥选项，可以组合使用。

  模式           核心职责                             典型用途
  -------------- ------------------------------------ -----------------------
  Supervisor     分配任务、协调 Agent、汇总结果       多角色协作
  Plan-Execute   先规划步骤，再执行和检查             多步骤任务
  DAG            定义任务依赖、并行与汇聚关系         有明确依赖的任务
  ReAct          思考、调用工具、观察结果、继续行动   单个 Agent 的动态执行

组合示例：Supervisor 负责协调，Plan-Execute 生成计划，DAG
并行调度任务，每个 Worker 内部使用 ReAct 完成检索或工具调用。

## 3. 总体架构

``` text
用户任务
   |
Task Understanding
（目标、约束、复杂度、预算）
   |
LLM Orchestrator
（选择 / 组合编排模式，生成 ExecutionPlan）
   |
Plan Validator
（Schema、权限、依赖、循环、并发、预算校验）
   |
Graph Compiler
（将合法计划转换为可执行工作流）
   |
Execution Runtime
（Supervisor / Plan-Execute / DAG / ReAct）
   |
Evaluator
（检查结果质量、任务完成度）
   |-------------------|
   |                   |
完成                  不足
   |                   |
返回结果          定向补充执行 / 重新规划
   |
全链路 Observability 贯穿以上所有阶段
```

## 4. 动态编排如何工作

LLM 不直接生成可执行代码，而是输出结构化 `ExecutionPlan`，例如：

``` json
{
  "strategy": "supervisor",
  "planning": "plan_execute",
  "execution": "dag",
  "worker_strategy": "react",
  "tasks": [
    {
      "id": "task_1",
      "type": "retrieval",
      "description": "检索旧版规则",
      "strategy": "react"
    },
    {
      "id": "task_2",
      "type": "retrieval",
      "description": "检索新版规则",
      "strategy": "react"
    },
    {
      "id": "task_3",
      "type": "analysis",
      "description": "比较规则差异",
      "depends_on": ["task_1", "task_2"]
    }
  ],
  "limits": {
    "max_iterations": 5,
    "max_parallel_tasks": 3,
    "max_total_cost": 0.5
  }
}
```

执行前必须校验：

-   计划结构符合 Pydantic Schema。
-   Agent、工具和数据权限合法。
-   DAG 无循环、依赖完整。
-   并发数、迭代次数、Token 和成本不超限。
-   高风险操作需要审批。

## 5. 三种运行模式

  -----------------------------------------------------------------------------
  模式                    行为                       适用场景
  ----------------------- -------------------------- --------------------------
  `AUTO`                  LLM 自动选择或组合编排模式 任务复杂度不确定

  `FIXED`                 开发者指定                 固定业务流程、可复现任务
                          ReAct、DAG、Plan-Execute   
                          或 Supervisor              

  `PRESET`                使用预定义组合模板         常见多 Agent 协作流程
  -----------------------------------------------------------------------------

默认建议：普通、稳定的业务使用 FIXED/PRESET；只有确实需要动态决策时使用
AUTO。

## 6. 自动监控与评测

所有编排节点统一经过 Execution Middleware，不要求每个 Agent
手写监控代码。

自动记录：

-   Trace：任务、计划、节点之间的父子关系。
-   输入输出摘要：注意敏感信息脱敏。
-   模型：模型名称、调用次数、Token、Cost。
-   工具：工具调用、参数摘要、结果、Handoff。
-   执行：开始/结束时间、耗时、重试、超时、异常。
-   状态：Checkpoint、状态变化、审批记录。
-   质量：任务完成度、证据充分性、Evaluator/Grader 结果。

推荐组合：

-   **Langfuse**：LLM / Agent Trace、Token、Cost、评测。
-   **OpenTelemetry**：统一 Traces、Metrics、Logs。
-   **Pydantic**：ExecutionPlan 结构校验。
-   **LangGraph**：工作流状态管理、Checkpoint 和执行。
-   **Policy Engine + Tool Registry**：权限、工具白名单和执行策略。

## 7. 技术边界与原则

1.  LLM 负责规划，不负责绕过 Runtime 直接执行任意代码。
2.  Runtime 负责状态、调度、重试、超时、幂等和 Checkpoint。
3.  编排模式通过注册机制扩展，新增模式不应重写核心 Runtime。
4.  计划必须可校验、可追踪、可回放。
5.  设置最大迭代、并发、时间和成本预算，防止死循环与失控调用。
6.  固定流程优先固定执行；动态编排只用于任务确实需要灵活决策的场景。
7.  监控与评测从 Runtime 层统一注入，避免各 Agent 重复实现。

## 8. 落地顺序

1.  定义统一 `ExecutionPlan` / Pydantic Schema。
2.  建立四种模式的注册接口和能力边界。
3.  实现 Plan Validator 和 Policy 校验。
4.  用 LangGraph Runtime 执行合法计划。
5.  接入统一 Trace Middleware（Langfuse + OpenTelemetry）。
6.  先支持常见组合，再逐步开放 AUTO 动态编排。
7.  用成功率、任务完成度、延迟、Token、成本和失败率评估效果。

## 9. 最终定位

建设一个 **受控动态 Agent Orchestration Runtime**：

**LLM 选模式和生成计划 → Validator 校验 → Runtime 执行 → Evaluator 判断
→ 必要时补充规划 → 全程自动观测。**

先做好 ReAct、DAG、Plan-Execute、Supervisor
四种模式的受控组合，不追求一开始就支持任意工作流自动生成。
