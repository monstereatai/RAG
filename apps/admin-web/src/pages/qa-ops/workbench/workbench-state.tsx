import React from 'react';
import { DiagnosticIds } from '@/components/DiagnosticIds';
import styles from './workbench-state.module.less';

export type WorkbenchStateKind =
  | 'loading'
  | 'empty'
  | 'error'
  | 'forbidden'
  | 'offline'
  | 'stale';

export interface WorkbenchStateProps {
  kind: WorkbenchStateKind;
  title: string;
  detail?: string;
  onRetry?: () => void;
  retryLabel?: string;
  correlationId?: string | null;
  traceId?: string | null;
  runId?: string | null;
}

const ROLE_BY_KIND: Record<WorkbenchStateKind, React.AriaRole | undefined> = {
  loading: 'status',
  empty: undefined,
  error: 'alert',
  forbidden: 'alert',
  offline: 'alert',
  stale: 'status',
};

export function WorkbenchState({
  kind,
  title,
  detail,
  onRetry,
  retryLabel = '重试',
  correlationId,
  traceId,
  runId,
}: WorkbenchStateProps) {
  const showDiagnostics =
    kind === 'error' || kind === 'forbidden' || kind === 'offline';

  return (
    <div
      aria-live={kind === 'loading' || kind === 'stale' ? 'polite' : undefined}
      className={`${styles.state} ${styles[kind]}`}
      data-state-kind={kind}
      role={ROLE_BY_KIND[kind]}
    >
      <strong>{title}</strong>
      {detail ? <p>{detail}</p> : null}
      {showDiagnostics ? (
        <DiagnosticIds
          correlationId={correlationId}
          denyReason={kind === 'forbidden' ? detail : undefined}
          runId={runId}
          traceId={traceId}
        />
      ) : null}
      {onRetry ? (
        <button onClick={onRetry} type="button">
          {retryLabel}
        </button>
      ) : null}
    </div>
  );
}
