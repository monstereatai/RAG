# RAG V2 检索链路优化实施方案

> 用途：交给 AI Coding Agent，基于当前 `monstereatai/RAG`
> 仓库实施修改。\
> 目标：保留现有技术栈和企业级治理能力，统一 Simple / Agentic
> 检索执行，修复重复排序、收敛查询预算、明确证据评估边界。\
> 原则：先审查当前代码，再小步修改；不推倒重写，不为了"架构整洁"新增不必要的抽象。

## 0. 给 AI Coding Agent 的执行要求

开始编码前，必须重新检查当前分支、工作区状态、相关源码、类型、配置、测试和评测集。本文记录的是本次静态审查时
`main`
分支的代码观察；若代码已变化，以当前代码为准，并在最终报告中说明差异。

必须遵守：

1.  先画出现有真实调用链，再修改；尤其核对
    `skipRerank`、`retrieveByPlan`、Agentic `rerankNode` 的调用关系。
2.  保留 NestJS、LangGraph、Elasticsearch、Milvus、Embedding、DashScope
    Rerank、Redis Checkpointer 等现有技术体系。
3.  保留 Tenant、ACL、Scope、Effective Time、Lifecycle、Source
    Authority、Authoritative Chunk、引用回溯等治理能力。
4.  不要改造文档上传、解析、切片、版本治理链路，除非发现明确必要依赖；如需修改，先说明原因。
5.  Simple 和 Agentic 必须共用同一套 Hybrid
    Retrieval，不得维护两套重复检索实现。
6.  所有查询预算、并发、权限和来源策略必须由服务端校验，不能信任 LLM
    输出。
7.  不得删除现有测试来让新实现通过；不得编造性能或评测提升。
8.  分阶段实施，每阶段运行对应测试；不要一次性大规模重构。
9.  不要自动提交 Git commit。
10. 最终汇报修改文件、关键调用链、测试结果、评测数据、未完成项和风险。

推荐顺序：代码核对与基线 → Rerank → MMR → 查询预算 → Simple/Agentic 路由
→ Description ACL 召回 → Evidence Gate → 回归评测。

------------------------------------------------------------------------

# 第一部分：V2 目标架构

## 1.1 总体架构

核心设计：

**统一 Query Understanding + Retrieval Planner + Simple/Agentic
双执行模式 + 统一 Hybrid Retrieval + 统一 Evidence Gate。**

``` mermaid
flowchart TD
    A["用户输入 Query + 对话历史"] --> B["1. Query Understanding"]
    B --> C["2. Retrieval Planner"]
    C --> D{"3. Execution Router"}
    D -->|Simple| E["固定检索计划"]
    D -->|Agentic| F["动态任务规划"]
    E --> G["4. 统一 Hybrid Retrieval"]
    F --> G
    G --> H["5. Fusion & Rerank"]
    H --> I["6. Context Building"]
    I --> J["7. Evidence Evaluation"]
    J -->|充分| K["Answer Generation"]
    J -->|不足且可补充| L["Agentic 补充检索"]
    L --> G
    J -->|仍不足或不可补充| M["拒答 / 澄清 / 说明证据缺口"]
    K --> N["Citation Validation"]
    N --> O["最终答案"]
```

  --------------------------------------------------------------------------------------------
  层                      模块职责                                     不负责什么
  ----------------------- -------------------------------------------- -----------------------
  1\. Query Understanding 输入治理、上下文消指、意图识别、查询规范化   不直接执行检索

  2\. Retrieval Planner   生成查询列表、Scope、Profile、Source         不直接调用 ES / Milvus
                          Policy、预算                                 

  3\. Execution Router    选择 Simple / Agentic                        不负责生成查询

  4\. Hybrid Retrieval    BM25、Dense、按需 Description Retrieval      不负责 Agent 规划

  5\. Fusion & Rerank     去重、RRF、权限与生命周期治理、精排          不生成答案

  6\. Context Building    Parent-Child、MMR、多样性、Token             不改变权限
                          Budget、引用元数据                           

  7\. Evidence Evaluation 判断证据覆盖和充分性                         不把 Rerank
                                                                       分数当成事实可信度

  8\. Answer Generation   基于证据生成答案、校验引用                   不自行补造证据
  --------------------------------------------------------------------------------------------

