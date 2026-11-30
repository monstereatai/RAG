export type JsonValue =
  | null
  | boolean
  | number
  | string
  | JsonValue[]
  | { [key: string]: JsonValue }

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
