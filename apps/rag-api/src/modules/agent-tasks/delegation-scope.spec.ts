import {
  encodeDelegationMetadata,
  narrowDelegationScope,
  parseDelegationMetadata,
} from './delegation-scope';

describe('delegation-scope (O03.02)', () => {
  it('requires originalActor and rejects widened tool scope', () => {
    expect(() =>
      narrowDelegationScope({ originalActor: '  ' }),
    ).toThrow(/originalActor/);
    expect(() =>
      narrowDelegationScope({
        originalActor: 'manager-1',
        actorAllowedTools: ['a', 'b'],
        delegatedAllowedTools: ['a', 'c'],
      }),
    ).toThrow(/超出原始 actor/);
  });

  it('narrows to the intersection requested by the delegatee', () => {
    expect(
      narrowDelegationScope({
        originalActor: 'manager-1',
        actorAllowedTools: ['a', 'b', 'c'],
        delegatedAllowedTools: ['b'],
      }),
    ).toEqual({
      originalActor: 'manager-1',
      allowedTools: ['b'],
      narrowed: true,
    });
  });

  it('round-trips delegation metadata in description', () => {
    const encoded = encodeDelegationMetadata({
      originalActor: 'u-1',
      allowedTools: ['search'],
      description: '请完成子任务',
    });
    expect(parseDelegationMetadata(encoded)).toEqual({
      originalActor: 'u-1',
      allowedTools: ['search'],
      description: '请完成子任务',
    });
  });
});
