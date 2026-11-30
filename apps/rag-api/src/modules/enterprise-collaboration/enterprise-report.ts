/**
 * L04 / M04 — versioned daily/weekly enterprise reports (deterministic metrics + task rollup).
 */

export type ReportGrain = 'daily' | 'weekly';

export interface ReportWindow {
  grain: ReportGrain;
  timezone: string;
  startInclusive: string;
  endExclusive: string;
}

export interface ReportTaskRollup {
  completed: number;
  inProgress: number;
  blocked: number;
  deliverableIds: string[];
}

export interface ReportMetricRow {
  metricId: string;
  value?: number;
  missing: boolean;
}

export interface EnterpriseReport {
  reportId: string;
  version: number;
  tenantId: string;
  projectId?: string;
  window: ReportWindow;
  tasks: ReportTaskRollup;
  metrics: ReportMetricRow[];
  subscribers: string[];
  disabled: boolean;
  createdAt: string;
}

export function buildReportWindow(input: {
  grain: ReportGrain;
  timezone: string;
  anchor: Date;
}): ReportWindow {
  try {
    new Intl.DateTimeFormat('en', { timeZone: input.timezone });
  } catch {
    throw new Error('invalid_timezone');
  }
  const end = new Date(input.anchor);
  end.setUTCHours(0, 0, 0, 0);
  const start = new Date(end);
  if (input.grain === 'daily') {
    start.setUTCDate(start.getUTCDate() - 1);
  } else {
    start.setUTCDate(start.getUTCDate() - 7);
  }
  return {
    grain: input.grain,
    timezone: input.timezone,
    startInclusive: start.toISOString(),
    endExclusive: end.toISOString(),
  };
}

export function rollupTasks(
  items: Array<{ status: string; deliverableId?: string }>,
): ReportTaskRollup {
  const rollup: ReportTaskRollup = {
    completed: 0,
    inProgress: 0,
    blocked: 0,
    deliverableIds: [],
  };
  for (const item of items) {
    if (item.status === 'completed' || item.status === 'done') rollup.completed += 1;
    else if (item.status === 'blocked') rollup.blocked += 1;
    else rollup.inProgress += 1;
    if (item.deliverableId) rollup.deliverableIds.push(item.deliverableId);
  }
  return rollup;
}

export function buildEnterpriseReport(input: {
  reportId: string;
  tenantId: string;
  projectId?: string;
  window: ReportWindow;
  tasks: ReportTaskRollup;
  metrics: Array<{ metricId: string; value?: number }>;
  subscribers: string[];
  existingVersion?: number;
}): EnterpriseReport {
  return {
    reportId: input.reportId,
    version: (input.existingVersion ?? 0) + 1,
    tenantId: input.tenantId,
    projectId: input.projectId,
    window: input.window,
    tasks: input.tasks,
    metrics: input.metrics.map((m) => ({
      metricId: m.metricId,
      value: m.value,
      missing: m.value === undefined || Number.isNaN(m.value),
    })),
    subscribers: [...new Set(input.subscribers)],
    disabled: false,
    createdAt: new Date().toISOString(),
  };
}

export class EnterpriseReportStore {
  private readonly reports = new Map<string, EnterpriseReport>();

  save(report: EnterpriseReport): EnterpriseReport {
    const key = `${report.reportId}@${report.window.startInclusive}`;
    const existing = this.reports.get(key);
    if (existing && !existing.disabled) {
      // idempotent regenerate bumps version
      const next = { ...report, version: existing.version + 1 };
      this.reports.set(key, next);
      return next;
    }
    this.reports.set(key, report);
    return report;
  }

  disable(reportId: string, startInclusive: string): void {
    const key = `${reportId}@${startInclusive}`;
    const existing = this.reports.get(key);
    if (existing) existing.disabled = true;
  }

  get(reportId: string, startInclusive: string): EnterpriseReport | undefined {
    return this.reports.get(`${reportId}@${startInclusive}`);
  }
}