## 1.2 Simple 与 Agentic 的边界

### Simple：固定检索计划

适合普通事实查询、文档问答、单文档查找、简单对比，以及可以提前确定查询条件的多问题。

``` text
Query Understanding
  → Retrieval Plan（1～4 个固定查询）
  → 并行 Hybrid Retrieval
  → 查询内 / 跨查询 Fusion
  → 一次 Rerank
  → Context Building
  → Evidence Evaluation
  → Answer + Citation
```

**多查询不等于 Agentic。** 例如"比较 A 制度和 B 制度"，如果 A、B
两个查询可以提前确定，就走 Simple 多查询，统一融合和精排即可。

### Agentic：动态规划与补充检索

适合动态拆解、多跳依赖、根据上一轮证据生成下一轮查询、工具调用、初次检索后存在明确证据缺口的任务。

``` text
Planner
  → 初始子问题规划（最多 4 个）
  → 统一 Hybrid Retrieval（只收集候选）
  → 汇总证据
  → Evidence Gap Analysis
  → 只针对缺口生成补充查询
  → 最多补充 2 轮
  → 最终候选统一 Fusion / 一次 Rerank
  → Context Building
  → Evidence Evaluation
  → Answer / 拒答
```

Agentic 不是"每个子问题启动一个完整
Agent"。独立查询应并行执行；只有需要根据中间结果调整计划时才动态继续。

------------------------------------------------------------------------

# 第二部分：本次代码审查发现与改造要求

以下文件和观察来自本次检查的 `main` 分支。实施时必须重新核对。

## 2.1 Rerank 调用边界不统一（优先级 P0）

重点文件：

-   `apps/rag-api/src/rag/retrieval/rag-retrieval.service.ts`
-   `apps/rag-api/src/rag/agentic/agentic-rag.retrieval.ts`
-   `apps/rag-api/src/rag/agentic/agentic-rag.execution.ts`
-   `apps/rag-api/src/rag/retrieval/retrieval-postprocessor.ts`

本次审查发现的调用链：

1.  `retrieve()` 有 `executionPlan` 时进入 `retrieveByPlan()`。
2.  `retrieveByPlan()` 对每条计划查询调用 `retrieveDetailed()`，传入
    `skipRerank: true`、`candidateOnly: true`。
3.  合并查询结果后，`retrieveByPlan()` 当前仍会执行最终
    `applyRerank()`。
4.  Agentic 检索节点调用 `retrievalCapability.retrieve()` 时也传入
    `skipRerank: true`。
5.  Agentic 后续还有 `rerankNode()`；在没有复用已精排 Fast Path
    结果时，存在再次精排风险。

### 目标契约

  场景               检索阶段         最终排序
  ------------------ ---------------- ------------------------------
  Simple 单查询      Hybrid 召回      统一检索入口精排一次
  Simple 多查询      各查询只召回     跨查询融合后精排一次
  Agentic 初始检索   只收集候选       Agentic 最终排序节点精排一次
  Agentic 补充检索   只收集新增候选   不对每轮单独精排
  Fast Path 已精排   复用排序结果     不重复精排

### 实施任务

-   统一 `skipRerank` 在
    `retrieve()`、`retrieveByPlan()`、`retrieveDetailed()` 中的语义。
-   `retrieveByPlan()` 在 `skipRerank=true` 时不得调用 `applyRerank()`。
-   Simple 多查询在跨查询融合后执行一次 Rerank。
-   Agentic 初始和补充检索只收集候选，最终统一精排。
-   Fast Path 传递明确的 `rerankApplied` / ranking
    state，不能仅凭"有候选"推断已精排。
-   记录每个请求的 Rerank 调用次数、候选数量、耗时和是否降级。
-   不要简单删除某个 Rerank 节点；先建立清晰调用契约，再调整调用位置。

