import type { ChangeSpec } from './runtime';

export interface CodingTask {
  runId: string;
  taskId: string;
  threadId: string;
  ownerUserId: string;
  tenantId?: string;
  role: 'frontend' | 'backend';
  attempt: number;
  /** 本次 attempt 的固定任务分支；由服务端生成，不接受浏览器透传。 */
  branchName?: string;
  spec: ChangeSpec;
  workspaceId: string;
  leaseId: string;
  allowedTools: string[];
  artifactIds: string[];
  /** 服务端从已审核交接物和已批准 Spec 生成，不接受浏览器直接透传。 */
  instruction: string;
  feedback?: string;
}

export interface CodingCheckResult {
  name: string;
  status: 'passed' | 'failed' | 'skipped' | 'infra_error';
  command?: string | null;
  exitCode?: number | null;
  output?: string;
}

export interface CodingResult {
  taskId: string;
  specDigest: string;
  /** 工作区内容摘要；没有 Git commit 时作为可重放的候选版本。 */
  revision: string;
  commit?: string;
  branch?: string;
  baseCommit?: string;
  changedPaths: string[];
  selfCheckReports: string[];
  checks?: CodingCheckResult[];
}

export interface CodingHarness {
  execute(task: CodingTask, signal: AbortSignal): Promise<CodingResult>;
  cancel?(task: CodingTask): Promise<void>;
}
