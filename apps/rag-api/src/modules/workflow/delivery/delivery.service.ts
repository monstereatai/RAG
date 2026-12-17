import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  Optional,
  OnModuleDestroy,
  OnModuleInit,
  ServiceUnavailableException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { ProductionWorkflowService } from '../production-workflow.service';
import { ProductionWorkflowQueueService } from '../production-workflow-queue.service';
import { ProductionGitProviderService } from '../production-git-provider.service';
import { ProductionProjectWorkspaceService } from '../production-project-workspace.service';
import { LlmProvider } from '../../../providers/llm/llm.provider';
import { LangfuseProvider } from '../../../providers/observability/langfuse.provider';
import { DeliveryCiService } from './ci.service';
import { DeliveryCiCoordinator } from './ci-coordinator';
import { HttpDeliveryDeploymentProvider } from './deployment.service';
import { DeliveryDeploymentCoordinator } from './deployment-coordinator';
import {
  DeliveryAcceptanceCoordinator,
  buildAcceptanceItems,
} from './acceptance-coordinator';
import { DeliveryPullRequestCoordinator } from './pull-request-coordinator';
import { DeliveryPublicExtensions } from './delivery-public-extensions';
import {
  buildDeliveryPlanBundle,
  buildDeliveryWorkerOrder,
} from './planning-integration';
import type { CodingTask } from './coding-harness';
import { DeliveryStateStore } from './delivery-store';
import { WorkspaceCodingHarness } from './workspace-coding-harness';
import { deliveryBranchName } from './workspace-git';
import {
  DeliveryAttemptDispatcher,
  codingTaskFromRecord,
} from './delivery-attempt-dispatcher';
import { DeliveryAttemptExecutor } from './delivery-attempt-executor';
import type {
  DeliveryCandidate,
  DeliveryRecord,
  DeliverySpecApproval,
  DeliveryView,
} from './delivery.types';
import { buildChangeSpec, verifySpec } from './runtime';
import {
  MAX_ATTEMPTS,
  RESUME_READY_STATUSES,
  SPEC_REPLACE_STATUSES,
  appendEvent,
  asError,
  buildDeliveryView,
  buildInstruction,
  codingRoles,
  sha256,
  type Handoff,
  type LoadedContext,
} from './delivery.helpers';
import {
  ApproveChangeSpecDto,
  CancelDeliveryDto,
  ProposeChangeSpecDto,
  ReviewDeliveryCandidateDto,
  ReworkDeliveryDto,
  StartDeliveryCodingDto,
} from './production-delivery.dto';

interface ActiveAttempt {
  attemptId: string;
  task: CodingTask;
  controller: AbortController;
}

