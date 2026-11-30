import { assertNoSecretLeaks, scanSecretLeaks } from './secret-leak-scan';

describe('secret-leak-scan (O05.05)', () => {
  it('flags log / model / bundle-like secret material', () => {
    expect(
      scanSecretLeaks('api_key=synthetic-fixture-value-0123456789'),
    ).toContain('generic_api_key_assignment');
    expect(
      scanSecretLeaks(
        '-----BEGIN PRIVATE KEY-----\nabc\n-----END PRIVATE KEY-----',
      ),
    ).toContain('private_key_block');
    expect(() =>
      assertNoSecretLeaks('safe policy text without credentials'),
    ).not.toThrow();
  });
});
