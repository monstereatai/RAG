import {
  assertRegisteredBusinessTool,
  assertToolKnown,
  listBusinessTools,
} from './business-tool-registry';

describe('business-tool-registry (F02)', () => {
  it('registers schema/risk metadata and rejects unknowns', () => {
    expect(listBusinessTools().length).toBeGreaterThan(0);
    expect(assertRegisteredBusinessTool('ecommerce.write').requiresApproval).toBe(
      true,
    );
    expect(() => assertRegisteredBusinessTool('nope')).toThrow(/unknown/);
    expect(() => assertToolKnown('citation_validate')).not.toThrow();
    expect(() => assertToolKnown('totally-missing')).toThrow(/unregistered/);
  });
});
