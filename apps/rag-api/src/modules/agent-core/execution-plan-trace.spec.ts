import { buildExecutionPlanFromEvents } from './execution-plan-trace';

describe('execution-plan-trace (I11)', () => {
  it('builds stages from ordered real events', () => {
    const stages = buildExecutionPlanFromEvents([
      {
        sequence: 2,
        type: 'stage.design',
        role: 'ui',
        dependsOn: ['stage:1'],
        status: 'running',
        summary: '设计稿',
      },
      {
        sequence: 1,
        type: 'tool.call',
        toolName: 'rag.search',
        status: 'succeeded',
        summary: '检索',
      },
    ]);
    expect(stages.map((item) => item.stageId)).toEqual(['stage:1', 'stage:2']);
    expect(stages[0]?.toolCalls).toEqual(['rag.search']);
  });
});
