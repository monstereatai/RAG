import { ConflictException } from '@nestjs/common';
import { TaskRunCoordinatorService } from './task-run-coordinator.service';

describe('TaskRunCoordinatorService (I06)', () => {
  it('separates taskId from attempt runIds and preserves historical reports across retries', () => {
    const coordinator = new TaskRunCoordinatorService();
    const { task, attempt: run1 } = coordinator.createTaskWithInitialRun({
      taskId: 'task-ops-1',
      runId: 'run-1',
      tenantId: 'tenant-1',
      ownerUserId: 'user-1',
      threadId: 'thread-1',
      goal: '生成项目周报并归档',
      executor: 'workflow',
      source: 'group:proj-1',
    });

    expect(task.taskId).toBe('task-ops-1');
    expect(run1.attemptNumber).toBe(1);

    coordinator.completeAttempt('run-1', {
      status: 'completed',
      resultSummary: 'v1 report ready',
      reportRef: 'artifact://report-v1',
    });

    // Followup / retry creates run-2 without overwriting run-1
    const run2 = coordinator.createRetryAttempt({
      taskId: 'task-ops-1',
      runId: 'run-2',
      triggerReason: 'followup',
      source: 'group:proj-1:followup',
    });
    expect(run2.attemptNumber).toBe(2);

    coordinator.completeAttempt('run-2', {
      status: 'failed',
      error: 'LLM rate limit',
    });

    const summary = coordinator.getTaskSummary('task-ops-1');
    expect(summary.totalAttempts).toBe(2);
    expect(summary.currentAttempt?.runId).toBe('run-2');
    expect(summary.currentAttempt?.status).toBe('failed');
    expect(summary.latestCompletedReport).toMatchObject({
      runId: 'run-1',
      attemptNumber: 1,
      reportRef: 'artifact://report-v1',
      resultSummary: 'v1 report ready',
    });

    // Trace back historical run-1
    const traced = coordinator.traceRun('run-1');
    expect(traced.attempt.reportRef).toBe('artifact://report-v1');
    expect(traced.task.taskId).toBe('task-ops-1');
  });

  it('enforces max concurrent attempts and supports cancelling active runs', () => {
    const coordinator = new TaskRunCoordinatorService();
    coordinator.createTaskWithInitialRun({
      taskId: 'task-code-1',
      runId: 'run-active',
      ownerUserId: 'user-1',
      threadId: 'thread-1',
      goal: '修复编译错误',
      executor: 'coding_task',
      source: 'project:p-1',
      maxConcurrentAttempts: 1,
    });

    expect(() =>
      coordinator.createRetryAttempt({ taskId: 'task-code-1' }),
    ).toThrow(ConflictException);

    const cancelled = coordinator.cancelAttempt('run-active', '不再需要');
    expect(cancelled.status).toBe('cancelled');
    expect(cancelled.cancelReason).toBe('不再需要');

    // Now a retry attempt can be created safely
    const run2 = coordinator.createRetryAttempt({
      taskId: 'task-code-1',
      runId: 'run-2',
    });
    expect(run2.attemptNumber).toBe(2);
    expect(run2.status).toBe('queued');
  });
});
