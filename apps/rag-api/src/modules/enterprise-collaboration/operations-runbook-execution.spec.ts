import { executeApprovedRunbook } from './operations-runbook-execution';
import {
  readRunbookState,
  RunbookGatewayError,
  writeRunbookState,
  type OperationsRunbook,
} from './operations-runbook-gateway';

jest.mock('./operations-runbook-gateway', () => ({
  ...jest.requireActual<object>('./operations-runbook-gateway'),
  readRunbookState: jest.fn(),
  writeRunbookState: jest.fn(),
}));

const read = jest.mocked(readRunbookState);
const write = jest.mocked(writeRunbookState);
const target: OperationsRunbook = {
  id: 'maintenance',
  label: 'Maintenance',
  tenantId: 'tenant',
  projectIds: ['project'],
  service: 'gateway',
  environment: 'isolated',
  endpoint: 'http://127.0.0.1:1/control',
  credentialEnv: 'GATEWAY_TEST_TOKEN',
  setting: 'maintenance',
  allowedValues: [true],
  risk: 'high',
  impact: 'Toggles maintenance mode',
};
const credentials = () => undefined;
const plan = { id: 'run-1', revision: '"v1"', before: false, after: true };
const verify = jest.fn<Promise<void>, []>();

beforeEach(() => {
  jest.resetAllMocks();
  read.mockResolvedValue({ revision: plan.revision, value: plan.before });
  verify.mockResolvedValue(undefined);
});

it('validates permissions and an exact resource version before changing the target', async () => {
  verify.mockRejectedValueOnce(new Error('revoked'));
  await expect(
    executeApprovedRunbook(target, plan, credentials, verify),
  ).resolves.toMatchObject({
    status: 'failed',
    code: 'authorization_changed',
  });
  read.mockResolvedValueOnce({ revision: '"concurrent"', value: false });
  await expect(
    executeApprovedRunbook(target, plan, credentials, verify),
  ).resolves.toMatchObject({
    status: 'failed',
    code: 'target_changed',
  });
  expect(write).not.toHaveBeenCalled();
});

it('uses an approved operation ID and strong conditional revision', async () => {
  write.mockResolvedValueOnce({
    revision: '"v2"',
    value: true,
    operationId: plan.id,
    status: 'applied',
  });
  await expect(
    executeApprovedRunbook(target, plan, credentials, verify),
  ).resolves.toMatchObject({
    status: 'applied',
    applied: { revision: '"v2"', value: true },
  });
  expect(write).toHaveBeenCalledWith(target, credentials, {
    operationId: plan.id,
    revision: '"v1"',
    value: true,
    phase: 'apply',
  });
});

it('rolls back an identified partial failure against its resulting revision', async () => {
  write
    .mockResolvedValueOnce({
      revision: '"v2"',
      value: true,
      operationId: plan.id,
      status: 'failed',
    })
    .mockResolvedValueOnce({
      revision: '"v3"',
      value: false,
      status: 'applied',
    });
  await expect(
    executeApprovedRunbook(target, plan, credentials, verify),
  ).resolves.toMatchObject({
    status: 'rolled_back',
    applied: { revision: '"v2"' },
    rollback: { revision: '"v3"' },
  });
  const rollback = write.mock.calls[1][2];
  expect(rollback.operationId).toMatch(/^[a-f0-9]{64}$/);
  expect(rollback).toMatchObject({
    revision: '"v2"',
    value: false,
    phase: 'rollback',
  });
  expect(verify).toHaveBeenCalledTimes(2);
});

it('leaves ambiguous writes unknown without a blind retry or rollback', async () => {
  write.mockRejectedValueOnce(new RunbookGatewayError('unknown'));
  read
    .mockResolvedValueOnce({ revision: plan.revision, value: false })
    .mockResolvedValueOnce({
      revision: '"different-operation"',
      value: true,
      operationId: 'other',
      status: 'applied',
    });
  await expect(
    executeApprovedRunbook(target, plan, credentials, verify),
  ).resolves.toEqual({
    status: 'unknown',
    code: 'unknown',
  });
  expect(write).toHaveBeenCalledTimes(1);
  expect(read).toHaveBeenCalledTimes(2);
});

it('keeps a precondition rejection and revoked rollback from overwriting another change', async () => {
  write.mockRejectedValueOnce(new RunbookGatewayError('stale'));
  await expect(
    executeApprovedRunbook(target, plan, credentials, verify),
  ).resolves.toMatchObject({
    status: 'failed',
    code: 'stale',
  });
  write.mockResolvedValueOnce({
    revision: '"v2"',
    value: true,
    operationId: plan.id,
    status: 'failed',
  });
  verify
    .mockResolvedValueOnce(undefined)
    .mockRejectedValueOnce(new Error('revoked'));
  await expect(
    executeApprovedRunbook(target, plan, credentials, verify),
  ).resolves.toMatchObject({
    status: 'unknown',
    code: 'rollback_authorization_changed',
  });
  expect(write).toHaveBeenCalledTimes(2);
});
