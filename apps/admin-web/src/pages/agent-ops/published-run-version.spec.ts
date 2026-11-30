import { resolveRunVersion } from './published-run-version';

describe('published-run-version (C02.05)', () => {
  const published = { templateId: 'wf-1', publishedVersion: 3 };

  it('pins published version and keeps legacy entry compatible', () => {
    expect(
      resolveRunVersion(published, { templateId: 'wf-1', version: 3 }),
    ).toEqual({
      templateId: 'wf-1',
      version: 3,
      legacyFallback: false,
    });
    expect(resolveRunVersion(published, { templateId: 'wf-1' })).toEqual({
      templateId: 'wf-1',
      version: 3,
      legacyFallback: true,
    });
    expect(() =>
      resolveRunVersion(published, { templateId: 'wf-1', version: 2 }),
    ).toThrow(/not the published version/);
  });
});
