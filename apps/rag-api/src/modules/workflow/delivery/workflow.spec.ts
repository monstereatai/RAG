import { createHash } from 'node:crypto';
import { planChanges } from './scheduler';
import {
  runCodingChange,
  assessCandidate,
  deliveryView,
  type Candidate,
  type CheckReport,
} from './workflow';
import type { CodingTask } from './coding-harness';
import type { ChangeSpec } from './runtime';

const body = {
  changeId: 'change',
  revision: 1,
  handoffDigest: 'snapshot',
  sources: [],
  baseCommit: 'base',
  acceptanceIds: ['a'],
  writePaths: ['src'],
  requiredChecks: ['lint', 'test'],
  responsibilities: ['frontend'],
};
const spec = {
  ...body,
  digest: createHash('sha256').update(JSON.stringify(body)).digest('hex'),
} as unknown as ChangeSpec;
const candidate: Candidate = {
  digest: 'candidate',
  specDigest: spec.digest,
  revision: 'revision',
  commit: 'commit',
  environment: 'test',
  checkBatchId: 'batch',
};
const reports: CheckReport[] = spec.requiredChecks.map((name) => ({
  candidateDigest: candidate.digest,
  checkBatchId: 'batch',
  environment: 'test',
  name,
  status: 'passed',
  evidenceId: name,
}));

describe('V1 delivery', () => {
  it('does not allocate a coding worker for product-only reviews', () => {
    expect(
      deliveryView({
        threadId: 'thread',
        revisionNumber: 2,
        selectedRoles: ['product'],
        status: 'completed',
      }),
    ).toMatchObject({ changes: [], codeDeliveryStatus: 'not_applicable' });
  });

  it('requires independent review even after all checks pass', () => {
    expect(assessCandidate(spec, candidate, reports)).toBe('awaiting_review');
    expect(
      assessCandidate({ ...spec, digest: 'new' }, candidate, reports),
    ).toBe('blocked');
    expect(
      assessCandidate({ ...spec, requiredChecks: [] }, candidate, reports),
    ).toBe('blocked');
    expect(assessCandidate(spec, candidate, [...reports, reports[0]])).toBe(
      'incomplete',
    );
  });

  it.each([
    [{ candidateDigest: 'old' }, 'incomplete'],
    [{ environment: 'other' }, 'incomplete'],
    [{ checkBatchId: 'old' }, 'incomplete'],
    [{ evidenceId: '' }, 'incomplete'],
    [{ status: 'skipped' }, 'incomplete'],
    [{ status: 'failed' }, 'triage'],
    [{ status: 'infra_error' }, 'recover_environment'],
  ] as const)('handles %j', (patch, expected) => {
    expect(
      assessCandidate(spec, candidate, [
        reports[0],
        { ...reports[1], ...patch },
      ]),
    ).toBe(expected);
  });

  it('binds a candidate to a content revision and validates check batches', () => {
    expect(assessCandidate(spec, { ...candidate, revision: '' }, reports)).toBe(
      'blocked',
    );
    expect(
      assessCandidate(
        { ...spec, requiredChecks: ['lint', 'lint'] },
        candidate,
        reports,
      ),
    ).toBe('blocked');
    expect(
      assessCandidate(
        spec,
        candidate,
        reports.map((report) =>
          report.name === 'test' ? { ...report, evidenceId: '   ' } : report,
        ),
      ),
    ).toBe('incomplete');
  });
});

it('hands one verified change to the registry and stops on stale or cancelled work', async () => {
  const plan = planChanges('change', 1, ['frontend', 'backend']);
  const task: CodingTask = {
    taskId: 't',
    runId: 'r',
    threadId: 'change',
    ownerUserId: 'owner',
    role: 'frontend',
    attempt: 1,
    workspaceId: 'w',
    leaseId: 'l',
    allowedTools: [],
    artifactIds: [],
    instruction: 'implement the approved change',
    spec,
  };
  const result = {
    taskId: 't',
    specDigest: spec.digest,
    revision: 'revision',
    commit: 'commit',
    changedPaths: ['src/a'],
    selfCheckReports: ['lint:passed'],
  };
  const harness = { execute: jest.fn().mockResolvedValue(result) };
  const registry = { register: jest.fn().mockResolvedValue(candidate) };
  const controller = new AbortController();
  const run = () =>
    runCodingChange(plan, task, harness, registry, controller.signal);
  await expect(run()).resolves.toEqual(candidate);

  harness.execute.mockResolvedValueOnce({ ...result, specDigest: 'stale' });
  await expect(run()).rejects.toThrow('Invalid coding handoff');

  harness.execute.mockResolvedValueOnce({ ...result, changedPaths: ['lib/a'] });
  await expect(run()).rejects.toThrow('Invalid coding handoff');

  harness.execute.mockResolvedValueOnce({ ...result, changedPaths: [] });
  await expect(run()).rejects.toThrow('Invalid coding handoff');

  harness.execute.mockResolvedValueOnce({
    ...result,
    revision: '',
    commit: undefined,
  });
  await expect(run()).rejects.toThrow('Invalid coding handoff');

  registry.register.mockResolvedValueOnce({ ...candidate, revision: 'other' });
  harness.execute.mockResolvedValueOnce(result);
  await expect(run()).rejects.toThrow(
    'Candidate does not match coding handoff',
  );

  controller.abort();
  await expect(run()).rejects.toThrow();
  expect(harness.execute).toHaveBeenCalledTimes(6);
});
