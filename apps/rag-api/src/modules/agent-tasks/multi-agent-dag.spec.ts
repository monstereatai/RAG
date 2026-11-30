import { orderDag } from './multi-agent-dag';

describe('multi-agent-dag (I14)', () => {
  it('orders parallel batches and detects cycles', () => {
    expect(
      orderDag([
        { id: 'a', dependsOn: [] },
        { id: 'b', dependsOn: ['a'] },
        { id: 'c', dependsOn: [] },
      ]).batches,
    ).toEqual([['a', 'c'], ['b']]);
    expect(() =>
      orderDag([
        { id: 'a', dependsOn: ['b'] },
        { id: 'b', dependsOn: ['a'] },
      ]),
    ).toThrow(/cycle/);
  });
});
