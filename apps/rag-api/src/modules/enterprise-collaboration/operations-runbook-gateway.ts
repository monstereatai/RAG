import { z } from 'zod';
import { resourceId } from './collaboration.dto';
import { operationsRecoveryInput } from './operations-recovery-readiness';

const label = z.string().trim().min(1).max(120);
const scopedName = z.string().regex(/^[A-Za-z0-9_][A-Za-z0-9_-]{0,127}$/);
const envName = z.string().regex(/^[A-Z_][A-Z0-9_]{0,127}$/);
const strongRevision = z.string().regex(/^"[\x21\x23-\x7E]{1,128}"$/);
const operationId = z.string().regex(/^[A-Za-z0-9_][A-Za-z0-9_-]{0,63}$/);
const operationStatus = z.enum(['applied', 'failed', 'pending']);
const maxResponseBytes = 8 * 1024;
const timeoutMs = 5_000;

const endpoint = z
  .string()
  .max(2_048)
  .url()
  .refine((value) => {
    if (!URL.canParse(value)) return false;
    const url = new URL(value);
    return (
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash &&
      (url.protocol === 'https:' ||
        (url.protocol === 'http:' &&
          ['127.0.0.1', '[::1]', 'localhost'].includes(url.hostname)))
    );
  });

export const operationsRunbookInput = z
  .object({
    id: resourceId,
    label,
    tenantId: resourceId,
    projectIds: z.array(resourceId).min(1).max(100),
    service: scopedName,
    environment: scopedName,
    endpoint,
    credentialEnv: envName,
    setting: scopedName,
    allowedValues: z.array(z.boolean()).min(1).max(2),
    risk: z.enum(['medium', 'high']),
    impact: z.string().trim().min(1).max(800),
    recovery: operationsRecoveryInput.optional(),
  })
  .strict();

const writeInput = z
  .object({
    revision: strongRevision,
    value: z.boolean(),
    operationId,
    phase: z.enum(['apply', 'rollback']),
  })
  .strict();

const snapshotInput = z
  .object({
    value: z.boolean(),
    operationId: operationId.optional(),
    status: operationStatus.optional(),
  })
  .refine((record) => Boolean(record.operationId) === Boolean(record.status));

export type OperationsRunbook = z.infer<typeof operationsRunbookInput>;
export type RunbookCredentials = (name: string) => string | undefined;
export type RunbookWrite = z.infer<typeof writeInput>;
export type RunbookSnapshot = z.infer<typeof snapshotInput> & {
  revision: string;
};
export type RunbookGatewayErrorCode =
  | 'invalid_runbook'
  | 'unavailable'
  | 'invalid_write'
  | 'stale'
  | 'denied'
  | 'unreachable'
  | 'invalid_response'
  | 'response_too_large'
  | 'timeout'
  | 'unknown';

export class RunbookGatewayError extends Error {
  constructor(readonly code: RunbookGatewayErrorCode) {
    super(code);
  }
}

function bearer(runbook: OperationsRunbook, credentials: RunbookCredentials) {
  const credential = credentials(runbook.credentialEnv);
  return credential &&
    credential.length <= 4_103 &&
    /^Bearer [A-Za-z0-9._~+/-]+=*$/.test(credential)
    ? credential
    : undefined;
}

export function runbookAvailable(
  runbook: OperationsRunbook,
  credentials: RunbookCredentials,
) {
  return Boolean(bearer(runbook, credentials));
}

async function readBoundedBody(response: Response): Promise<unknown> {
  if (!response.body) throw new RunbookGatewayError('invalid_response');
  if (Number(response.headers.get('content-length')) > maxResponseBytes) {
    await response.body.cancel();
    throw new RunbookGatewayError('response_too_large');
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > maxResponseBytes) {
        await reader.cancel();
        throw new RunbookGatewayError('response_too_large');
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  try {
    return JSON.parse(
      Buffer.concat(chunks, length).toString('utf8'),
    ) as unknown;
  } catch {
    throw new RunbookGatewayError('invalid_response');
  }
}

async function request(
  runbook: OperationsRunbook,
  credentials: RunbookCredentials,
  write?: RunbookWrite,
): Promise<RunbookSnapshot> {
  const parsed = operationsRunbookInput.safeParse(runbook);
  if (!parsed.success) throw new RunbookGatewayError('invalid_runbook');
  const configured = parsed.data;
  const credential = bearer(configured, credentials);
  if (!credential) {
    throw new RunbookGatewayError('unavailable');
  }
  if (
    write?.phase === 'apply' &&
    !configured.allowedValues.includes(write.value)
  ) {
    throw new RunbookGatewayError('invalid_write');
  }

  const headers: Record<string, string> = {
    accept: 'application/json',
    authorization: credential,
  };
  let body: string | undefined;
  if (write) {
    headers['content-type'] = 'application/json';
    headers['if-match'] = write.revision;
    headers['idempotency-key'] = write.phase + ':' + write.operationId;
    body = JSON.stringify({
      setting: configured.setting,
      value: write.value,
      operationId: write.operationId,
      phase: write.phase,
    });
  }
  const signal = AbortSignal.timeout(timeoutMs);
  try {
    const response = await fetch(configured.endpoint, {
      method: write ? 'POST' : 'GET',
      headers,
      body,
      redirect: 'error',
      signal,
    });
    if (!response.ok) {
      await response.body?.cancel();
      if (response.status === 401 || response.status === 403) {
        throw new RunbookGatewayError('denied');
      }
      if (write && response.status === 412)
        throw new RunbookGatewayError('stale');
      throw new RunbookGatewayError('unreachable');
    }
    const revision = strongRevision.safeParse(response.headers.get('etag'));
    if (!revision.success) {
      await response.body?.cancel();
      throw new RunbookGatewayError('invalid_response');
    }
    const snapshot = snapshotInput.safeParse(await readBoundedBody(response));
    if (!snapshot.success) throw new RunbookGatewayError('invalid_response');
    const record = snapshot.data;
    if (
      write &&
      (record.operationId !== write.operationId ||
        (record.status === 'applied' &&
          (record.value !== write.value || revision.data === write.revision)))
    ) {
      throw new RunbookGatewayError('invalid_response');
    }
    return { ...record, revision: revision.data };
  } catch (error) {
    const code =
      error instanceof RunbookGatewayError
        ? error.code
        : signal.aborted
          ? 'timeout'
          : 'unreachable';
    // Only documented authorization and precondition rejections prove no write.
    throw new RunbookGatewayError(
      write && code !== 'stale' && code !== 'denied' ? 'unknown' : code,
    );
  }
}

export function readRunbookState(
  runbook: OperationsRunbook,
  credentials: RunbookCredentials,
) {
  return request(runbook, credentials);
}

export async function writeRunbookState(
  runbook: OperationsRunbook,
  credentials: RunbookCredentials,
  input: RunbookWrite,
) {
  const write = writeInput.safeParse(input);
  if (!write.success) throw new RunbookGatewayError('invalid_write');
  return request(runbook, credentials, write.data);
}
