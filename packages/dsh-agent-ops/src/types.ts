export type JsonValue =
  | null
  | boolean
  | number
  | string
  | JsonValue[]
  | { [key: string]: JsonValue };

export type ProductionArtifactTarget = 'react-page' | 'nestjs-api';

export interface CodingTaskRequest {
  threadId: string;
  artifactId: string;
  instruction: string;
  requestId?: string;
  parentTaskId?: string;
  role: 'frontend' | 'backend' | 'qa';
  task: 'code' | 'verify';
}

export interface CodingTaskReviewRequest {
  threadId: string;
  taskId: string;
  decision: 'approved' | 'rejected';
  comment?: string;
  remediationTaskId?: string;
  reviewId?: string;
}
