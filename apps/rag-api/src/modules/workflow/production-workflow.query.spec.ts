import { ProductionWorkflowQuery } from './production-workflow.query';

describe('ProductionWorkflowQuery', () => {
  describe('assertOwnedThread', () => {
    it('allows the pending workflow owner before the first checkpoint is saved', async () => {
      const stateError = new Error('workflow not found');
      const query = new ProductionWorkflowQuery({
        state: {
          getOwnedState: jest.fn().mockRejectedValue(stateError),
        },
        pendingStates: new Map([
          ['thread-1', { userId: 'owner-1' }],
        ]),
      } as never);

      await expect(query.assertOwnedThread('thread-1', 'owner-1')).resolves.toBeUndefined();
    });

    it('preserves the ownership error for a different user', async () => {
      const stateError = new Error('workflow not found');
      const query = new ProductionWorkflowQuery({
        state: {
          getOwnedState: jest.fn().mockRejectedValue(stateError),
        },
        pendingStates: new Map([
          ['thread-1', { userId: 'owner-1' }],
        ]),
      } as never);

      await expect(query.assertOwnedThread('thread-1', 'other-user')).rejects.toBe(stateError);
    });
  });
});
