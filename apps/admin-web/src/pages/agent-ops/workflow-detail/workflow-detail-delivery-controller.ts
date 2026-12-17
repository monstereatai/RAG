import React from 'react';
import type { ProductionWorkflow } from '../service';
import {
  approveProductionWorkflowDeliverySpec,
  archiveProductionWorkflowDelivery,
  cancelProductionWorkflowDeliveryCoding,
  createProductionWorkflowDeliveryPullRequest,
  type DeliveryObservabilityView,
  type DeliverySpecInput,
  type DeliveryView,
  decideProductionWorkflowDeliveryAcceptance,
  deployProductionWorkflowDelivery,
  getDeliveryObservability,
  getProductionWorkflowDelivery,
  getProductionWorkflowDeliveryMergeCheck,
  pauseProductionWorkflowDeliveryCoding,
  proposeProductionWorkflowDeliverySpec,
  reconcileProductionWorkflowDeliveryDeployment,
  refreshProductionWorkflowDeliveryPullRequest,
  resumeProductionWorkflowDeliveryCoding,
  retryProductionWorkflowDeliveryCi,
  reviewProductionWorkflowDelivery,
  reworkProductionWorkflowDelivery,
  rollbackProductionWorkflowDeliveryDeployment,
  startProductionWorkflowDeliveryCoding,
} from './workflow-detail-delivery-service';

export const DELIVERY_POLL_INTERVAL_MS = 2000;
export const DELIVERY_POLL_RETRY_MS = 3000;

export type DeliveryActionName =
  | 'proposeSpec'
  | 'approveSpec'
  | 'startCoding'
  | 'cancel'
  | 'pause'
  | 'resume'
  | 'retryCi'
  | 'review'
  | 'rework'
  | 'deploy'
  | 'reconcileDeployment'
  | 'rollbackDeployment'
  | 'decideAcceptance'
  | 'archive'
  | 'createPullRequest'
  | 'refreshPullRequest';

export function workflowUsesDigitalDelivery(
  workflow: ProductionWorkflow | null | undefined,
) {
  if (workflow?.status !== 'completed') return false;
  const roles = Array.isArray(workflow.selectedRoles)
    ? workflow.selectedRoles
    : [];
  return roles.includes('frontend') || roles.includes('backend');
}

/** 编码、独立 CI 与测试部署进行中时自动轮询；终态不再轮询。 */
export function deliveryNeedsPolling(view: DeliveryView | null | undefined) {
  if (!view) return false;
  if (view.status === 'coding' || view.status === 'ci_pending') return true;
  return (
    view.deployment?.status === 'pending' ||
    view.deployment?.status === 'deploying'
  );
}

export function deliveryErrorMessage(error: unknown, fallback: string) {
  if (error && typeof error === 'object') {
    const candidate = error as {
      response?: { data?: { message?: unknown; error?: unknown } };
      info?: { errorMessage?: unknown };
      message?: unknown;
    };
    const detail =
      candidate.response?.data?.message ??
      candidate.response?.data?.error ??
      candidate.info?.errorMessage ??
      candidate.message;
    if (Array.isArray(detail)) {
      const text = detail
        .filter((item): item is string => typeof item === 'string')
        .join('；');
      if (text.trim()) return text.trim();
    }
    if (typeof detail === 'string' && detail.trim()) return detail.trim();
  }
  return fallback;
}

