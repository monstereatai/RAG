export type JsonValue =
  | null
  | boolean
  | number
  | string
  | JsonValue[]
  | { [key: string]: JsonValue }

/** Client-safe frames emitted by the Host while following group messages. */
export type CollaborationMessageStreamFrame =
  | { type: 'open' }
  | { type: 'messages'; page: JsonValue }
  | { type: 'closed' }

/** A human mention keeps the existing envelope; Agent mentions use a typed target and visible label. */
export type CollaborationMessageMention =
  | { userId: string; start: number; end: number; kind?: 'human' }
  | { kind: 'agent'; agentId: string; agentVersion?: number; label: string; start: number; end: number }

/** Mentions submitted by Desktop; the server alone assigns the immutable version snapshot. */
export type CollaborationMessageMentionInput =
  | { userId: string; start: number; end: number; kind?: 'human' }
  | { kind: 'agent'; agentId: string; label: string; start: number; end: number }

/** A role supported by a production workflow. */
export type ProductionRole = 'product' | 'design' | 'frontend' | 'backend' | 'qa' | 'operations'

/** A generated project package that can back a desktop Coding or QA task. */
export type ProductionArtifactTarget = 'vue-page' | 'react-page' | 'vue-dashboard' | 'react-dashboard' | 'nestjs-api'

/** Input accepted by the desktop workflow creation action. */
export interface StartProductionWorkflowRequest {
  projectId: string
  brief: string
  roles: ProductionRole[]
  requestId?: string
}

export interface CodingTaskRequest {
  threadId: string
  artifactId: string
  instruction: string
  requestId?: string
  parentTaskId?: string
  role: 'frontend' | 'backend' | 'qa'
  task: 'code' | 'verify'
}

export interface CodingTaskReviewRequest {
  threadId: string
  taskId: string
  decision: 'approved' | 'rejected'
  comment?: string
  remediationTaskId?: string
  reviewId?: string
}
