# H02 Coding Agent 工作区（复用盘点）

| 能力 | 现有入口 |
| --- | --- |
| ProductionCodingTask | `apps/rag-api` coding task / agent-ops workspace APIs |
| Workspace service | `admin-web/.../workspace-service.ts` |
| 项目入口 | workflow-detail / project sandbox 验证章节 |

H02.01–H02.05：复用既有 ProductionCodingTask + workspace，不新建并行工作区；定向回归沿用既有 coding/workspace specs。
