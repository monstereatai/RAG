import {
  assertPrincipalActive,
  isAgentPrincipal,
  isServicePrincipal,
  PrincipalDisabledError,
} from './principal';

describe('principal (O01.04/O01.05)', () => {
  it('rejects disabled principals and empty ids', () => {
    expect(() =>
      assertPrincipalActive({
        kind: 'user',
        id: 'u-1',
        tenantId: 't-a',
        disabled: true,
      }),
    ).toThrow(PrincipalDisabledError);

    expect(() =>
      assertPrincipalActive({ kind: 'service', id: '', tenantId: 't-a' }),
    ).toThrow(/principal\.id/);
  });

  it('distinguishes service and agent kinds', () => {
    expect(
      isServicePrincipal({ kind: 'service', id: 'svc-1', tenantId: 't-a' }),
    ).toBe(true);
    expect(
      isAgentPrincipal({ kind: 'agent', id: 'ag-1', tenantId: 't-a' }),
    ).toBe(true);
    expect(
      isServicePrincipal({ kind: 'user', id: 'u-1', tenantId: 't-a' }),
    ).toBe(false);
  });
});
