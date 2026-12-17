import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

export type CiReportStatus = 'passed' | 'failed' | 'skipped' | 'infra_error';
export type CiFailureKind =
  | 'code'
  | 'test'
  | 'contract'
  | 'environment'
  | 'unknown';

export interface DeliveryCiReport {
  name: string;
  status: CiReportStatus;
  evidenceId: string;
  output?: string;
  logUrl?: string;
  screenshotUrl?: string;
  acceptanceIds?: string[];
  recordedAt: string;
}

export interface DeliveryCiState {
  provider: string;
  batchId: string;
  candidateDigest: string;
  commit?: string;
  environment: string;
  requiredChecks: string[];
  status:
    | 'pending'
    | 'running'
    | 'passed'
    | 'failed'
    | 'incomplete'
    | 'infra_error'
    | 'stale'
    | 'not_configured';
  externalRunId?: string;
  externalUrl?: string;
  reports: DeliveryCiReport[];
  seenEventIds: string[];
  attempts: number;
  startedAt: string;
  completedAt?: string;
  failureKind?: CiFailureKind;
  message?: string;
}

export interface CiTriggerRequest {
  threadId: string;
  specDigest: string;
  candidateDigest: string;
  commit?: string;
  branch?: string;
  baseCommit?: string;
  environment: string;
  batchId: string;
  requiredChecks: string[];
}

export interface CiTriggerResult {
  externalRunId?: string;
  externalUrl?: string;
  /** 同步 Provider 可直接返回完整报告；异步 Provider 返回 running 并由签名回调收口。 */
  status?: 'running' | 'passed' | 'failed' | 'incomplete' | 'infra_error';
  reports?: DeliveryCiReport[];
  message?: string;
}

export interface CiCallbackPayload {
  eventId: string;
  threadId: string;
  candidateDigest: string;
  batchId: string;
  environment: string;
  commit?: string;
  reports: DeliveryCiReport[];
}

export interface CiAssessment {
  status: 'passed' | 'failed' | 'incomplete' | 'infra_error' | 'conflict';
  failureKind: CiFailureKind;
  message: string;
  missing: string[];
  duplicated: string[];
  failed: string[];
  infra: string[];
  skipped: string[];
}

