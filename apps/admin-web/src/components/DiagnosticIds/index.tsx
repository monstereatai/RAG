import { message } from 'antd';
import React from 'react';

export interface DiagnosticIdsProps {
  correlationId?: string | null;
  traceId?: string | null;
  runId?: string | null;
  /** Optional redacted reason for deny panels. */
  denyReason?: string | null;
}

async function copyText(label: string, value: string) {
  try {
    await navigator.clipboard.writeText(value);
    message.success(`已复制${label}`);
  } catch {
    message.error(`复制${label}失败`);
  }
}

/**
 * O08.04 — copyable diagnostic IDs; never render raw sensitive payloads.
 */
export function DiagnosticIds({
  correlationId,
  traceId,
  runId,
  denyReason,
}: DiagnosticIdsProps) {
  const items = [
    { label: '关联 ID', value: correlationId },
    { label: 'Trace', value: traceId },
    { label: 'Run', value: runId },
  ].filter((item): item is { label: string; value: string } =>
    Boolean(item.value?.trim()),
  );

  if (items.length === 0 && !denyReason) return null;

  return (
    <div aria-label="诊断标识" className="rag-diagnostic-ids">
      {items.map((item) => (
        <button
          key={item.label}
          onClick={() => void copyText(item.label, item.value)}
          type="button"
        >
          {item.label}: {item.value}
        </button>
      ))}
      {denyReason ? <p data-testid="deny-reason">{denyReason}</p> : null}
    </div>
  );
}
