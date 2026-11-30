/**
 * A05.03 — minimal shared props for workbench/agent-ops UI reuse.
 * Keep data containers separate from presentation.
 */
export type SharedBusyState = {
  loading?: boolean;
  error?: string;
  onRetry?: () => void;
};

export type SharedEmptyState = {
  title: string;
  detail?: string;
};

export type SharedRunStatusChip = {
  status: string;
  label?: string;
};