测试：Simple 单查询一次精排；Simple 多查询一次精排；Agentic
初始和补充阶段不精排；Agentic 最终一次精排；Fast Path 不重复精排；禁用
Rerank 时全链路不调用；Rerank 失败按现有降级策略处理。

## 2.2 MMR 没有充分使用 Rerank 分数（P0）

重点文件：

-   `apps/rag-api/src/rag/retrieval/context-builder.ts`
-   `apps/rag-api/src/rag/retrieval/retrieval-postprocessor.ts`
-   `apps/rag-api/src/rag/agentic/agentic-rag.retrieval.ts`

本次审查发现 `applyRerank()` 会附加 `rerankScore`；Agentic
`rerankNode()` 保留原始 `totalScore` 并写入 `rerankScore`；但
`ContextBuilder.applyLexicalMmr()` 当前主要用 `totalScore` 计算
relevance。

目标：

``` typescript
const relevanceScore = chunk.rerankScore ?? chunk.totalScore;
```

要求：

-   不覆盖原始 `totalScore`。
-   `rerankScore` 缺失时回退 `totalScore`。
-   不同分数尺度需要归一化或使用稳定名次，不能直接混算。
-   MMR 只做多样性控制，不应让明显低相关候选排到高相关候选之前。

## 2.3 中文 MMR 分词需要改进（P1）

当前 `tokenizeForMmr()` 通过 Unicode
字母数字分隔符切分；连续中文文本可能成为一个长 Token，导致 Jaccard
相似度失真。

目标：

-   英文、数字按词切分。
-   中文采用中文分词或字符 Bigram / N-gram。
-   中英文混排分别处理后合并。
-   不删除否定词、条件词、日期、版本号和关键业务术语。
-   优先使用轻量方案，不要为 MMR 引入重型 NLP 服务。

测试：高度相似中文段落、不同中文段落、中英文混排、数字和版本号、否定词、空文本和单字符文本。

## 2.4 查询数量和并发预算需要统一（P1）

重点文件：

-   `apps/rag-api/src/rag/planning/retrieval-policy.service.ts`
-   `apps/rag-api/src/rag/agentic/agentic-rag.retrieval.ts`
-   `apps/rag-api/src/rag/retrieval/rag-retrieval.service.ts`

本次审查发现 `RetrievalPolicyService` 可能产生原始查询 1
个、上下文独立查询 1 个、子查询最多 3 个，即最多 5 个查询。Agentic
内部也有自己的子问题限制，需要统一。

### V2 建议预算

  项目                                 上限
  ------------------ ----------------------
  Simple 初始查询                         4
  Agentic 初始查询                        4
  Agentic 补充轮数                        2
  每轮补充查询                            1
  Agentic 总查询数                        6
  单请求并发检索       默认不超过 4，可配置

要求：

-   初始查询最多 4 个，包含原始、上下文独立查询和子查询。
-   Agentic 最多补充 2 次，每次只针对一个明确缺口。
-   总查询最多 6 个。
-   所有预算必须服务端校验，不能相信 LLM 返回数量。
-   并发限制必须作用于 ES、Embedding、Milvus 等外部调用。
-   查询规范化去重，但不能因语义相似就误合并不同业务条件。
-   原始查询必须保留。
-   保留查询 kind、weight、来源和执行状态。
-   复用现有 retrieval fingerprint / cache，不要重复造轮子。

测试：Planner
返回超量查询时仍被限制；重复查询不重复调用；并发不超限；单个子查询失败不影响成功结果；补充检索不超预算。

## 2.5 Simple / Agentic 路由职责调整（P1）

重点文件：

-   `apps/rag-api/src/rag/agentic/agentic-rag-planning.ts`
-   `apps/rag-api/src/rag/agentic/agentic-rag.execution.ts`
-   `apps/rag-api/src/rag/planning/query-plan.ts`
-   `apps/rag-api/src/rag/planning/query-planner.service.ts`

本次审查发现 `requiresAgenticPlan()` 当前会把有
`subQueries`、`comparison` / `synthesis`、`realtime`、`execute` 作为
Agentic 条件。这会让可以提前确定查询的对比和综合问题过早进入 Agentic。

