import { createHash } from 'node:crypto';
import { ToolExecutionService } from './tool-execution.service';
import { toolRegistry } from './tool-registry';

describe('ToolExecutionService', () => {
  type Event = { eventType: string };

  const createEventRecorder = () => {
    const events: Event[] = [];
    const emit = jest.fn((event: Event) => {
      events.push(event);
      return Promise.resolve(undefined);
    });
    return { emit, events };
  };

  const allowedPolicyDecision = (toolName: string) => {
    const entry = toolRegistry.find((item) => item.name === toolName);
    return {
      allowed: true,
      requiresApproval: Boolean(
        entry?.requiresApproval ||
        entry?.permission === 'write' ||
        entry?.risk === 'high',
      ),
      reason: 'allowed by test policy',
      entry,
    };
  };

  const createService = () => {
    const { emit, events } = createEventRecorder();
    const policy = {
      decide: jest.fn().mockImplementation(allowedPolicyDecision),
    };
    const service = new ToolExecutionService(
      policy,
      { emit } as never,
      {
        isEnabled: () => false,
        get: jest.fn(),
        setIfAbsent: jest.fn(),
        set: jest.fn(),
        setRequired: jest.fn(),
      } as never,
    );
    return { service, emit, events, policy };
  };

  it('writes a call event before the immutable result event', async () => {
    const { service, events } = createService();
    const output = await service.execute({
      toolName: 'dashscope_rerank',
      threadId: 'thread-1',
      mode: 'simple',
      execute: () => Promise.resolve({ ok: true }),
    });
    expect(output.status).toBe('success');
    expect(events.map((event) => event.eventType)).toEqual([
      'tool.call',
      'tool.result',
    ]);
  });

  it('fails closed when a write tool has no approval', async () => {
    const { service, policy } = createService();
    policy.decide.mockReturnValue({ allowed: true, requiresApproval: true });
    const output = await service.execute({
      toolName: 'artifact_generate',
      threadId: 'thread-1',
      mode: 'production',
      approvalPolicy: 'required',
      execute: () => Promise.resolve('not-run'),
    });
    expect(output.status).toBe('blocked');
  });

  it('recovers a completed idempotent write without executing it twice', async () => {
    const { emit, events } = createEventRecorder();
    const execute = jest.fn();
    const keyRef = createHash('sha256').update('artifact-key').digest('hex');
    const scopeFingerprint = createHash('sha256')
      .update(`legacy\0thread-1\0artifact_generate\0${keyRef}`)
      .digest('hex');
    const redisStateKey = `tool-execution:scope:{${scopeFingerprint}}:state`;
    const redisLeaseKey = `tool-execution:scope:{${scopeFingerprint}}:lease`;
    const redisResultKey = `tool-execution:scope:{${scopeFingerprint}}:result`;
    const service = new ToolExecutionService(
      {
        decide: jest.fn().mockImplementation(allowedPolicyDecision),
      },
      { emit } as never,
      {
        isEnabled: () => true,
        get: jest.fn().mockResolvedValue('completed:{"id":"artifact-1"}'),
        getRequired: jest.fn((key: string) => {
          if (key === 'tool-execution:artifact-key') return null;
          if (key === redisStateKey)
            return `completed:${scopeFingerprint}:${'a'.repeat(64)}:stored`;
          if (key === redisLeaseKey) return null;
          if (key === redisResultKey) return '{"id":"artifact-1"}';
          return null;
        }),
        setIfAbsent: jest.fn(),
        set: jest.fn(),
        setRequired: jest.fn(),
      } as never,
    );
    const result = await service.execute({
      toolName: 'artifact_generate',
      threadId: 'thread-1',
      mode: 'production',
      approvalPolicy: 'auto',
      sideEffect: true,
      idempotencyKey: 'artifact-key',
      execute,
    });
    expect(result).toMatchObject({
      status: 'recovered',
      output: { id: 'artifact-1' },
    });
    expect(execute).not.toHaveBeenCalled();
    expect(events.map((event) => event.eventType)).toContain(
      'approval.auto_granted',
    );
  });

  it('returns unknown when a side effect completes but its idempotency marker is not confirmed', async () => {
    const { emit, events } = createEventRecorder();
    const execute = jest.fn().mockResolvedValue({ id: 'artifact-2' });
    const service = new ToolExecutionService(
      {
        decide: jest.fn().mockImplementation(allowedPolicyDecision),
      },
      { emit } as never,
      {
        isEnabled: () => true,
        get: jest.fn().mockResolvedValue(null),
        getRequired: jest.fn().mockResolvedValue(null),
        setIfAbsent: jest.fn().mockResolvedValue(true),
        set: jest.fn(),
        setRequired: jest.fn().mockResolvedValue(false),
        acquireDurableExecutionRequired: jest.fn().mockResolvedValue(true),
        compareAndTransitionWithLeaseAndResultRequired: jest
          .fn()
          .mockResolvedValue(false),
        compareAndTransitionWithLeaseRequired: jest
          .fn()
          .mockResolvedValue(true),
      } as never,
    );

    const result = await service.execute({
      toolName: 'artifact_generate',
      threadId: 'thread-1',
      mode: 'production',
      approvalPolicy: 'auto',
      sideEffect: true,
      idempotencyKey: 'artifact-key',
      execute,
    });

    expect(result.status).toBe('unknown');
    expect(execute).toHaveBeenCalledTimes(1);
    expect(events.at(-1)?.eventType).toBe('tool.unknown');
  });

  it('blocks side effects when Redis cannot provide an idempotency lock', async () => {
    const { service } = createService();
    const execute = jest.fn().mockResolvedValue('not-run');
    const result = await service.execute({
      toolName: 'artifact_generate',
      threadId: 'thread-1',
      mode: 'production',
      sideEffect: true,
      execute,
    });

    expect(result.status).toBe('blocked');
    expect(execute).not.toHaveBeenCalled();
  });
});
