import {
  aggregateUnifiedTasks,
  assignUnifiedTask,
} from './unified-task-center';

describe('unified-task-center (I12/I13)', () => {
  const items = [
    {
      taskId: '1',
      audience: 'project' as const,
      status: 'running',
      title: 'A',
      assigneeKind: 'agent' as const,
      assigneeId: 'a1',
      scopeId: 'p1',
      updatedAt: '2026-11-30T02:00:00.000Z',
    },
    {
      taskId: '2',
      audience: 'group' as const,
      status: 'pending',
      title: 'B',
      assigneeKind: 'human' as const,
      assigneeId: 'u1',
      scopeId: 'g1',
      updatedAt: '2026-11-30T01:00:00.000Z',
    },
  ];

  it('aggregates and assigns without inventing status', () => {
    expect(aggregateUnifiedTasks(items, { audience: 'group' })).toHaveLength(1);
    const assigned = assignUnifiedTask({
      task: items[1]!,
      assigneeKind: 'agent',
      assigneeId: 'a2',
      actorId: 'mgr',
    });
    expect(assigned.assigneeId).toBe('a2');
    expect(assigned.status).toBe('assigned');
  });
});