### V2 路由原则

Simple： - 单查询。 - 多个互相独立、可提前确定的查询。 -
简单比较、简单汇总。 -
固定检索计划可覆盖问题，不需要根据中间结果动态改变计划。

Agentic： - 必须观察上一轮证据后才能生成下一轮查询。 - 存在多跳依赖。 -
需要根据证据缺口动态补充检索。 - 需要工具执行或复杂工作流。

路由顺序：

``` text
显式执行模式
  → 是否需要工具执行？
  → 是否存在动态依赖 / 必须观察结果再规划？
  → 是否能生成固定查询计划？
  → 固定计划走 Simple，否则 Agentic
```

注意：

-   `comparison` 不天然等于 Agentic。
-   `synthesis` 不天然等于 Agentic。
-   `subQueries.length > 0` 不天然等于 Agentic。
-   `realtime` 首先是来源策略 / 新鲜度要求，不自动代表 Agentic。
-   `execute` 按现有安全策略进入 Agentic。
-   显式 Simple 不得绕过工具权限、安全策略或来源限制。
-   路由必须记录 reason code。

测试：单事实查询 Simple；固定 A/B 对比 Simple；固定多子问题汇总
Simple；多跳动态依赖 Agentic；工具执行按安全策略
Agentic；证据不足且可补充时升级 Agentic；升级不能绕过权限。

## 2.6 Description Retrieval ACL 召回效率（P1）

重点文件：

-   `apps/rag-api/src/modules/document/document-retrieval-description.service.ts`
-   `apps/rag-api/src/rag/retrieval/retrieval-sources.ts`
-   Vector Store Provider

本次审查发现 `searchByVector()` 的向量召回按 `tenantId`
查询，方法注释要求调用方再按允许的 `docId` 做 ACL 复核。后置 ACL
必须保留，但 TopK 中若大量候选最终被过滤，会造成有效候选不足。

优化顺序：

1.  如果向量库和数据模型支持，将允许的文档 ID /
    用户可见范围下推到向量召回。
2.  暂时不能下推时，使用受预算约束的 over-fetch。
3.  过滤后数量不足时，在预算内补充候选。
4.  所有进入 Rerank、Context、Judge 和 Answer
    的候选仍必须经过服务端权限校验。
5.  Description Retrieval 按需调用，不要每个子查询都无条件执行。

测试：跨租户候选不能进入结果；无权限文档不能进入 Context；TopK
被无权限候选占据时可在预算内补充；描述检索失败不影响主召回通道；不增加不受控成本。

------------------------------------------------------------------------

# 第三部分：统一执行契约

## 3.1 Retrieval Plan

优先扩展现有 `RetrievalExecutionPlan` 和
`QueryPlan`，不要新建重复类型。建议表达：

``` typescript
type RetrievalMode = 'simple' | 'agentic';

interface PlannedRetrievalQuery {
  id: string;
  text: string;
  kind: 'original' | 'standalone' | 'sub_query' | 'supplemental';
  weight: number;
  required: boolean;
}

interface RetrievalBudget {
  maxInitialQueries: number;       // 4
  maxSupplementalRounds: number;   // 2
  maxSupplementalQueries: number;  // 2
  maxTotalQueries: number;         // 6
  maxConcurrentQueries: number;    // 默认不超过 4
}
```

现有 Plan
应能表达：mode、originalQuery、queries、sourcePolicy、profile、scope、budget。字段名可适配现有类型，不要求照搬。

校验要求：

-   原始查询不能为空。
-   查询数量不能超过服务端预算。
-   weight 必须是合法有限数值。
-   Scope 必须来自可信调用上下文或显式用户选择；不能把 LLM 推断 Scope
    当硬权限。
-   Source Policy 必须服从权限、租户和产品策略。
-   LLM 输出通过 Zod 校验；失败时安全回退或返回可解释错误。

## 3.2 Hybrid Retrieval

