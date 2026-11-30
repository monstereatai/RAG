import { decideRiskAction, riskForBusinessTool } from './operation-risk-policy';

describe('operation-risk-policy (K02)', () => {
  it('uses server risk and denies low-privilege high-risk approval', () => {
    expect(riskForBusinessTool('ecommerce.query')).toBe('read');
    expect(riskForBusinessTool('ecommerce.write')).toBe('sensitive_write');
    expect(
      decideRiskAction({
        risk: 'sensitive_write',
        actorCanApprove: false,
        promptClaimsRisk: 'read',
      }),
    ).toBe('deny');
    expect(
      decideRiskAction({
        risk: 'sensitive_write',
        actorCanApprove: true,
      }),
    ).toBe('approve');
  });
});
