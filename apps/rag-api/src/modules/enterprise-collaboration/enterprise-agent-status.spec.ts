import { resolveEnterpriseAgentStatus } from './enterprise-agent-status';

describe('resolveEnterpriseAgentStatus (D06)', () => {
  const now = Date.parse('2026-11-30T12:00:00.000Z');

  it('does not invent online when there is no heartbeat or task signal', () => {
    expect(
      resolveEnterpriseAgentStatus({ enabled: true, nowMs: now }),
    ).toMatchObject({
      lifecycle: 'enabled',
      load: 'unknown',
      summary: expect.stringContaining('未知'),
    });
  });

  it('marks disabled and maintenance explicitly', () => {
    expect(
      resolveEnterpriseAgentStatus({ enabled: false, nowMs: now }),
    ).toMatchObject({ lifecycle: 'disabled' });
    expect(
      resolveEnterpriseAgentStatus({
        enabled: true,
        maintenance: true,
        nowMs: now,
      }),
    ).toMatchObject({ lifecycle: 'maintenance' });
  });

  it('derives busy/idle from real task counts with fresh heartbeat', () => {
    const lastSeenAt = '2026-11-30T11:59:00.000Z';
    expect(
      resolveEnterpriseAgentStatus({
        enabled: true,
        activeTaskCount: 2,
        lastSeenAt,
        nowMs: now,
      }),
    ).toMatchObject({ load: 'busy', activeTaskCount: 2 });
    expect(
      resolveEnterpriseAgentStatus({
        enabled: true,
        activeTaskCount: 0,
        lastSeenAt,
        nowMs: now,
      }),
    ).toMatchObject({ load: 'idle', activeTaskCount: 0 });
  });

  it('treats stale heartbeat as unknown load', () => {
    expect(
      resolveEnterpriseAgentStatus({
        enabled: true,
        activeTaskCount: 0,
        lastSeenAt: '2026-11-30T10:00:00.000Z',
        nowMs: now,
      }),
    ).toMatchObject({ load: 'unknown', summary: expect.stringContaining('过期') });
  });
});