``` mermaid
flowchart TD
    A["单条 Planned Query"] --> B["查询规范化"]
    B --> C1["BM25"]
    B --> C2["Embedding + Dense kNN"]
    C1 --> D["候选合并"]
    C2 --> D
    D --> E["ID 去重"]
    E --> F["ACL / Tenant / Scope / Lifecycle 校验"]
    F --> G["RRF Fusion"]
    G --> H["候选结果"]
```

  --------------------------------------------------------------------------
  通道                                职责
  ----------------------------------- --------------------------------------
  BM25                                关键词、编号、专有名词、精确术语

  Dense Vector                        同义表达、语义相似、自然语言问题

  Description Retrieval               文档级语义发现和长文档定位，按需触发

  Supplemental Evidence               图谱、图片、已审核纠正证据等，服从
                                      Source Policy 和权限
  --------------------------------------------------------------------------

要求：

1.  BM25 与 Dense 并行。
2.  不直接相加 BM25 原始分数与 Cosine 原始分数。
3.  单查询内使用 RRF 融合召回通道。
4.  多查询间使用带权排名融合，不直接相加不同查询的原始分数。
5.  候选按 chunk ID 去重。
6.  进入 Rerank / Context 前再次校验
    ACL、Tenant、Scope、Lifecycle、Effective Time、Source Authority。
7.  保留候选来自哪个查询、召回通道、原始排名和融合排名，便于诊断。

RRF 示意：

``` text
RRF(d) = Σ [ weight(q) / (k + rank(q, d)) ]
```

原始问题权重最高，改写和子查询权重低于原始问题。参数沿用现有配置，后续通过
Golden Eval 调整。

## 3.3 Rerank

推荐顺序：

``` text
Hybrid Recall
  → RRF Fusion
  → ACL / Scope / Lifecycle / Source Authority
  → Candidate Depth 截断
  → 一次 Cross-Encoder Rerank
  → Context Building
```

-   一个请求的最终候选集合只执行一次最终 Rerank。
-   多查询不能每个查询都精排。
-   Agentic 补充检索不能每轮都精排。
-   保留 `totalScore`、`rerankScore`、rank 等独立字段。
-   Rerank 不可用或失败时遵循现有降级策略，并记录是否执行。
-   排序状态明确传递，避免下游重复调用。

## 3.4 Context Building

处理顺序：

1.  候选 ID 去重。
2.  保留高相关结果。
3.  按文档 / 文件进行多样性控制。
4.  MMR 降低重复内容。
5.  Child 命中后按需扩展 Parent。
6.  控制 Token / 字符预算。
7.  保留原文、版本、章节路径、页码 / 行号、source URI、docId、chunkId。
8.  输出给 Answer Generator。

Parent-Child 原则：

-   Child 负责精确召回和排序，Parent 负责补充上下文。
-   先排序，再扩展上下文。
-   同一个 Parent 不重复展开。
-   Lookup 类问题可以减少 Parent 扩展。
-   父块扩展服从同一文档 ACL、版本、Scope 和上下文预算。
-   引用必须回溯到实际命中的 Child 和原始来源。

MMR：

``` text
MMR = λ × relevance - (1 - λ) × redundancy
```

relevance 优先使用归一化后的 `rerankScore`，缺失时回退 `totalScore`。`λ`
先沿用现有值，通过评测调参。

------------------------------------------------------------------------

# 第四部分：Evidence Gate 与 Agentic 补充检索

## 4.1 证据评估维度

Evidence Evaluation 至少检查：

1.  相关性：候选是否与问题相关。
2.  覆盖率：每个必要子问题是否有证据。
3.  权威性：来源优先级、发布状态、权威原文。
4.  时效性：Effective Time、版本、生效和失效状态。
5.  完整性：适用条件、例外、否定和范围限制是否保留。
6.  冲突性：来源之间是否冲突。
7.  可引用性：能否定位真实文档和原文片段。

Rerank 分数只代表相关性，不代表事实可信度，也不代表问题已完整回答。

## 4.2 统一证据状态

复用现有 Evidence Assessment，避免再造重复 Judge 系统。状态至少区分：

