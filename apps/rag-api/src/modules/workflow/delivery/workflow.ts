import type { CodingHarness, CodingResult, CodingTask } from './coding-harness';
import type { ProductionWorkflowStateType } from '../production-workflow.state';
import { planChanges } from './scheduler';
import { isPathWithinScope, verifySpec, type ChangeSpec } from './runtime';

export interface Candidate {
  digest: string;
  specDigest: string;
  /** 候选内容摘要（Git commit 或隔离工作区文件清单 SHA-256）。 */
  revision: string;
  commit?: string;
  environment: string;
  checkBatchId: string;
}

export interface CheckReport {
  reportId?: string;
  candidateDigest: string;
  checkBatchId: string;
  environment: string;
  name: string;
  status: 'passed' | 'failed' | 'skipped' | 'infra_error';
  evidenceId: string;
}

// 汇总服务端生成或后续独立 CI 适配器回传的报告，返回下一步建议，不执行合并或部署。
export function assessCandidate(
  spec: ChangeSpec,
  candidate: Candidate,
  reports: CheckReport[],
  requiredChecks: readonly string[] = spec.requiredChecks,
) {
  if (
    !verifySpec(spec) ||
    spec.digest !== candidate.specDigest ||
    !candidate.digest ||
    !candidate.revision ||
    (candidate.commit !== undefined && !candidate.commit.trim()) ||
    !candidate.environment ||
    !candidate.checkBatchId ||
    !requiredChecks.length ||
    new Set(requiredChecks).size !== requiredChecks.length
  )
    return 'blocked';
  const current = reports.filter(
    (r) =>
      r.candidateDigest === candidate.digest &&
      r.checkBatchId === candidate.checkBatchId &&
      r.environment === candidate.environment,
  );
  const statuses = new Set<CheckReport['status']>();
  for (const name of requiredChecks) {
    const matches = current.filter((r) => r.name === name);
    if (!name.trim() || matches.length !== 1 || !matches[0].evidenceId.trim())
      return 'incomplete';
    statuses.add(matches[0].status);
  }
  if (statuses.has('skipped')) return 'incomplete';
  if (statuses.has('infra_error')) return 'recover_environment';
  if (statuses.has('failed')) return 'triage';
  return statuses.size === 1 && statuses.has('passed')
    ? 'awaiting_review'
    : 'blocked';
}

export type CandidateDecision = ReturnType<typeof assessCandidate>;

// 每次按当前检查点投影，追加需求和驳回重做不会沿用旧候选。
export function deliveryView(
  state: Pick<
    ProductionWorkflowStateType,
    'threadId' | 'revisionNumber' | 'selectedRoles' | 'status'
  >,
) {
  const plan = planChanges(
    state.threadId,
    state.revisionNumber,
    state.selectedRoles,
  );
  return {
    ...plan,
    stages: plan.changes.length
      ? [
          'requirements',
          'spec',
          'isolated_coding',
          'self_check',
          'candidate',
          'checks',
          'review',
          'test_deploy',
          'acceptance',
        ]
      : ['role_artifacts'],
    codeDeliveryStatus: !plan.changes.length
      ? 'not_applicable'
      : state.status === 'completed'
        ? 'awaiting_spec'
        : 'not_started',
  };
}

// 独立检查适配器负责锁定候选和登记检查批次，报告再交给 assessCandidate。
export interface CandidateRegistry {
  register(
    task: CodingTask,
    result: CodingResult,
    signal: AbortSignal,
  ): Promise<Candidate>;
}

export function assertValidCodingResult(
  task: CodingTask,
  result: CodingResult,
) {
  const spec = task.spec;
  if (
    !verifySpec(spec) ||
    !spec.responsibilities.includes(task.role) ||
    result.taskId !== task.taskId ||
    result.specDigest !== spec.digest ||
    !(result.revision || result.commit) ||
    !result.selfCheckReports.length ||
    !result.changedPaths.length ||
    new Set(result.changedPaths).size > 100 ||
    result.changedPaths.some(
      (path) => !isPathWithinScope(path, spec.writePaths),
    )
  ) {
    throw new Error('Invalid coding handoff');
  }
}

// 由 Worker 在租约与 Spec 审批校验后调用。首期单提交即候选。
export async function runCodingChange(
  plan: ReturnType<typeof planChanges>,
  task: CodingTask,
  harness: CodingHarness,
  registry: CandidateRegistry,
  signal: AbortSignal,
) {
  const [change] = plan.changes;
  const { spec } = task;
  if (
    plan.changes.length !== 1 ||
    change.changeId !== spec.changeId ||
    change.revision !== spec.revision ||
    !verifySpec(spec) ||
    !spec.baseCommit ||
    !spec.acceptanceIds.length ||
    !spec.writePaths.length ||
    !spec.requiredChecks.length
  ) {
    throw new Error('Missing or stale change specification');
  }
  signal.throwIfAborted();
  const result = await harness.execute(task, signal);
  signal.throwIfAborted();
  assertValidCodingResult(task, result);
  const candidate = await registry.register(task, result, signal);
  if (
    candidate.specDigest !== spec.digest ||
    candidate.revision !== (result.revision || result.commit) ||
    (result.commit !== undefined && candidate.commit !== result.commit) ||
    !candidate.digest ||
    !candidate.environment ||
    !candidate.checkBatchId
  ) {
    throw new Error('Candidate does not match coding handoff');
  }
  return candidate;
}
