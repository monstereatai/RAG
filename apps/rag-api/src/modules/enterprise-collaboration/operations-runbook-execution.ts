import { createHash } from 'node:crypto';
import {
  readRunbookState,
  RunbookGatewayError,
  writeRunbookState,
  type OperationsRunbook,
  type RunbookCredentials,
  type RunbookSnapshot,
  type RunbookWrite,
} from './operations-runbook-gateway';

type RunbookExecution = {
  status: 'applied' | 'failed' | 'rolled_back' | 'unknown';
  code?: string;
  applied?: RunbookSnapshot;
  rollback?: RunbookSnapshot;
};
type ApprovedChange = {
  id: string;
  revision: string;
  before: boolean;
  after: boolean;
};

async function send(
  runbook: OperationsRunbook,
  credentials: RunbookCredentials,
  write: RunbookWrite,
) {
  try {
    return { snapshot: await writeRunbookState(runbook, credentials, write) };
  } catch (error) {
    if (error instanceof RunbookGatewayError && error.code !== 'unknown')
      return { code: error.code };
    const snapshot = await readRunbookState(runbook, credentials).catch(
      () => undefined,
    );
    if (snapshot?.operationId === write.operationId) return { snapshot };
    return { code: 'unknown' };
  }
}

export async function executeApprovedRunbook(
  runbook: OperationsRunbook,
  plan: ApprovedChange,
  credentials: RunbookCredentials,
  reauthorize: () => Promise<void>,
  beforeApply?: () => Promise<void>,
): Promise<RunbookExecution> {
  if (
    plan.before === plan.after ||
    !runbook.allowedValues.includes(plan.after)
  ) {
    return { status: 'failed', code: 'value_not_allowed' };
  }

  let initial: RunbookSnapshot;
  try {
    initial = await readRunbookState(runbook, credentials);
    await reauthorize();
  } catch (error) {
    return {
      status: 'failed',
      code:
        error instanceof RunbookGatewayError
          ? error.code
          : 'authorization_changed',
    };
  }
  if (
    initial.revision !== plan.revision ||
    initial.value !== plan.before ||
    initial.status === 'pending'
  ) {
    return { status: 'failed', code: 'target_changed' };
  }

  if (beforeApply) {
    try {
      await beforeApply();
    } catch {
      return { status: 'failed', code: 'baseline_capture_failed' };
    }
    try {
      await reauthorize();
    } catch {
      return { status: 'failed', code: 'authorization_changed' };
    }
  }
  const apply = await send(runbook, credentials, {
    operationId: plan.id,
    revision: plan.revision,
    value: plan.after,
    phase: 'apply',
  });
  const applied = apply.snapshot;
  if (!applied) {
    return {
      status: apply.code === 'unknown' ? 'unknown' : 'failed',
      code: apply.code,
    };
  }
  if (
    applied.status === 'applied' &&
    applied.value === plan.after &&
    applied.revision !== initial.revision
  ) {
    return { status: 'applied', applied };
  }
  if (applied.status !== 'failed')
    return { status: 'unknown', code: 'apply_unconfirmed', applied };
  if (applied.value === plan.before)
    return { status: 'failed', code: 'apply_failed', applied };
  if (applied.revision === initial.revision)
    return {
      status: 'unknown',
      code: 'rollback_revision_unconfirmed',
      applied,
    };

  try {
    await reauthorize();
  } catch {
    return {
      status: 'unknown',
      code: 'rollback_authorization_changed',
      applied,
    };
  }
  const rollbackId = createHash('sha256')
    .update('rollback:' + plan.id)
    .digest('hex');
  const revert = await send(runbook, credentials, {
    operationId: rollbackId,
    revision: applied.revision,
    value: plan.before,
    phase: 'rollback',
  });
  const rollback = revert.snapshot;
  if (
    rollback?.status === 'applied' &&
    rollback.value === plan.before &&
    rollback.revision !== applied.revision
  ) {
    return { status: 'rolled_back', code: 'apply_failed', applied, rollback };
  }
  return { status: 'unknown', code: 'rollback_unconfirmed', applied, rollback };
}
