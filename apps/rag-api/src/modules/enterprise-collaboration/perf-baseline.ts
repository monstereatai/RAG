/**
 * O14 — performance baseline recording (no fake improvements).
 */

export interface PerfSample {
  scenario: string;
  requests: number;
  p50Ms: number;
  p95Ms: number;
  throughputRps: number;
  cpuPct?: number;
  memMb?: number;
  recordedAt: string;
  environment: string;
}

export interface PerfComparison {
  scenario: string;
  before: PerfSample;
  after: PerfSample;
  improved: boolean;
  notes: string[];
}

export function comparePerf(
  before: PerfSample,
  after: PerfSample,
): PerfComparison {
  if (before.scenario !== after.scenario) {
    throw new Error('scenario_mismatch');
  }
  const notes: string[] = [];
  const latencyBetter = after.p95Ms < before.p95Ms;
  const throughputBetter = after.throughputRps > before.throughputRps;
  if (!latencyBetter) notes.push('p95_not_improved');
  if (!throughputBetter) notes.push('throughput_not_improved');
  return {
    scenario: before.scenario,
    before,
    after,
    improved: latencyBetter && throughputBetter,
    notes,
  };
}

export function assertBaselineComplete(sample: PerfSample): void {
  if (!sample.environment.trim()) throw new Error('missing_environment');
  if (sample.requests <= 0) throw new Error('missing_requests');
  if (sample.p95Ms <= 0) throw new Error('missing_latency');
}