-   `sufficient`：证据充分。
-   `insufficient`：检索正常但证据不足。
-   `conflict`：存在无法自动消解的冲突。
-   `source_error`：检索源、模型或外部依赖异常。
-   `restricted`：权限或来源策略不允许继续。

不能把 `source_error` 当成
`insufficient`，也不能在权限受限时换不受控来源继续检索。

逐个子问题记录 covered / missing / conflict / source_error，并关联真实
evidence IDs。

## 4.3 Agentic 补充策略

只有同时满足以下条件才补充：

-   存在明确 missing 子问题。
-   当前数据源状态正常，或存在明确可恢复策略。
-   当前预算未用尽。
-   查询针对缺失证据，而不是重复原问题。
-   Source Policy 允许访问对应数据源。

例如：

``` text
已覆盖：A、B
缺失：C

下一轮只检索 C
不重新检索 A、B
不重新执行所有初始查询
不对每个小结果单独 Rerank
```

终止条件：全部覆盖、达到补充轮数、达到总预算、无有效补充查询、Source
Policy 不允许、证据冲突需人工确认、数据源持续失败。

终止后统一评估：充分则回答；部分充分则区分已确认和未确认内容；不足则拒答或澄清；冲突则说明冲突来源；Source
Error 则说明数据源不可用。

## 4.4 LLM-as-Judge 边界

可用 LLM
判断子问题覆盖、证据是否支持结论、证据冲突和是否需要补检索。但必须：

-   输出结构化 JSON 并通过 Zod。
-   关联真实 evidence IDs。
-   不允许引用不存在的 chunk。
-   不仅凭模型自信度判断充分。
-   权限、版本、有效期和来源权威性优先用确定性规则。
-   低置信度或格式错误时采取保守策略，不自动判充分。

------------------------------------------------------------------------

# 第五部分：逐阶段代码任务

## 阶段 0：基线和代码核对

-   [ ] 检查当前分支和工作区。
-   [ ] 阅读 Planner、Retrieval Policy、Retrieval Service。
-   [ ] 阅读 Retrieval Sources、Postprocessor、Context Builder。
-   [ ] 阅读 Agentic Planning、Execution、Retrieval、State。
-   [ ] 阅读 Description Retrieval 和 Vector Store Provider。
-   [ ] 阅读现有 Retrieval Diagnostics、Golden Eval、Agent Eval。
-   [ ] 画出当前真实调用链，特别是 Rerank 次数。
-   [ ] 记录 Recall@K、MRR、nDCG、P95、Rerank / Embedding / LLM
    调用数和查询数量。

产出：当前调用链、路由规则、单请求外部调用清单、测试基线、与本文目标的差异。

## 阶段 1：Rerank 调用边界（P0）

文件： - `apps/rag-api/src/rag/retrieval/rag-retrieval.service.ts` -
`apps/rag-api/src/rag/agentic/agentic-rag.retrieval.ts` -
`apps/rag-api/src/rag/agentic/agentic-rag.execution.ts` -
`apps/rag-api/src/rag/retrieval/retrieval-postprocessor.ts`

任务： - \[ \] 统一 `skipRerank` 语义。 - \[ \] `retrieveByPlan()`
的子查询只召回。 - \[ \] `skipRerank=true` 时不执行最终精排。 - \[ \]
Simple 多查询融合后精排一次。 - \[ \] Agentic 初始 /
补充只收集候选，最终精排一次。 - \[ \] Fast Path 传递明确的排序状态。 -
\[ \] 记录 Rerank 调用次数、候选数、耗时和降级状态。

## 阶段 2：MMR 和中文相似度（P0/P1）

文件：`apps/rag-api/src/rag/retrieval/context-builder.ts`

任务： - \[ \] relevance 优先 `rerankScore`，缺失回退 `totalScore`。 -
\[ \] 处理不同分数尺度。 - \[ \] 改进中文 Tokenization。 - \[ \]
保留否定词、条件词、日期和版本号。 - \[ \] 保留现有文档多样性和 Parent
扩展逻辑。 - \[ \] 增加中文、中英混排、数字、否定词、空文本测试。