@Injectable()
export class ProductionDeliveryService
  extends DeliveryPublicExtensions
  implements OnModuleInit, OnModuleDestroy
{
  private readonly logger = new Logger(ProductionDeliveryService.name);
  private readonly active = new Map<string, ActiveAttempt>();
  private readonly attempts: DeliveryAttemptDispatcher;
  private readonly attemptExecutor: DeliveryAttemptExecutor;
  protected readonly ciFlow: DeliveryCiCoordinator;
  protected readonly deploymentFlow: DeliveryDeploymentCoordinator;
  protected readonly acceptanceFlow: DeliveryAcceptanceCoordinator;
  protected readonly pullRequestFlow: DeliveryPullRequestCoordinator;

  constructor(
    private readonly workflows: ProductionWorkflowService,
    protected readonly store: DeliveryStateStore,
    @Optional() private readonly harness?: WorkspaceCodingHarness,
    @Optional() private readonly queue?: ProductionWorkflowQueueService,
    @Optional() private readonly ci?: DeliveryCiService,
    @Optional()
    private readonly deploymentProvider?: HttpDeliveryDeploymentProvider,
    @Optional() private readonly gitProvider?: ProductionGitProviderService,
    @Optional() private readonly llm?: LlmProvider,
    @Optional() private readonly costEstimator?: LangfuseProvider,
    @Optional()
    protected readonly workspace?: ProductionProjectWorkspaceService,
  ) {
    super();
    this.attempts = new DeliveryAttemptDispatcher(
      this.store,
      this.queue,
      (record, task, controller, leaseId) =>
        this.runAttempt(record, task, controller, leaseId),
      this.logger,
    );
    this.ciFlow = new DeliveryCiCoordinator(this.store, this.ci, this.logger);
    this.attemptExecutor = new DeliveryAttemptExecutor(
      this.store,
      this.harness,
      this.ciFlow,
      this.llm,
      this.costEstimator,
      async (_record, task) => {
        // Worker 执行/恢复前重新校验执行人权限、handoff 版本与已批准 Spec 摘要。
        const loaded = await this.loadContext(
          task.threadId,
          task.ownerUserId,
          task.tenantId,
        );
        if (
          loaded.workflow.status !== 'completed' ||
          !loaded.handoff ||
          loaded.stale ||
          loaded.record?.spec.digest !== task.spec.digest
        ) {
          throw new ConflictException(
            '权限、交接包或 Spec 版本在执行前已失效，拒绝继续编码。',
          );
        }
      },
    );
    this.deploymentFlow = new DeliveryDeploymentCoordinator(
      this.store,
      this.deploymentProvider,
      this.logger,
    );
    this.acceptanceFlow = new DeliveryAcceptanceCoordinator(this.store);
    this.pullRequestFlow = new DeliveryPullRequestCoordinator(
      this.store,
      this.gitProvider,
    );
  }

  onModuleInit(): void {
    this.attempts.initialize();
  }

  onModuleDestroy(): void {
    this.attempts.shutdown();
  }

  async proposeSpec(
    threadId: string,
    dto: ProposeChangeSpecDto,
    actorUserId: string,
    tenantId?: string,
  ): Promise<DeliveryView> {
    const loaded = await this.loadContext(threadId, actorUserId, tenantId);
    this.requireApplicable(loaded);
    if (!loaded.handoff || loaded.workflow.status !== 'completed') {
      throw new ConflictException(
        loaded.handoffError || '工作流尚未完成全部岗位审核，暂不能生成 Spec。',
      );
    }
    let spec;
    try {
      spec = buildChangeSpec(loaded.handoff, {
        baseCommit: dto.baseCommit,
        acceptanceIds: dto.acceptanceIds,
        writePaths: dto.writePaths,
        requiredChecks: dto.requiredChecks,
        ...(dto.role ? { role: dto.role } : {}),
        source:
          dto.source.kind === 'repository'
            ? {
                kind: 'repository',
                provider: dto.source.provider!,
                repositoryId: dto.source.repositoryId!,
              }
            : {
                kind: 'artifact',
                artifactId: dto.source.artifactId!,
              },
      });
    } catch (error) {
      throw new BadRequestException(asError(error).message);
    }
    const targetRevision = loaded.handoff.context.revisionNumber;
    const targetDigest = loaded.handoff.contentHash;
    const now = new Date().toISOString();
    let planBundle: ReturnType<typeof buildDeliveryPlanBundle> | null = null;
    let planningError = '';
    try {
      planBundle = buildDeliveryPlanBundle(spec, loaded.handoff);
    } catch (error) {
      planningError = asError(error).message.slice(0, 2_000);
    }
    await this.store.mutate(threadId, (current) => {
      const currentStale =
        !current ||
        current.handoffDigest !== targetDigest ||
        current.revisionNumber !== targetRevision;
      if (
        current &&
        !currentStale &&
        !SPEC_REPLACE_STATUSES.includes(current.status)
      ) {
        throw new ConflictException(
          '当前交付正在执行或已验收，不能替换 Spec。',
        );
      }
      const owner = loaded.workflow.userId;
      return {
        version: 1,
        threadId,
        ownerUserId: owner,
        ...(loaded.workflow.tenantId
          ? { tenantId: loaded.workflow.tenantId }
          : {}),
        revisionNumber: targetRevision,
        handoffDigest: targetDigest,
        status: 'spec_pending',
        spec,
        specApproval: { status: 'pending' },
        attempt: { current: 0, max: MAX_ATTEMPTS },
        coding: null,
        candidate: null,
        candidates: current?.candidates ?? [],
        checks: [],
        checkDecision: null,
        checkBatchId: null,
        environment: null,
        review: null,
        rework: null,
        error: '',
        events: appendEvent(
          current?.events ?? [],
          'spec.proposed',
          {
            specDigest: spec.digest,
            revision: spec.revision,
            writePaths: spec.writePaths,
            requiredChecks: spec.requiredChecks,
            source: spec.source ?? null,
          },
          actorUserId,
        ),
        specHistory: [
          ...(current?.specHistory ?? []),
          ...(current?.spec && current.spec.digest !== spec.digest
            ? [{ spec: current.spec, supersededAt: now }]
            : []),
        ].slice(-10),
        plan: planBundle?.plan ?? null,
        planSchedule: planBundle?.schedule ?? null,
        planningError,
        workerOrder: null,
        workerOrders: [],
        failureTriages: [],
        createdAt: current?.createdAt ?? now,
        updatedAt: now,
      };
    });
    return this.get(threadId, actorUserId, tenantId);
  }

  async approveSpec(
    threadId: string,
    dto: ApproveChangeSpecDto,
    actorUserId: string,
    tenantId?: string,
  ): Promise<DeliveryView> {
    const loaded = await this.loadContext(threadId, actorUserId, tenantId);
    this.requireApplicable(loaded);
    if (loaded.stale) this.throwStale();
    const record = loaded.record;
    if (!record) throw new ConflictException('尚未提出 Change Spec。');
    if (record.spec.digest.toLowerCase() !== dto.digest.toLowerCase()) {
      throw new ConflictException('Spec 摘要已过期，请刷新后重新确认。');
    }
    const existing = record.specApproval;
    if (existing.status === dto.decision) {
      return this.get(threadId, actorUserId, tenantId);
    }
    if (existing.status !== 'pending') {
      throw new ConflictException('Spec 已经完成审批。');
    }
    if (record.status !== 'spec_pending') {
      throw new ConflictException(`当前状态不能审批 Spec：${record.status}`);
    }
    const comment = dto.comment?.trim() ?? '';
    const now = new Date().toISOString();
    const approval: DeliverySpecApproval = {
      status: dto.decision,
      actorUserId,
      decidedAt: now,
      ...(comment ? { comment } : {}),
    };
    await this.store.mutate(threadId, (current) => {
      if (
        !current ||
        current.spec.digest.toLowerCase() !== dto.digest.toLowerCase() ||
        current.status !== 'spec_pending'
      ) {
        throw new ConflictException('Spec 状态已变化，请刷新后重试。');
      }
      return {
        ...current,
        status: dto.decision === 'approved' ? 'spec_approved' : 'spec_rejected',
        specApproval: approval,
        error: dto.decision === 'rejected' ? 'Spec 已被人工驳回。' : '',
        events: appendEvent(
          current.events,
          dto.decision === 'approved' ? 'spec.approved' : 'spec.rejected',
          { specDigest: current.spec.digest, comment: comment || null },
          actorUserId,
        ),
      };
    });
    return this.get(threadId, actorUserId, tenantId);
  }

  async startCoding(
    threadId: string,
    dto: StartDeliveryCodingDto,
    actorUserId: string,
    tenantId?: string,
  ): Promise<DeliveryView> {
    return this.startAttempt(threadId, actorUserId, tenantId, {
      specDigest: dto.specDigest,
      requestId: dto.requestId,
    });
  }

  async rework(
    threadId: string,
    dto: ReworkDeliveryDto,
    actorUserId: string,
    tenantId?: string,
  ): Promise<DeliveryView> {
    const loaded = await this.loadContext(threadId, actorUserId, tenantId);
    this.requireApplicable(loaded);
    if (loaded.stale) this.throwStale();
    const record = loaded.record;
    if (!record || record.status !== 'rework_required') {
      throw new ConflictException('当前没有可返工的候选版本。');
    }
    return this.startAttempt(threadId, actorUserId, tenantId, {
      specDigest: record.spec.digest,
      feedback: dto.feedback?.trim() || record.rework?.reason,
      requestId: dto.requestId,
    });
  }

  async review(
    threadId: string,
    dto: ReviewDeliveryCandidateDto,
    actorUserId: string,
    tenantId?: string,
  ): Promise<DeliveryView> {
    const loaded = await this.loadContext(threadId, actorUserId, tenantId);
    this.requireApplicable(loaded);
    if (loaded.stale) this.throwStale();
    const record = loaded.record;
    if (!record) throw new ConflictException('交付状态不存在。');
    if (record.review) {
      if (
        record.review.candidateDigest.toLowerCase() ===
          dto.candidateDigest.toLowerCase() &&
        record.review.decision === dto.decision
      ) {
        return this.get(threadId, actorUserId, tenantId);
      }
      throw new ConflictException('该候选已经审核完成。');
    }
    if (record.status !== 'awaiting_review' || !record.candidate) {
      throw new ConflictException('当前没有等待人工审核的候选版本。');
    }
    if (
      record.candidate.digest.toLowerCase() !==
      dto.candidateDigest.toLowerCase()
    ) {
      throw new ConflictException('候选摘要已过期，请刷新后重试。');
    }
    if (dto.decision === 'rejected' && !dto.comment?.trim()) {
      throw new BadRequestException('驳回候选必须填写原因。');
    }
    const comment = dto.comment?.trim() ?? '';
    const reviewId =
      dto.reviewId ??
      sha256(`${record.candidate.digest}:${dto.decision}:${actorUserId}`);
    const now = new Date().toISOString();
    const review = {
      reviewId,
      candidateDigest: record.candidate.digest,
      decision: dto.decision,
      actorUserId,
      comment,
      reviewedAt: now,
    };
    await this.store.mutate(threadId, (current) => {
      if (current?.review) {
        if (
          current.review.candidateDigest.toLowerCase() ===
            dto.candidateDigest.toLowerCase() &&
          current.review.decision === dto.decision
        ) {
          return current;
        }
        throw new ConflictException('该候选已经审核完成。');
      }
      if (
        !current ||
        current.status !== 'awaiting_review' ||
        !current.candidate ||
        current.candidate.digest.toLowerCase() !==
          dto.candidateDigest.toLowerCase()
      ) {
        throw new ConflictException('候选状态已变化，请刷新后重试。');
      }
      const candidateStatus =
        dto.decision === 'approved' ? 'accepted' : 'rejected';
      const candidate = {
        ...current.candidate,
        status: candidateStatus,
      } as DeliveryCandidate;
      const remaining = current.attempt.current < current.attempt.max;
      const rejected = dto.decision === 'rejected';
      return {
        ...current,
        status:
          dto.decision === 'approved'
            ? 'accepted'
            : remaining
              ? 'rework_required'
              : 'blocked',
        candidate,
        ...(dto.decision === 'approved'
          ? {
              businessAcceptance: current.businessAcceptance
                ? {
                    ...current.businessAcceptance,
                    status: 'pending' as const,
                    updatedAt: now,
                  }
                : {
                    status: 'pending' as const,
                    items: buildAcceptanceItems(
                      current.spec,
                      candidate,
                      (current.ci?.reports ?? []).map((report) => ({
                        name: report.name,
                        evidenceId: report.evidenceId,
                        ...(report.acceptanceIds?.length
                          ? { acceptanceIds: report.acceptanceIds }
                          : {}),
                      })),
                      current.deployment ?? null,
                      reviewId,
                    ),
                  },
            }
          : {}),
        candidates: current.candidates.map((item) =>
          item.candidateId === candidate.candidateId
            ? { ...item, status: candidateStatus }
            : item,
        ),
        review,
        ...(rejected
          ? {
              rework: {
                round: current.attempt.current,
                maxRounds: current.attempt.max,
                reason: comment,
              },
            }
          : { rework: null }),
        error: rejected
          ? remaining
            ? `人工审核驳回：${comment}`
            : `人工审核驳回且已达到最大返工次数：${comment}`
          : '',
        events: appendEvent(
          current.events,
          dto.decision === 'approved' ? 'review.approved' : 'review.rejected',
          {
            reviewId,
            candidateDigest: candidate.digest,
            decision: dto.decision,
            comment,
          },
          actorUserId,
        ),
      };
    });
    return this.get(threadId, actorUserId, tenantId);
  }

  async pause(
    threadId: string,
    actorUserId: string,
    tenantId?: string,
  ): Promise<DeliveryView> {
    const loaded = await this.loadContext(threadId, actorUserId, tenantId);
    this.requireApplicable(loaded);
    if (loaded.stale) this.throwStale();
    const record = loaded.record;
    if (!record || record.status !== 'coding') {
      throw new ConflictException('当前没有正在执行的编码任务可以暂停。');
    }
    const active = this.active.get(threadId);
    if (active) {
      active.controller.abort();
      void this.harness?.cancel(active.task).catch(() => undefined);
    }
    this.attempts.abort(threadId, record.coding?.attemptId);
    await this.store.mutate(threadId, (current) => {
      if (!current) throw new ConflictException('交付状态不存在。');
      if (current.status !== 'coding') return current;
      return {
        ...current,
        status: 'paused',
        coding: current.coding
          ? {
              ...current.coding,
              status: 'paused',
              leaseExpiresAt: 0,
            }
          : null,
        events: appendEvent(
          current.events,
          'coding.paused',
          {
            attempt: current.attempt.current,
            attemptId: current.coding?.attemptId ?? null,
          },
          actorUserId,
        ),
      };
    });
    return this.get(threadId, actorUserId, tenantId);
  }

  async resume(
    threadId: string,
    actorUserId: string,
    tenantId?: string,
  ): Promise<DeliveryView> {
    const loaded = await this.loadContext(threadId, actorUserId, tenantId);
    this.requireApplicable(loaded);
    if (loaded.stale) this.throwStale();
    const record = loaded.record;
    if (!record || record.status !== 'paused' || !record.coding?.instruction) {
      throw new ConflictException('当前没有可继续的暂停任务。');
    }
    const attemptId = record.coding.attemptId;
    let resumed: DeliveryRecord | undefined;
    await this.store.mutate(threadId, (current) => {
      if (!current) throw new ConflictException('交付状态不存在。');
      if (
        current.status !== 'paused' ||
        current.coding?.attemptId !== attemptId
      ) {
        return current;
      }
      resumed = {
        ...current,
        status: 'coding',
        coding: {
          ...current.coding,
          status: 'queued',
          recoveryCount: (current.coding.recoveryCount ?? 0) + 1,
          leaseExpiresAt: 0,
          leaseId: undefined,
          leaseOwner: undefined,
        },
        events: appendEvent(
          current.events,
          'coding.resumed',
          {
            attempt: current.attempt.current,
            attemptId,
          },
          actorUserId,
        ),
      };
      return resumed;
    });
    if (!resumed || resumed.status !== 'coding') {
      throw new ConflictException('暂停任务状态已变化，请刷新后重试。');
    }
    const task = codingTaskFromRecord(resumed);
    if (!task) throw new ConflictException('暂停任务缺少输入上下文。');
    if (this.attempts.isQueueEnabled()) {
      try {
        const queued = await this.attempts.dispatch(resumed, task);
        if (!queued) this.launchAttempt(resumed, task);
      } catch (error) {
        await this.attempts.markDispatchFailure(
          threadId,
          attemptId,
          asError(error).message,
        );
        throw new ServiceUnavailableException('恢复任务入队失败，请稍后重试。');
      }
    } else {
      this.launchAttempt(resumed, task);
    }
    return this.get(threadId, actorUserId, tenantId);
  }

  async cancel(
    threadId: string,
    dto: CancelDeliveryDto,
    actorUserId: string,
    tenantId?: string,
  ): Promise<DeliveryView> {
    const loaded = await this.loadContext(threadId, actorUserId, tenantId);
    this.requireApplicable(loaded);
    const record = loaded.record;
    if (!record) return buildDeliveryView(loaded);
    if (record.status === 'accepted') {
      throw new ConflictException('已验收的交付不能取消。');
    }
    if (loaded.stale) this.throwStale();
    if (record.status === 'cancelled') return buildDeliveryView(loaded);
    const reason = dto.reason?.trim() ?? '';
    const active = this.active.get(threadId);
    if (
      active &&
      record.coding &&
      active.attemptId === record.coding.attemptId
    ) {
      active.controller.abort();
      void this.harness?.cancel(active.task).catch(() => undefined);
    }
    this.attempts.abort(threadId, record.coding?.attemptId);
    await this.store.mutate(threadId, (current) => {
      if (!current) return record;
      if (current.status === 'cancelled') return current;
      return {
        ...current,
        status: 'cancelled',
        coding: current.coding
          ? {
              ...current.coding,
              status: 'cancelled',
              completedAt: new Date().toISOString(),
            }
          : null,
        error: reason ? `已取消：${reason}` : '已取消。',
        events: appendEvent(
          current.events,
          'delivery.cancelled',
          { reason: reason || null, attempt: current.attempt.current },
          actorUserId,
        ),
      };
    });
    return this.get(threadId, actorUserId, tenantId);
  }

  private async startAttempt(
    threadId: string,
    actorUserId: string,
    tenantId: string | undefined,
    input: { specDigest: string; requestId?: string; feedback?: string },
  ): Promise<DeliveryView> {
    const loaded = await this.loadContext(threadId, actorUserId, tenantId);
    this.requireApplicable(loaded);
    if (loaded.stale) this.throwStale();
    if (!loaded.handoff || loaded.workflow.status !== 'completed') {
      throw new ConflictException('工作流尚未完成全部岗位审核，不能启动编码。');
    }
    const record = loaded.record;
    if (!record) throw new ConflictException('请先提出并批准 Change Spec。');
    if (record.spec.digest.toLowerCase() !== input.specDigest.toLowerCase()) {
      throw new ConflictException('Spec 摘要已过期，请刷新后重新确认。');
    }
    const requestHash = sha256(
      `${input.specDigest.toLowerCase()}|${input.feedback ?? ''}`,
    );
    if (input.requestId && record.lastStartRequestId === input.requestId) {
      if (
        record.lastStartRequestHash &&
        record.lastStartRequestHash !== requestHash
      ) {
        throw new ConflictException('requestId 已被不同的执行参数使用。');
      }
      return this.get(threadId, actorUserId, tenantId);
    }
    if (record.status === 'coding') {
      return this.get(threadId, actorUserId, tenantId);
    }
    if (!record.specApproval || record.specApproval.status !== 'approved') {
      throw new ConflictException('Change Spec 尚未通过审批，不能启动编码。');
    }
    if (!RESUME_READY_STATUSES.includes(record.status)) {
      throw new ConflictException(`当前状态不能启动编码：${record.status}`);
    }
    if (record.attempt.current >= record.attempt.max) {
      throw new ConflictException('已达到最大自动执行次数，请人工处理。');
    }
    if (
      record.handoffDigest !== loaded.handoff.contentHash ||
      record.revisionNumber !== loaded.handoff.context.revisionNumber
    ) {
      throw new ConflictException('工作流交付物已更新，请重新提出 Spec。');
    }
    if (!this.harness) {
      throw new ServiceUnavailableException('数字工程师编码执行器未配置。');
    }
    const spec = record.spec;
    if (!verifySpec(spec)) {
      throw new ConflictException('已批准的 Change Spec 摘要无效。');
    }
    if (!spec.responsibilities.length) {
      throw new ConflictException('Spec 没有可执行的数字工程师岗位。');
    }
    const role = spec.executorRole ?? spec.responsibilities[0];
    if (!spec.responsibilities.includes(role)) {
      throw new ConflictException('Spec 执行岗位不在已批准范围内。');
    }
    const attempt = record.attempt.current + 1;
    const attemptId = randomUUID();
    const taskId = randomUUID();
    const runId = randomUUID();
    const instruction = buildInstruction(
      loaded.handoff,
      spec,
      role,
      input.feedback ?? '',
    );
    const task: CodingTask = {
      runId,
      taskId,
      threadId,
      ownerUserId: loaded.workflow.userId,
      ...(loaded.workflow.tenantId
        ? { tenantId: loaded.workflow.tenantId }
        : {}),
      role,
      attempt,
      branchName: deliveryBranchName(threadId, attempt),
      spec,
      workspaceId: `delivery:${threadId}:${attempt}`,
      leaseId: attemptId,
      allowedTools: ['workspace_agent_command'],
      artifactIds: spec.sources
        .map((source) => source.artifactId)
        .filter((id): id is string => Boolean(id)),
      instruction,
      ...(input.feedback ? { feedback: input.feedback } : {}),
    };
    let workerBundle: ReturnType<typeof buildDeliveryWorkerOrder> | null = null;
    try {
      workerBundle = buildDeliveryWorkerOrder({
        spec,
        taskId,
        runId,
        role,
        objective: instruction,
        ...(process.env.DEEPSEEK_MODEL || process.env.LLM_PROVIDER
          ? { model: process.env.DEEPSEEK_MODEL || process.env.LLM_PROVIDER }
          : {}),
        allowedTools: ['workspace_agent_command'],
      });
    } catch {
      workerBundle = null;
    }
    const now = new Date().toISOString();
    let started = false;
    const useQueue = this.attempts.isQueueEnabled();
    const updated = await this.store.mutate(threadId, (current) => {
      if (!current) throw new ConflictException('交付状态不存在。');
      if (
        current.handoffDigest !== loaded.handoff!.contentHash ||
        current.revisionNumber !== loaded.handoff!.context.revisionNumber
      ) {
        throw new ConflictException('工作流交付物已更新，请重新提出 Spec。');
      }
      if (current.status === 'coding') return current;
      if (input.requestId && current.lastStartRequestId === input.requestId) {
        if (
          current.lastStartRequestHash &&
          current.lastStartRequestHash !== requestHash
        ) {
          throw new ConflictException('requestId 已被不同的执行参数使用。');
        }
        return current;
      }
      if (!RESUME_READY_STATUSES.includes(current.status)) {
        throw new ConflictException(`当前状态不能启动编码：${current.status}`);
      }
      if (current.attempt.current >= current.attempt.max) {
        throw new ConflictException('已达到最大自动执行次数，请人工处理。');
      }
      if (current.spec.digest !== spec.digest) {
        throw new ConflictException('Spec 已变化，请刷新后重新确认。');
      }
      started = true;
      const superseded = current.candidate
        ? current.candidates.map((candidate) =>
            candidate.candidateId === current.candidate!.candidateId
              ? candidate.status === 'pending_review' ||
                candidate.status === 'accepted'
                ? { ...candidate, status: 'superseded' as const }
                : candidate
              : candidate,
          )
        : current.candidates;
      return {
        ...current,
        status: 'coding' as const,
        attempt: { ...current.attempt, current: attempt },
        coding: {
          attemptId,
          taskId,
          runId,
          role,
          status: useQueue ? ('queued' as const) : ('running' as const),
          dispatchMode: useQueue ? ('queue' as const) : ('inline' as const),
          instruction,
          ...(input.feedback ? { feedback: input.feedback } : {}),
          startedAt: now,
        },
        candidate: null,
        candidates: superseded,
        checks: [],
        ci: null,
        workerOrder: workerBundle?.order ?? null,
        supervisor: null,
        workerOrders: [
          ...(current.workerOrders ?? []),
          ...(workerBundle ? [workerBundle.order] : []),
        ].slice(-20),
        deployment: current.deployment
          ? { ...current.deployment, status: 'stale' as const }
          : null,
        deployments: (current.deployments ?? []).map((deployment) =>
          deployment.deploymentId === current.deployment?.deploymentId
            ? { ...deployment, status: 'stale' as const }
            : deployment,
        ),
        pullRequest: null,
        checkDecision: null,
        checkBatchId: null,
        environment: null,
        review: null,
        rework: null,
        error: '',
        lastStartRequestId: input.requestId ?? current.lastStartRequestId,
        lastStartRequestHash: input.requestId
          ? requestHash
          : current.lastStartRequestHash,
        events: appendEvent(
          current.events,
          'coding.started',
          {
            attempt,
            role,
            taskId,
            runId,
            specDigest: spec.digest,
            feedback: input.feedback || null,
          },
          actorUserId,
        ),
      };
    });
    if (started && updated.coding?.attemptId === attemptId) {
      if (useQueue) {
        try {
          const queued = await this.attempts.dispatch(updated, task);
          if (!queued) {
            if (this.queue?.isRequired()) {
              await this.attempts.markDispatchFailure(
                threadId,
                attemptId,
                '生产工作流队列未接受交付任务。',
              );
              throw new ServiceUnavailableException(
                '编码任务未能进入持久队列，请稍后重试。',
              );
            }
            this.launchAttempt(updated, task);
          }
        } catch (error) {
          await this.attempts.markDispatchFailure(
            threadId,
            attemptId,
            asError(error).message,
          );
          if (error instanceof ServiceUnavailableException) throw error;
          throw new ServiceUnavailableException(
            '编码任务入队失败，交付状态已标记为阻塞，请稍后重试。',
          );
        }
      } else {
        this.launchAttempt(updated, task);
      }
    }
    return this.get(threadId, actorUserId, tenantId);
  }

  private launchAttempt(record: DeliveryRecord, task: CodingTask) {
    if (!record.coding) return;
    const controller = new AbortController();
    this.active.set(task.threadId, {
      attemptId: record.coding.attemptId,
      task,
      controller,
    });
    void this.runAttempt(record, task, controller).catch((error) => {
      this.logger.error(
        `delivery ${task.threadId} attempt ${task.attempt} crashed: ${
          asError(error).message
        }`,
      );
    });
  }

  private async runAttempt(
    initialRecord: DeliveryRecord,
    task: CodingTask,
    controller: AbortController,
    expectedLeaseId?: string,
  ) {
    const attemptId = initialRecord.coding?.attemptId;
    if (!attemptId) return;
    try {
      await this.attemptExecutor.execute(
        initialRecord,
        task,
        controller,
        expectedLeaseId,
      );
    } finally {
      const active = this.active.get(task.threadId);
      if (active?.attemptId === attemptId) this.active.delete(task.threadId);
    }
  }

  protected async loadContext(
    threadId: string,
    actorUserId: string,
    tenantId?: string,
  ): Promise<LoadedContext> {
    const workflow = await this.workflows.status(
      threadId,
      actorUserId,
      tenantId,
    );
    const coding = codingRoles(workflow.selectedRoles);
    let handoff: Handoff | null = null;
    let handoffError = '';
    if (workflow.status === 'completed' && coding.length) {
      try {
        handoff = await this.workflows.handoffManifest(
          threadId,
          actorUserId,
          tenantId,
        );
      } catch (error) {
        handoffError = asError(error).message;
      }
    }
    const record = await this.store.get(threadId);
    const stale = Boolean(
      record &&
      (!handoff ||
        record.handoffDigest !== handoff.contentHash ||
        record.revisionNumber !== handoff.context.revisionNumber),
    );
    return {
      workflow,
      codingRoles: coding,
      handoff,
      handoffError,
      record,
      stale,
    };
  }
}
