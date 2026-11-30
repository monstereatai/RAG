import { createRunCorrelation, mergeRunCorrelation } from './run-correlation';

describe('run-correlation (O08.01)', () => {
  it('creates a stable correlation id and merges without widening the root id', () => {
    const first = createRunCorrelation({
      runId: 'run-1',
      threadId: 'thread-1',
      messageId: 'msg-1',
    });
    expect(first.correlationId.length).toBeGreaterThan(4);
    expect(first.runId).toBe('run-1');

    const merged = mergeRunCorrelation(first, {
      taskId: 'task-1',
      correlationId: 'should-not-replace',
    });
    expect(merged.correlationId).toBe(first.correlationId);
    expect(merged.taskId).toBe('task-1');
    expect(merged.messageId).toBe('msg-1');
  });
});