## 阶段 3：查询预算和并发（P1）

文件： - `apps/rag-api/src/rag/planning/retrieval-policy.service.ts` -
`apps/rag-api/src/rag/retrieval/rag-retrieval.service.ts` -
`apps/rag-api/src/rag/agentic/agentic-rag.retrieval.ts` - 相关
State、Schema、Config

任务： - \[ \] 统一预算：初始最多 4、补充最多 2 轮、每轮 1 个、总数最多
6。 - \[ \] 默认并发不超过 4，可配置。 - \[ \] 服务端硬校验。 - \[ \]
查询规范化和去重。 - \[ \] 保留原始查询和查询来源信息。 - \[ \] 复用现有
fingerprint / cache。 - \[ \] 失败不影响其他成功查询。 - \[ \]
增加超预算、重复查询、并发上限和部分失败测试。

## 阶段 4：Simple / Agentic 路由（P1）

文件： - `apps/rag-api/src/rag/agentic/agentic-rag-planning.ts` -
`apps/rag-api/src/rag/agentic/agentic-rag.execution.ts` -
`apps/rag-api/src/rag/planning/query-plan.ts` -
`apps/rag-api/src/rag/planning/query-planner.service.ts` -
`apps/rag-api/src/modules/chat/chat-context-builder.ts`

任务： - \[ \] Planner 负责生成固定计划，Router 负责执行模式。 - \[ \]
comparison / synthesis / subQueries 不自动触发 Agentic。 - \[ \]
realtime 首先是来源策略，不自动触发 Agentic。 - \[ \]
动态依赖、工具执行、证据缺口补充才进入 Agentic。 - \[ \] 记录路由 reason
code。 - \[ \] 如启用本地 Planner Fast
Path，先验证规则准确性，不得牺牲复杂问题识别质量。 - \[ \] 增加 Simple /
Agentic 边界测试。

## 阶段 5：Description Retrieval（P1）

文件： -
`apps/rag-api/src/modules/document/document-retrieval-description.service.ts` -
`apps/rag-api/src/rag/retrieval/retrieval-sources.ts` - Vector Store
Provider

任务： - \[ \] 确认描述检索触发条件。 - \[ \]
不对每个子查询无条件执行描述检索。 - \[ \] 优先评估 ACL / allowedDocIds
下推。 - \[ \] 无法下推时受预算约束 over-fetch。 - \[ \] 保留服务端 ACL
二次校验。 - \[ \] 记录候选数、过滤数、有效 source chunk 数。 - \[ \]
增加跨租户、无权限、TopK 候选被过滤、召回失败测试。

## 阶段 6：Evidence Gate（P1）

文件： - `apps/rag-api/src/rag/evidence/answer-quality.service.ts` -
`apps/rag-api/src/rag/agentic/agentic-rag.retrieval.ts` -
`apps/rag-api/src/rag/agentic/agentic-rag.execution.ts` -
`apps/rag-api/src/rag/agentic/agentic-rag.state.ts`

任务： - \[ \] 复用现有 Evidence Assessment。 - \[ \] 明确 sufficient /
insufficient / conflict / source_error / restricted。 - \[ \]
逐子问题评估覆盖情况。 - \[ \] Judge 只能引用真实 evidence IDs。 - \[ \]
权限、版本、有效期、权威性用确定性规则。 - \[ \] 只对 missing
子问题补检索。 - \[ \] 预算耗尽后停止并说明证据缺口。 - \[ \]
最终引用回溯 doc、version、chunk、source URI。 - \[ \]
增加证据充分、部分缺失、冲突、源异常、越权、超预算测试。

## 阶段 7：评测与性能验收

### Retrieval Eval

  指标                      说明
  ------------------------- ------------------------------------
  Recall@5 / Recall@10      正确证据是否被召回
  MRR@10                    第一个正确证据的排名
  nDCG@10                   前 K 个结果的整体排序
  Sub-question Coverage     多子问题证据覆盖率
  Parent Context Coverage   命中 Child 后上下文是否足够
  Version Accuracy          是否命中正确版本和有效期
  ACL Violation             越权候选进入后续链路，目标必须为 0

