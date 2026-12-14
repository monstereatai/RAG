/** Host bridge and package metadata for the built-in production task workspace. */

import type { Context } from '@deepseek-ai/cordis'
import Schema from '@deepseek-ai/schemastery'
import type {} from '@deepseek-ai/dsh-credentials'
import { AgentOpsRemoteService } from './agent-ops-remote.ts'
import type { Config as AgentOpsConfig } from './agent-ops-config.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** Host bridge to the RAG production workflow API. */
    ragAgentOps: AgentOpsRemoteService
  }
}

export const name = '@deepseek-ai/dsh-client-ui-production-workflow'
export const inject = ['credentials', 'typert', 'profileContext'] as const
export const Config = Schema.object({
  apiBaseUrl: Schema.string().default('http://localhost:3001/api'),
  collaborationApiBaseUrl: Schema.string().default('http://localhost:3000/api/v1'),
  accessTokenRef: Schema.string().default('WORKBUDDY_ADMIN_ACCESS_TOKEN'),
  refreshTokenRef: Schema.string().default('WORKBUDDY_ADMIN_REFRESH_TOKEN'),
  developmentUsernameRef: Schema.string().default('WORKBUDDY_ADMIN_DEV_USERNAME'),
  developmentPasswordRef: Schema.string().default('WORKBUDDY_ADMIN_DEV_PASSWORD'),
  timeoutMs: Schema.natural().min(1).default(15_000),
  workflowStartTimeoutMs: Schema.natural().min(1).default(70_000),
})

export type { CodingTaskRequest, CodingTaskReviewRequest, JsonValue } from './types.ts'

/** Mount the credential-backed Admin API bridge in the Host process. */
export function apply(ctx: Context, config: AgentOpsConfig): void {
  ctx.plugin(AgentOpsRemoteService, config)
}
