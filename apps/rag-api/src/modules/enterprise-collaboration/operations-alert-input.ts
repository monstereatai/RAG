import { createHash, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { resourceId } from './collaboration.dto';

const maxAlerts = 100;
const maxFutureSkewMs = 5 * 60_000;
const alertStatus = z.enum(['firing', 'resolved']);
const scopedName = z.string().regex(/^[A-Za-z0-9_][A-Za-z0-9_-]{0,127}$/);
const alertName = z.string().regex(/^[A-Za-z0-9_][A-Za-z0-9_-]{0,127}$/);
const fingerprint = z.string().regex(/^[a-fA-F0-9]{16}$/);
const time = z.string().datetime({ offset: true }).max(64);
const token = /^[A-Za-z0-9._~+/-]+=*$/;

export const operationsAlertReceiverInput = z
  .object({
    id: resourceId,
    tenantId: resourceId,
    projectId: resourceId,
    actorId: resourceId,
    sourceId: resourceId,
    service: scopedName,
    environment: scopedName,
    credentialEnv: z.string().regex(/^[A-Z_][A-Z0-9_]{0,127}$/),
    groupId: resourceId.optional(),
    enabled: z.boolean().default(true),
    cooldownSeconds: z.number().int().min(1).max(86_400).default(300),
    maxInvestigations: z.number().int().min(1).max(10).default(1),
  })
  .strict();

export const operationsAlertReceiverRegistration = z
  .object({
    sourceId: resourceId,
    service: scopedName,
    environment: scopedName,
    credentialEnv: z.string().regex(/^[A-Z_][A-Z0-9_]{0,127}$/),
    groupId: resourceId.optional(),
    enabled: z.boolean().default(true),
    cooldownSeconds: z.number().int().min(1).max(86_400).default(300),
    maxInvestigations: z.number().int().min(1).max(10).default(1),
  })
  .strict();

export type OperationsAlertReceiverRegistration = z.infer<
  typeof operationsAlertReceiverRegistration
>;

const incomingAlert = z.object({
  labels: z.object({
    alertname: alertName,
    service: scopedName,
    environment: scopedName,
    severity: z.string().trim().min(1).max(32),
  }),
  status: alertStatus,
  fingerprint,
  startsAt: time,
  endsAt: time.optional(),
});

const envelope = z.object({
  version: z.literal('4'),
  status: alertStatus,
  truncatedAlerts: z
    .number()
    .int()
    .nonnegative()
    .max(Number.MAX_SAFE_INTEGER)
    .default(0),
  alerts: z.array(z.unknown()).min(1).max(maxAlerts),
});

export type OperationsAlertReceiver = z.infer<
  typeof operationsAlertReceiverInput
>;
export type OperationsAlertSeverity = 'critical' | 'warning' | 'info';
export type OperationsAlert = {
  fingerprint: string;
  alertName: string;
  service: string;
  environment: string;
  severity: OperationsAlertSeverity;
  status: z.infer<typeof alertStatus>;
  startsAt: string;
  endsAt?: string;
};
export type OperationsAlertBatch = {
  alerts: OperationsAlert[];
  truncated: boolean;
};

export class OperationsAlertInputError extends Error {
  constructor(readonly code: 'invalid_payload' | 'scope_mismatch') {
    super(code);
  }
}

function digest(text: string) {
  return createHash('sha256').update(text).digest();
}

export function verifyOperationsAlertBearer(
  expectedToken: string | undefined,
  authorization: string | undefined,
) {
  if (
    !expectedToken ||
    expectedToken.length > 4_096 ||
    !token.test(expectedToken) ||
    !authorization ||
    authorization.length > 4_103
  )
    return false;
  const credential = /^Bearer ([^ ]+)$/i.exec(authorization)?.[1];
  return Boolean(
    credential &&
    token.test(credential) &&
    timingSafeEqual(digest(expectedToken), digest(credential)),
  );
}

function normalizeSeverity(input: string): OperationsAlertSeverity | undefined {
  switch (input.toLowerCase()) {
    case 'critical':
      return 'critical';
    case 'warn':
    case 'warning':
      return 'warning';
    case 'info':
    case 'informational':
      return 'info';
  }
}

export function normalizeOperationsAlertBatch(
  receiver: OperationsAlertReceiver,
  payload: unknown,
  now = new Date(),
): OperationsAlertBatch {
  const parsed = envelope.safeParse(payload);
  if (!parsed.success || !Number.isFinite(now.getTime()))
    throw new OperationsAlertInputError('invalid_payload');
  const latest = now.getTime() + maxFutureSkewMs;
  const alerts = parsed.data.alerts.map((record) => {
    const row = incomingAlert.safeParse(record);
    if (!row.success) throw new OperationsAlertInputError('invalid_payload');
    const { labels, status, startsAt, endsAt, fingerprint } = row.data;
    if (
      labels.service !== receiver.service ||
      labels.environment !== receiver.environment
    )
      throw new OperationsAlertInputError('scope_mismatch');

    const severity = normalizeSeverity(labels.severity);
    const start = Date.parse(startsAt);
    const end = endsAt ? Date.parse(endsAt) : undefined;
    if (
      !severity ||
      !Number.isFinite(start) ||
      start < 0 ||
      start > latest ||
      (endsAt !== undefined && !Number.isFinite(end)) ||
      (status === 'resolved' &&
        (end === undefined || end < start || end > latest))
    )
      throw new OperationsAlertInputError('invalid_payload');
    return {
      fingerprint: fingerprint.toLowerCase(),
      alertName: labels.alertname,
      service: labels.service,
      environment: labels.environment,
      severity,
      status,
      startsAt: new Date(start).toISOString(),
      ...(status === 'resolved' && end !== undefined
        ? { endsAt: new Date(end).toISOString() }
        : {}),
    };
  });
  return { alerts, truncated: parsed.data.truncatedAlerts > 0 };
}

// One registered receiver per (tenant, project, service, environment) scope:
// re-registering the same scope replaces its policy instead of duplicating it.
export function operationsAlertReceiverId(
  tenantId: string,
  projectId: string,
  service: string,
  environment: string,
) {
  return digest(
    JSON.stringify(['receiver', tenantId, projectId, service, environment]),
  ).toString('hex');
}

export function operationsAlertEpisodeId(
  receiver: OperationsAlertReceiver,
  alert: OperationsAlert,
) {
  return digest(
    JSON.stringify([
      receiver.tenantId,
      receiver.projectId,
      receiver.sourceId,
      receiver.service,
      receiver.environment,
      alert.fingerprint,
      alert.startsAt,
    ]),
  ).toString('hex');
}