### Answer Eval

Faithfulness、Answer Point Coverage、Citation Accuracy、Conflict
Handling、Abstention Quality。

### 性能与成本

Retrieval P50/P95、Embedding Calls、Rerank Calls、Planner LLM
Calls、Agentic Iterations、Candidate Count、Context Tokens、Cost per
Query。

### 对比要求

-   同一批 Golden Query、同一索引快照、同一权限上下文。
-   记录模型、Embedding、Rerank、ES / Milvus 配置。
-   分开归因 Retriever Miss、Rerank Miss、Context Miss、LLM Miss。
-   Recall 提升但 P95 或成本显著恶化时，不能直接判定优化成功。
-   没有真实数据时标记"未测"，不得编造。

------------------------------------------------------------------------

# 第六部分：最终验收标准

## 架构

-   [ ] Simple 和 Agentic 共用同一 Hybrid Retrieval。
-   [ ] Planner、Router、Retriever、Reranker、Context Builder、Evidence
    Gate 职责清楚。
-   [ ] 多查询不再自动触发 Agentic。
-   [ ] Agentic 只处理动态规划、工具执行和证据缺口补充。
-   [ ] 没有重复检索实现。

## 检索正确性

-   [ ] BM25 + Dense 并行召回。
-   [ ] RRF 使用排名融合。
-   [ ] 多查询使用带权融合。
-   [ ] 每次请求最终 Rerank 不重复。
-   [ ] MMR 优先使用 Rerank 相关性。
-   [ ] 中文相似度有专门测试。
-   [ ] Parent-Child 扩展不破坏引用和权限。

## 执行预算

-   [ ] 初始查询最多 4 个。
-   [ ] Agentic 补充最多 2 轮。
-   [ ] 每轮最多 1 个补充查询。
-   [ ] Agentic 总查询最多 6 个。
-   [ ] 并发有服务端硬限制。
-   [ ] 失败和重试不绕过预算。

## 安全和治理

-   [ ] ACL / Tenant / Scope 始终生效。
-   [ ] Effective Time、Lifecycle、Source Authority 保留。
-   [ ] Description Retrieval 不会因无权限候选占满 TopK
    而长期缺少有效候选。
-   [ ] 所有证据可回溯原始文档。
-   [ ] Agentic 升级不能绕过权限和 Source Policy。

## 评测

-   [ ] 单元测试通过。
-   [ ] 集成测试通过。
-   [ ] Retrieval Golden 回归通过。
-   [ ] Answer Eval 回归通过。
-   [ ] P50 / P95、LLM / Embedding / Rerank 调用量有对比数据。
-   [ ] 未达到的指标明确列出，不得虚报提升。

------------------------------------------------------------------------

# 第七部分：完成后的汇报格式

AI Coding Agent 完成后，必须按此格式汇报：

1.  **现状差异**：本文目标与当前代码哪些一致、哪些不同。
2.  **修改文件**：文件、修改内容、修改原因。
3.  **关键调用链**：Simple 单查询、Simple 多查询、Agentic
    初始检索、Agentic 补充检索、最终 Rerank / Evidence Gate。
4.  **测试结果**：命令、通过数、失败数、失败原因。
5.  **评测对比**：

  指标                       优化前   优化后   变化
  ------------------------ -------- -------- ------
  Recall@5                                   
  Recall@10                                  
  MRR@10                                     
  nDCG@10                                    
  P95                                        
  Rerank Calls / Request                     
  LLM Calls / Request                        

6.  **未完成和风险**：依赖条件、风险和下一步建议。

------------------------------------------------------------------------

# 最终设计原则

**Simple 负责固定计划的高效检索，Agentic
负责动态规划和证据缺口补充；两者共用同一套 Hybrid
Retrieval、Fusion、Context Building 和 Evidence Evaluation。**

不要继续堆叠检索模块。优先保证职责清晰、调用可控、证据可信、结果可评测。
