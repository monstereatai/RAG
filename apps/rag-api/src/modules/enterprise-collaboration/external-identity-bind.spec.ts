import {
  ExternalIdentityBindError,
  ExternalIdentityBinder,
} from './external-identity-bind';

describe('external-identity-bind (J02)', () => {
  it('enforces unique org bind and safe unbound guidance', () => {
    const binder = new ExternalIdentityBinder();
    binder.bindOrg({
      channel: 'dingtalk',
      externalOrgId: 'corp-a',
      tenantId: 't-a',
    });
    expect(() =>
      binder.bindOrg({
        channel: 'dingtalk',
        externalOrgId: 'corp-a',
        tenantId: 't-b',
      }),
    ).toThrow(/already bound/);
    binder.mapUser({
      channel: 'dingtalk',
      externalOrgId: 'corp-a',
      externalUserId: 'e1',
      userId: 'u1',
      active: true,
    });
    expect(
      binder.resolveUser({
        channel: 'dingtalk',
        externalOrgId: 'corp-a',
        externalUserId: 'e1',
      }),
    ).toEqual({ tenantId: 't-a', userId: 'u1' });
    binder.revokeOrg('dingtalk', 'corp-a');
    expect(() =>
      binder.resolveUser({
        channel: 'dingtalk',
        externalOrgId: 'corp-a',
        externalUserId: 'e1',
      }),
    ).toThrow(ExternalIdentityBindError);
  });
});
