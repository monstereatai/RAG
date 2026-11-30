/**
 * O11 / O12 — eval dataset versioning + business deterministic validators.
 */

export type EvalBusinessDomain =
  | 'product_delivery'
  | 'data_sql'
  | 'ecommerce'
  | 'operations';

export type EvalScoreLevel = 'task' | 'trajectory' | 'business_result';

export interface EvalDatasetMeta {
  datasetId: string;
  version: string;
  source: string;
  reviewedBy?: string;
  reviewedAt?: string;
  desensitized: boolean;
  sampleCount: number;
  domains: EvalBusinessDomain[];
}

export interface EvalSampleExpectation {
  sampleId: string;
  domain: EvalBusinessDomain;
  expectRoute?: string;
  expectTool?: string;
  expectReject?: boolean;
  expectNumeric?: number;
  tolerance?: number;
}

export function assertDatasetReady(meta: EvalDatasetMeta): void {
  if (!meta.desensitized) throw new Error('dataset_not_desensitized');
  if (!meta.reviewedBy || !meta.reviewedAt) {
    throw new Error('dataset_unreviewed');
  }
  if (meta.sampleCount <= 0) throw new Error('dataset_empty');
}

export function scoreDeterministic(
  sample: EvalSampleExpectation,
  actual: {
    route?: string;
    tool?: string;
    rejected?: boolean;
    numeric?: number;
  },
): { pass: boolean; level: EvalScoreLevel; reason?: string } {
  if (sample.expectReject) {
    return {
      pass: actual.rejected === true,
      level: 'task',
      reason: actual.rejected ? undefined : 'expected_reject',
    };
  }
  if (sample.expectRoute && actual.route !== sample.expectRoute) {
    return { pass: false, level: 'trajectory', reason: 'route_mismatch' };
  }
  if (sample.expectTool && actual.tool !== sample.expectTool) {
    return { pass: false, level: 'trajectory', reason: 'tool_mismatch' };
  }
  if (sample.expectNumeric !== undefined) {
    const tol = sample.tolerance ?? 0;
    const value = actual.numeric;
    if (value === undefined) {
      return { pass: false, level: 'business_result', reason: 'missing_numeric' };
    }
    if (Math.abs(value - sample.expectNumeric) > tol) {
      return { pass: false, level: 'business_result', reason: 'numeric_mismatch' };
    }
    return { pass: true, level: 'business_result' };
  }
  return { pass: true, level: 'task' };
}

/** Judge scores must not override hard deterministic failures. */
export function combineJudgeAndDeterministic(input: {
  deterministicPass: boolean;
  judgeScore: number;
  judgeThreshold?: number;
}): { pass: boolean; reason?: string } {
  if (!input.deterministicPass) {
    return { pass: false, reason: 'deterministic_failure_blocks_judge' };
  }
  const threshold = input.judgeThreshold ?? 0.7;
  if (input.judgeScore < threshold) {
    return { pass: false, reason: 'judge_below_threshold' };
  }
  return { pass: true };
}