export function useWorkflowDeliveryController(
  workflow: ProductionWorkflow | null,
) {
  const threadId = workflow?.threadId ?? '';
  const enabled = workflowUsesDigitalDelivery(workflow);

  const [delivery, setDelivery] = React.useState<DeliveryView | null>(null);
  const [loading, setLoading] = React.useState(false);
  const [loadError, setLoadError] = React.useState('');
  const [actionBusy, setActionBusy] = React.useState(false);
  const [busyAction, setBusyAction] = React.useState<DeliveryActionName | null>(
    null,
  );
  const [busyTarget, setBusyTarget] = React.useState('');
  const [actionError, setActionError] = React.useState('');
  const [pollError, setPollError] = React.useState('');
  const [mergeCheckBusy, setMergeCheckBusy] = React.useState(false);
  const [mergeCheckError, setMergeCheckError] = React.useState('');
  const [observability, setObservability] =
    React.useState<DeliveryObservabilityView | null>(null);
  const [observabilityLoading, setObservabilityLoading] = React.useState(false);
  const [observabilityError, setObservabilityError] = React.useState('');

  const threadIdRef = React.useRef(threadId);
  threadIdRef.current = threadId;
  const mountedRef = React.useRef(true);
  const actionBusyRef = React.useRef(false);
  const mergeCheckBusyRef = React.useRef(false);
  const observabilityBusyRef = React.useRef(false);
  const observabilitySeqRef = React.useRef(0);
  const actionEpochRef = React.useRef(0);
  const refreshSeqRef = React.useRef(0);
  const startRequestIds = React.useRef(new Map<string, string>());
  const reviewRequestIds = React.useRef(new Map<string, string>());
  const deployRequestIds = React.useRef(new Map<string, string>());

  React.useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const loadObservability = async (): Promise<boolean> => {
    if (!enabled || !threadId || observabilityBusyRef.current) return false;
    observabilityBusyRef.current = true;
    const seq = ++observabilitySeqRef.current;
    setObservabilityLoading(true);
    setObservabilityError('');
    try {
      const view = await getDeliveryObservability(threadId);
      if (
        seq !== observabilitySeqRef.current ||
        threadIdRef.current !== threadId ||
        !mountedRef.current
      )
        return false;
      setObservability(view);
      return true;
    } catch (error) {
      if (
        seq !== observabilitySeqRef.current ||
        threadIdRef.current !== threadId ||
        !mountedRef.current
      )
        return false;
      // 加载失败时清空旧的统计，避免页面上仍显示上一次的“成功”数据。
      setObservability(null);
      setObservabilityError(
        deliveryErrorMessage(error, '只读 trace / 回放加载失败'),
      );
      return false;
    } finally {
      if (seq === observabilitySeqRef.current) {
        observabilityBusyRef.current = false;
        if (mountedRef.current) setObservabilityLoading(false);
      }
    }
  };

  React.useEffect(() => {
    if (!enabled || !threadId) {
      refreshSeqRef.current += 1;
      observabilitySeqRef.current += 1;
      observabilityBusyRef.current = false;
      setDelivery(null);
      setLoading(false);
      setLoadError('');
      setActionError('');
      setPollError('');
      setMergeCheckError('');
      setObservability(null);
      setObservabilityLoading(false);
      setObservabilityError('');
      return;
    }
    let active = true;
    observabilitySeqRef.current += 1;
    observabilityBusyRef.current = false;
    setDelivery(null);
    setLoading(true);
    setLoadError('');
    setActionError('');
    setPollError('');
    setMergeCheckError('');
    setObservability(null);
    setObservabilityLoading(false);
    setObservabilityError('');
    void getProductionWorkflowDelivery(threadId)
      .then((view) => {
        if (!active) return;
        setDelivery(view);
        setLoading(false);
      })
      .catch((error) => {
        if (!active) return;
        setDelivery(null);
        setLoading(false);
        setLoadError(deliveryErrorMessage(error, '数字工程师交付状态加载失败'));
      });
    return () => {
      active = false;
    };
  }, [enabled, threadId]);

  React.useEffect(() => {
    if (!enabled || !threadId || !delivery?.createdAt) return;
    void loadObservability();
  }, [enabled, threadId, delivery?.createdAt]);

  React.useEffect(() => {
    if (!enabled || !deliveryNeedsPolling(delivery)) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const poll = async () => {
      if (!active) return;
      const epoch = actionEpochRef.current;
      try {
        const view = await getProductionWorkflowDelivery(threadId);
        if (
          !active ||
          epoch !== actionEpochRef.current ||
          threadIdRef.current !== threadId
        )
          return;
        setDelivery(view);
        setPollError('');
        if (deliveryNeedsPolling(view)) {
          timer = setTimeout(() => {
            void poll();
          }, DELIVERY_POLL_INTERVAL_MS);
        }
      } catch (error) {
        if (!active || epoch !== actionEpochRef.current) return;
        setPollError(
          deliveryErrorMessage(error, '交付状态暂时无法刷新，页面会继续重试'),
        );
        timer = setTimeout(() => {
          void poll();
        }, DELIVERY_POLL_RETRY_MS);
      }
    };

    timer = setTimeout(() => {
      void poll();
    }, DELIVERY_POLL_INTERVAL_MS);
    return () => {
      active = false;
      if (timer) clearTimeout(timer);
    };
  }, [enabled, threadId, delivery?.status, delivery?.deployment?.status]);

  const refreshDelivery = async () => {
    if (!enabled || !threadId) return;
    const seq = ++refreshSeqRef.current;
    setLoading(true);
    setLoadError('');
    setActionError('');
    setMergeCheckError('');
    try {
      const view = await getProductionWorkflowDelivery(threadId);
      if (
        seq !== refreshSeqRef.current ||
        threadIdRef.current !== threadId ||
        !mountedRef.current
      )
        return;
      setDelivery(view);
      setPollError('');
      if (view.createdAt) await loadObservability();
    } catch (error) {
      if (seq !== refreshSeqRef.current || !mountedRef.current) return;
      setLoadError(deliveryErrorMessage(error, '数字工程师交付状态加载失败'));
    } finally {
      if (seq === refreshSeqRef.current && mountedRef.current) {
        setLoading(false);
      }
    }
  };

  const runDeliveryAction = async (
    call: () => Promise<DeliveryView>,
    action: DeliveryActionName,
    target = '',
  ): Promise<boolean> => {
    if (!threadId || actionBusyRef.current) return false;
    actionBusyRef.current = true;
    setActionBusy(true);
    setBusyAction(action);
    setBusyTarget(target);
    setActionError('');
    try {
      const view = await call();
      if (!mountedRef.current || threadIdRef.current !== threadId) return false;
      actionEpochRef.current += 1;
      setDelivery(view);
      setPollError('');
      setLoadError('');
      setMergeCheckError('');
      return true;
    } catch (error) {
      if (mountedRef.current) {
        setActionError(deliveryErrorMessage(error, '操作失败，请刷新后重试'));
      }
      return false;
    } finally {
      actionBusyRef.current = false;
      if (mountedRef.current) {
        setActionBusy(false);
        setBusyAction(null);
        setBusyTarget('');
      }
    }
  };

  const proposeSpec = async (input: DeliverySpecInput) => {
    if (!threadId) return false;
    return runDeliveryAction(
      () => proposeProductionWorkflowDeliverySpec(threadId, input),
      'proposeSpec',
    );
  };

  const approveSpec = async (
    decision: 'approved' | 'rejected',
    comment?: string,
  ) => {
    const digest = delivery?.spec?.digest;
    if (!digest) {
      setActionError('当前没有可审批的 Change Spec');
      return false;
    }
    const normalized = comment?.trim();
    return runDeliveryAction(
      () =>
        approveProductionWorkflowDeliverySpec(threadId, {
          digest,
          decision,
          ...(normalized ? { comment: normalized } : {}),
        }),
      'approveSpec',
    );
  };

  const startCoding = async () => {
    const specDigest = delivery?.spec?.digest;
    if (!specDigest) {
      setActionError('当前没有已批准的 Change Spec');
      return false;
    }
    const requestKey = `${threadId}:${specDigest}`;
    const requestId =
      startRequestIds.current.get(requestKey) ?? crypto.randomUUID();
    startRequestIds.current.set(requestKey, requestId);
    const ok = await runDeliveryAction(
      () =>
        startProductionWorkflowDeliveryCoding(threadId, {
          specDigest,
          requestId,
        }),
      'startCoding',
    );
    if (ok) startRequestIds.current.delete(requestKey);
    return ok;
  };

  const cancelDelivery = async (reason?: string) => {
    const normalized = reason?.trim();
    return runDeliveryAction(
      () =>
        cancelProductionWorkflowDeliveryCoding(threadId, {
          ...(normalized ? { reason: normalized } : {}),
        }),
      'cancel',
    );
  };

  const pauseCoding = async () => {
    if (!threadId) return false;
    if (
      !delivery?.allowedActions?.pause ||
      delivery.status !== 'coding' ||
      delivery.stale
    ) {
      setActionError('当前状态不允许暂停隔离编码');
      return false;
    }
    return runDeliveryAction(
      () => pauseProductionWorkflowDeliveryCoding(threadId),
      'pause',
    );
  };

  const resumeCoding = async () => {
    if (!threadId) return false;
    if (
      !delivery?.allowedActions?.resume ||
      delivery.status !== 'paused' ||
      delivery.stale
    ) {
      setActionError('当前状态不允许继续隔离编码');
      return false;
    }
    return runDeliveryAction(
      () => resumeProductionWorkflowDeliveryCoding(threadId),
      'resume',
    );
  };

  const retryCi = async () => {
    if (!threadId) return false;
    if (!delivery?.allowedActions?.retryCi || delivery.stale) {
      setActionError('当前状态不允许局部重试独立 CI');
      return false;
    }
    return runDeliveryAction(
      () => retryProductionWorkflowDeliveryCi(threadId),
      'retryCi',
    );
  };

  const reviewCandidate = async (
    decision: 'approved' | 'rejected',
    comment: string,
  ) => {
    const normalized = comment.trim();
    if (!normalized) {
      setActionError('请填写人工审核意见');
      return false;
    }
    const candidateDigest = delivery?.candidate?.digest;
    if (!candidateDigest) {
      setActionError('当前没有可审核的编码候选');
      return false;
    }
    const requestKey = `${candidateDigest}:${decision}:${normalized}`;
    const reviewId =
      reviewRequestIds.current.get(requestKey) ?? crypto.randomUUID();
    reviewRequestIds.current.set(requestKey, reviewId);
    const ok = await runDeliveryAction(
      () =>
        reviewProductionWorkflowDelivery(threadId, {
          candidateDigest,
          decision,
          comment: normalized,
          reviewId,
        }),
      'review',
    );
    if (ok) reviewRequestIds.current.delete(requestKey);
    return ok;
  };

  const reworkCandidate = async (feedback?: string) => {
    const normalized = feedback?.trim();
    return runDeliveryAction(
      () =>
        reworkProductionWorkflowDelivery(threadId, {
          ...(normalized ? { feedback: normalized } : {}),
        }),
      'rework',
    );
  };

  const deploy = async (environment?: string) => {
    if (!threadId) return false;
    if (
      !delivery?.allowedActions?.deploy ||
      delivery.status !== 'accepted' ||
      delivery.stale ||
      delivery.archivedAt
    ) {
      setActionError('当前状态不允许部署到测试环境');
      return false;
    }
    const candidateDigest = delivery.candidate?.digest;
    if (!candidateDigest) {
      setActionError('当前没有已通过人工代码审核的候选');
      return false;
    }
    const normalized = environment?.trim();
    const requestKey = `${threadId}:${candidateDigest}:${normalized ?? ''}`;
    const requestId =
      deployRequestIds.current.get(requestKey) ?? crypto.randomUUID();
    deployRequestIds.current.set(requestKey, requestId);
    const ok = await runDeliveryAction(
      () =>
        deployProductionWorkflowDelivery(threadId, {
          ...(normalized ? { environment: normalized } : {}),
          requestId,
        }),
      'deploy',
    );
    if (ok) deployRequestIds.current.delete(requestKey);
    return ok;
  };

  const reconcileDeployment = async () => {
    if (!threadId) return false;
    return runDeliveryAction(
      () => reconcileProductionWorkflowDeliveryDeployment(threadId),
      'reconcileDeployment',
    );
  };

  const rollbackDeployment = async (reason?: string) => {
    if (!threadId) return false;
    if (!delivery?.allowedActions?.rollbackDeployment || !delivery.deployment) {
      setActionError('当前没有可回滚的测试部署');
      return false;
    }
    const normalized = reason?.trim();
    return runDeliveryAction(
      () =>
        rollbackProductionWorkflowDeliveryDeployment(threadId, {
          confirmRollback: true,
          ...(normalized ? { reason: normalized } : {}),
        }),
      'rollbackDeployment',
    );
  };

  const decideAcceptance = async (
    acceptanceId: string,
    decision: 'passed' | 'rejected',
    comment?: string,
  ) => {
    if (!threadId) return false;
    const id = acceptanceId.trim();
    if (!id) {
      setActionError('缺少验收项 ID');
      return false;
    }
    if (!delivery?.allowedActions?.decideAcceptance) {
      setActionError('当前状态不允许业务验收');
      return false;
    }
    const normalized = comment?.trim();
    return runDeliveryAction(
      () =>
        decideProductionWorkflowDeliveryAcceptance(threadId, {
          acceptanceId: id,
          decision,
          ...(normalized ? { comment: normalized } : {}),
        }),
      'decideAcceptance',
      id,
    );
  };

  const archiveDelivery = async () => {
    if (!threadId) return false;
    if (!delivery?.allowedActions?.archive) {
      setActionError('当前未满足归档条件');
      return false;
    }
    return runDeliveryAction(
      () => archiveProductionWorkflowDelivery(threadId),
      'archive',
    );
  };

  const createPullRequest = async (
    input: { title?: string; body?: string } = {},
  ) => {
    if (!threadId) return false;
    if (!delivery?.allowedActions?.createPullRequest) {
      setActionError('当前不满足创建 PR/MR 的条件');
      return false;
    }
    const title = input.title?.trim();
    const body = input.body?.trim();
    return runDeliveryAction(
      () =>
        createProductionWorkflowDeliveryPullRequest(threadId, {
          confirmCreatePullRequest: true,
          ...(title ? { title } : {}),
          ...(body ? { body } : {}),
        }),
      'createPullRequest',
    );
  };

  const refreshPullRequest = async () => {
    if (!threadId) return false;
    if (!delivery?.allowedActions?.refreshPullRequest) {
      setActionError('当前不满足刷新 PR/MR 的条件');
      return false;
    }
    return runDeliveryAction(
      () => refreshProductionWorkflowDeliveryPullRequest(threadId),
      'refreshPullRequest',
    );
  };

  /** 只读拉取 observability（回放快照）；不触发任何写操作。 */
  const refreshObservability = async (): Promise<boolean> => {
    if (!enabled || !threadId) return false;
    return loadObservability();
  };

  /** 只读刷新合并前校验（GET /merge-check）；不触发合并。 */
  const refreshMergeCheck = async (): Promise<boolean> => {
    if (!enabled || !threadId || mergeCheckBusyRef.current) return false;
    mergeCheckBusyRef.current = true;
    setMergeCheckBusy(true);
    setMergeCheckError('');
    try {
      const mergeCheck =
        await getProductionWorkflowDeliveryMergeCheck(threadId);
      if (
        !mountedRef.current ||
        threadIdRef.current !== threadId ||
        !mergeCheck
      )
        return false;
      setDelivery((current) =>
        current ? { ...current, mergeCheck } : current,
      );
      return true;
    } catch (error) {
      if (mountedRef.current) {
        setMergeCheckError(
          deliveryErrorMessage(error, '合并前校验刷新失败，请稍后重试'),
        );
      }
      return false;
    } finally {
      mergeCheckBusyRef.current = false;
      if (mountedRef.current) setMergeCheckBusy(false);
    }
  };

  return {
    delivery,
    enabled,
    loading,
    loadError,
    actionBusy,
    busyAction,
    busyTarget,
    actionError,
    pollError,
    mergeCheckBusy,
    mergeCheckError,
    observability,
    observabilityLoading,
    observabilityError,
    refreshDelivery,
    proposeSpec,
    approveSpec,
    startCoding,
    cancelDelivery,
    pauseCoding,
    resumeCoding,
    retryCi,
    reviewCandidate,
    reworkCandidate,
    deploy,
    reconcileDeployment,
    rollbackDeployment,
    decideAcceptance,
    archiveDelivery,
    createPullRequest,
    refreshPullRequest,
    refreshMergeCheck,
    refreshObservability,
  };
}

export type WorkflowDeliveryController = ReturnType<
  typeof useWorkflowDeliveryController
>;
