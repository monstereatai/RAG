import {
  derivePlanBatches,
  savePlanChange,
  selectiveExecuteAfterPlanChange,
} from './project-plan-collab';

describe('project-plan-collab (G08)', () => {
  it('batches by dependency and versions plan changes', () => {
    const tasks = [
      {
        taskId: 't1',
        title: '调研',
        status: 'pending' as const,
        dependsOnTaskIds: [],
      },
      {
        taskId: 't2',
        title: '设计',
        status: 'pending' as const,
        dependsOnTaskIds: ['t1'],
      },
      {
        taskId: 't3',
        title: '并行数据',
        status: 'pending' as const,
        dependsOnTaskIds: [],
      },
    ];
    expect(derivePlanBatches(tasks)).toEqual([['t1', 't3'], ['t2']]);
    const version = savePlanChange({
      previous: {
        version: 1,
        reason: 'init',
        affectedTaskIds: [],
        tasks,
        savedAt: '2026-11-30T00:00:00.000Z',
      },
      nextTasks: tasks.map((task) =>
        task.taskId === 't2'
          ? { ...task, assignee: 'ui', dueAt: '2026-12-01' }
          : task,
      ),
      reason: '调整设计负责人',
    });
    expect(version.version).toBe(2);
    expect(version.affectedTaskIds).toEqual(['t2']);
    const next = selectiveExecuteAfterPlanChange({
      tasks: version.tasks.map((task) =>
        task.taskId === 't1' ? { ...task, status: 'succeeded' } : task,
      ),
      affectedTaskIds: version.affectedTaskIds,
    });
    expect(next.find((task) => task.taskId === 't1')?.status).toBe('succeeded');
    expect(next.find((task) => task.taskId === 't2')?.status).toBe('pending');
  });
});
