import {
  aggregateCollabStatus,
  applyCollabDependencies,
  createCollabPlanFromMentions,
  markChildStatus,
  selectFailedChildrenForRetry,
} from './group-collab-tasks';

describe('group-collab-tasks (E11)', () => {
  it('creates parent/children from multi-@ and aggregates partial failure', () => {
    let plan = createCollabPlanFromMentions({
      messageId: 'm1',
      agentIds: ['a1', 'a2', 'a1'],
      title: '联调检查',
    });
    expect(plan.children).toHaveLength(2);
    plan = applyCollabDependencies(plan, [
      { fromAgentId: 'a1', toAgentId: 'a2' },
    ]);
    expect(plan.children.find((c) => c.assigneeAgentId === 'a2')?.dependsOnTaskIds).toHaveLength(
      1,
    );

    plan = markChildStatus(plan, plan.children[0]!.taskId, {
      status: 'succeeded',
      resultSummary: 'ok',
    });
    plan = markChildStatus(plan, plan.children[1]!.taskId, {
      status: 'failed',
      failureReason: 'timeout',
    });
    const agg = aggregateCollabStatus(plan);
    expect(agg.status).toBe('blocked');
    expect(agg.failed).toBe(1);
    expect(agg.takeoverUrl).toContain('parent=');
    expect(selectFailedChildrenForRetry(plan)).toHaveLength(1);
  });
});