const SAFE_CHECK_NAME = /^[a-z][a-z0-9._-]{0,63}$/;
const SAFE_EVIDENCE = /^[a-zA-Z0-9_.:/?#@!$&'()*+,;=%-]{1,512}$/;

export function isValidCiCheckName(name: string): boolean {
  return SAFE_CHECK_NAME.test(name);
}

export function ciBatchId(
  candidateDigest: string,
  attempt: number,
  retry = 0,
): string {
  return `ci:${createHash('sha256')
    .update(`${candidateDigest}:${attempt}:${retry}`)
    .digest('hex')
    .slice(0, 32)}`;
}

/**
 * 必测项必须恰好各有一份 passed 报告；skipped / missing / duplicate / failed /
 * infra_error 分别给出确定性结论，只有完整 passed 才可进入人工审核。
 */
export function assessCiReports(
  requiredChecks: readonly string[],
  reports: readonly DeliveryCiReport[],
): CiAssessment {
  const missing: string[] = [];
  const duplicated: string[] = [];
  const failed: string[] = [];
  const infra: string[] = [];
  const skipped: string[] = [];
  for (const name of requiredChecks) {
    const matching = reports.filter((report) => report.name === name);
    if (matching.length === 0) {
      missing.push(name);
      continue;
    }
    if (matching.length > 1) {
      duplicated.push(name);
      continue;
    }
    const report = matching[0];
    if (report.status === 'skipped') skipped.push(name);
    else if (report.status === 'infra_error') infra.push(name);
    else if (report.status === 'failed') failed.push(name);
  }
  const details = [
    missing.length ? `missing=${missing.join(',')}` : '',
    duplicated.length ? `duplicated=${duplicated.join(',')}` : '',
    skipped.length ? `skipped=${skipped.join(',')}` : '',
    failed.length ? `failed=${failed.join(',')}` : '',
    infra.length ? `infra=${infra.join(',')}` : '',
  ]
    .filter(Boolean)
    .join('; ');
  if (failed.length) {
    return {
      status: 'failed',
      failureKind: 'code',
      message: `独立 CI 必测项失败（${details}）`,
      missing,
      duplicated,
      failed,
      infra,
      skipped,
    };
  }
  if (infra.length) {
    return {
      status: 'infra_error',
      failureKind: 'environment',
      message: `独立 CI 环境异常（${details}）`,
      missing,
      duplicated,
      failed,
      infra,
      skipped,
    };
  }
  if (duplicated.length || missing.length || skipped.length) {
    return {
      status: duplicated.length ? 'conflict' : 'incomplete',
      failureKind: duplicated.length ? 'contract' : 'unknown',
      message: duplicated.length
        ? `独立 CI 报告重复，无法确定证据（${details}）`
        : `独立 CI 必测项不完整（${details}）`,
      missing,
      duplicated,
      failed,
      infra,
      skipped,
    };
  }
  return {
    status: 'passed',
    failureKind: 'unknown',
    message: '',
    missing,
    duplicated,
    failed,
    infra,
    skipped,
  };
}

export function validateCiCallbackPayload(value: unknown): CiCallbackPayload {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('CI callback payload must be an object.');
  }
  const raw = value as Record<string, unknown>;
  const stringField = (key: string, pattern: RegExp) => {
    const field = raw[key];
    if (typeof field !== 'string' || !pattern.test(field)) {
      throw new Error(`CI callback ${key} is invalid.`);
    }
    return field;
  };
  const eventId = stringField('eventId', /^[A-Za-z0-9_.:-]{1,128}$/);
  const threadId = stringField('threadId', /^[A-Za-z0-9_.:-]{1,128}$/);
  const candidateDigest = stringField('candidateDigest', /^[a-f0-9]{64}$/i);
  const batchId = stringField('batchId', /^ci:[a-f0-9]{16,64}$/);
  const environment = stringField('environment', /^[A-Za-z0-9_.:/@-]{1,256}$/);
  const commit =
    raw.commit === undefined
      ? undefined
      : stringField('commit', /^[a-f0-9]{7,64}$/i);
  if (!Array.isArray(raw.reports) || raw.reports.length > 100) {
    throw new Error('CI callback reports are invalid.');
  }
  const reports = raw.reports.map((item, index) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw new Error(`CI callback report ${index} is invalid.`);
    }
    const report = item as Record<string, unknown>;
    if (typeof report.name !== 'string' || !isValidCiCheckName(report.name)) {
      throw new Error(`CI callback report ${index} name is invalid.`);
    }
    if (
      report.status !== 'passed' &&
      report.status !== 'failed' &&
      report.status !== 'skipped' &&
      report.status !== 'infra_error'
    ) {
      throw new Error(`CI callback report ${index} status is invalid.`);
    }
    if (
      typeof report.evidenceId !== 'string' ||
      !SAFE_EVIDENCE.test(report.evidenceId)
    ) {
      throw new Error(`CI callback report ${index} evidenceId is invalid.`);
    }
    const optionalString = (key: string, max: number) => {
      const field = report[key];
      if (field === undefined) return undefined;
      if (typeof field !== 'string' || field.length > max) {
        throw new Error(`CI callback report ${index} ${key} is invalid.`);
      }
      return field;
    };
    const logUrl = optionalString('logUrl', 512);
    if (logUrl && !/^https?:\/\//.test(logUrl)) {
      throw new Error(`CI callback report ${index} logUrl is invalid.`);
    }
    const screenshotUrl = optionalString('screenshotUrl', 512);
    if (screenshotUrl && !/^https?:\/\//.test(screenshotUrl)) {
      throw new Error(`CI callback report ${index} screenshotUrl is invalid.`);
    }
    if (report.acceptanceIds !== undefined) {
      if (
        !Array.isArray(report.acceptanceIds) ||
        report.acceptanceIds.length > 20 ||
        report.acceptanceIds.some(
          (id) => typeof id !== 'string' || !/^[A-Za-z0-9_.:-]{1,80}$/.test(id),
        )
      ) {
        throw new Error(
          `CI callback report ${index} acceptanceIds is invalid.`,
        );
      }
    }
    return {
      name: report.name,
      status: report.status,
      evidenceId: report.evidenceId,
      ...(optionalString('output', 8_000)
        ? { output: optionalString('output', 8_000) }
        : {}),
      ...(logUrl ? { logUrl } : {}),
      ...(screenshotUrl ? { screenshotUrl } : {}),
      ...(report.acceptanceIds
        ? { acceptanceIds: report.acceptanceIds as string[] }
        : {}),
      recordedAt:
        typeof report.recordedAt === 'string' &&
        !Number.isNaN(Date.parse(report.recordedAt))
          ? report.recordedAt
          : new Date().toISOString(),
    } satisfies DeliveryCiReport;
  });
  return {
    eventId,
    threadId,
    candidateDigest: candidateDigest.toLowerCase(),
    batchId,
    environment,
    ...(commit ? { commit: commit.toLowerCase() } : {}),
    reports,
  };
}

function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, item]) => item !== undefined)
    .sort(([a], [b]) => a.localeCompare(b));
  return `{${entries
    .map(([key, item]) => `${JSON.stringify(key)}:${canonicalJson(item)}`)
    .join(',')}}`;
}

export function signCiPayload(secret: string, payload: unknown): string {
  return `sha256=${createHmac('sha256', secret)
    .update(canonicalJson(payload))
    .digest('hex')}`;
}

export function verifyCiSignature(
  secret: string,
  payload: unknown,
  signature: string | undefined,
): boolean {
  if (!secret || !signature) return false;
  const expected = Buffer.from(signCiPayload(secret, payload));
  const actual = Buffer.from(signature.trim());
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}
