import { createHash } from 'node:crypto';
import type {
  OperationsEvidence,
  OperationsTool,
  OperationsToolResult,
} from './operations-observability';

const toolNames = ['alerts', 'logs', 'traces', 'metrics', 'changes'] as const;
const changeCorrelationMs = 30 * 60_000;
const maxFindings = 10;

type ReportEvidence = OperationsEvidence & { id: string };
type Gap = {
  tool: OperationsTool;
  reason: 'unavailable' | 'failed' | 'skipped' | 'empty' | 'truncated';
  code?: string;
};
type Conflict = {
  kind: 'span_status' | 'change_outcome';
  evidenceIds: string[];
};
type Hypothesis =
  | {
      kind: 'trace_failure';
      relationship: 'same_trace';
      confidence: 'limited';
      evidenceIds: string[];
    }
  | {
      kind: 'recent_change';
      relationship: 'temporal_proximity';
      confidence: 'low';
      evidenceIds: string[];
    };

export type OperationsDiagnosticReport = {
  version: 1;
  evidence: ReportEvidence[];
  gaps: Gap[];
  conflicts: Conflict[];
  hypotheses: Hypothesis[];
  conclusion: 'cause_unconfirmed';
};

function evidenceId(item: OperationsEvidence) {
  // The adapter returns normalized, scalar fields. Key order in HTTP JSON does not identify a fact.
  return createHash('sha256')
    .update(
      JSON.stringify(
        Object.entries(item)
          .filter(([, value]) => value !== undefined)
          .sort(([left], [right]) =>
            left < right ? -1 : left > right ? 1 : 0,
          ),
      ),
    )
    .digest('hex');
}

function scopeOf({ sourceId, service, environment }: OperationsEvidence) {
  return JSON.stringify([sourceId, service, environment]);
}

function findConflicts(evidence: ReportEvidence[]) {
  const groups = new Map<
    string,
    { kind: Conflict['kind']; evidenceByState: Map<string, string[]> }
  >();
  for (const item of evidence) {
    let kind: Conflict['kind'];
    let identity: string;
    let state: string;
    if (
      item.kind === 'span' &&
      (item.status === 'OK' || item.status === 'ERROR')
    ) {
      kind = 'span_status';
      state = item.status;
      identity = JSON.stringify([
        scopeOf(item),
        kind,
        item.traceId,
        item.spanId,
      ]);
    } else if (item.kind === 'change') {
      if (!item.outcome || item.outcome === 'started') continue;
      kind = 'change_outcome';
      state = item.outcome;
      // Distinct timestamps can describe a real progression, even for the same change.
      identity = JSON.stringify([
        scopeOf(item),
        kind,
        item.changeId,
        item.changeType,
        item.timestamp,
      ]);
    } else continue;

    const group = groups.get(identity) ?? {
      kind,
      evidenceByState: new Map<string, string[]>(),
    };
    const matchingIds = group.evidenceByState.get(state) ?? [];
    matchingIds.push(item.id);
    group.evidenceByState.set(state, matchingIds);
    groups.set(identity, group);
  }

  const conflicts: Conflict[] = [];
  const conflicted = new Set<string>();
  for (const { kind, evidenceByState } of groups.values()) {
    if (evidenceByState.size < 2) continue;
    const alternatives = [...evidenceByState.values()];
    for (const ids of alternatives) {
      for (const id of ids) conflicted.add(id);
    }
    if (conflicts.length < maxFindings) {
      conflicts.push({
        kind,
        evidenceIds: alternatives.map(([first]) => first),
      });
    }
  }
  return { conflicts, conflicted };
}

function isSymptom(item: ReportEvidence) {
  return (
    item.kind === 'alert' ||
    (item.kind === 'span' && item.status === 'ERROR') ||
    (item.kind === 'log' && (item.level === 'ERROR' || item.level === 'FATAL'))
  );
}

function findHypotheses(
  evidence: ReportEvidence[],
  conflicted: ReadonlySet<string>,
): Hypothesis[] {
  const usable = evidence.filter(({ id }) => !conflicted.has(id));
  const symptoms = usable.filter(isSymptom);
  const hypotheses: Hypothesis[] = [];
  const logsByTrace = new Map<string, ReportEvidence>();
  for (const symptom of symptoms) {
    if (symptom.kind === 'log' && symptom.traceId) {
      const key = JSON.stringify([scopeOf(symptom), symptom.traceId]);
      if (!logsByTrace.has(key)) logsByTrace.set(key, symptom);
    }
  }

  const reportedTraces = new Set<string>();
  for (const symptom of symptoms) {
    if (symptom.kind !== 'span') continue;
    const key = JSON.stringify([scopeOf(symptom), symptom.traceId]);
    const log = logsByTrace.get(key);
    if (!log || reportedTraces.has(key)) continue;
    reportedTraces.add(key);
    hypotheses.push({
      kind: 'trace_failure',
      relationship: 'same_trace',
      confidence: 'limited',
      evidenceIds: [symptom.id, log.id],
    });
    if (hypotheses.length === maxFindings) return hypotheses;
  }

  const reportedChanges = new Set<string>();
  for (const change of usable) {
    if (change.kind !== 'change') continue;
    const scope = scopeOf(change);
    const key = JSON.stringify([scope, change.changeId]);
    if (reportedChanges.has(key)) continue;
    const changedAt = Date.parse(change.timestamp);
    const symptom = symptoms.find((event) => {
      const lag = Date.parse(event.timestamp) - changedAt;
      return lag > 0 && lag <= changeCorrelationMs && scopeOf(event) === scope;
    });
    if (!symptom) continue;
    reportedChanges.add(key);
    hypotheses.push({
      kind: 'recent_change',
      relationship: 'temporal_proximity',
      confidence: 'low',
      evidenceIds: [change.id, symptom.id],
    });
    if (hypotheses.length === maxFindings) break;
  }
  return hypotheses;
}

export function buildOperationsReport(
  tools: Partial<Record<OperationsTool, OperationsToolResult>>,
): OperationsDiagnosticReport {
  const gaps: Gap[] = [];
  const facts = new Map<string, ReportEvidence>();
  for (const tool of toolNames) {
    const result = tools[tool];
    if (!result) {
      gaps.push({ tool, reason: 'unavailable' });
      continue;
    }
    if (result.status !== 'completed') {
      gaps.push({ tool, reason: result.status, code: result.code });
      continue;
    }
    if (result.limited) gaps.push({ tool, reason: 'truncated' });
    if (!result.evidence.length) gaps.push({ tool, reason: 'empty' });
    for (const item of result.evidence) {
      const id = evidenceId(item);
      facts.set(id, { ...item, id });
    }
  }

  const evidence = [...facts.values()].sort(
    (left, right) =>
      Date.parse(left.timestamp) - Date.parse(right.timestamp) ||
      left.id.localeCompare(right.id),
  );
  const { conflicts, conflicted } = findConflicts(evidence);
  return {
    version: 1,
    evidence,
    gaps,
    conflicts,
    hypotheses: findHypotheses(evidence, conflicted),
    conclusion: 'cause_unconfirmed',
  };
}
