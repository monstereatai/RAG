import {
  appendCommandLogEntry,
  assertSoftDiskUsage,
  commandLogKey,
  parseDiskLimitToBytes,
} from './workspace-command-log';

describe('workspace-command-log (H05.02/H05.03)', () => {
  it('keys and appends bounded history', () => {
    expect(commandLogKey('t1', 'u1', 'ten')).toBe(
      'workspace:cmdlog:v1:ten:u1:t1',
    );
    const entries = appendCommandLogEntry(
      Array.from({ length: 20 }, (_, i) => ({
        at: `2026-11-30T00:00:${String(i).padStart(2, '0')}Z`,
        command: `cmd-${i}`,
        output: 'x',
        exitCode: 0,
        timedOut: false,
        outputTruncated: false,
      })),
      {
        at: '2026-11-30T01:00:00Z',
        command: 'npm run test',
        output: 'ok',
        exitCode: 0,
        timedOut: false,
        outputTruncated: false,
      },
      20,
    );
    expect(entries).toHaveLength(20);
    expect(entries[0]?.command).toBe('cmd-1');
    expect(entries.at(-1)?.command).toBe('npm run test');
  });

  it('parses disk limits and enforces soft budget', () => {
    expect(parseDiskLimitToBytes('8Gi')).toBe(8 * 1024 ** 3);
    expect(parseDiskLimitToBytes('512Mi')).toBe(512 * 1024 ** 2);
    expect(() =>
      assertSoftDiskUsage({ usedBytes: 100, limitLabel: '8Gi' }),
    ).not.toThrow();
    expect(() =>
      assertSoftDiskUsage({
        usedBytes: 9 * 1024 ** 3,
        limitLabel: '8Gi',
      }),
    ).toThrow(/soft_disk_exceeded/);
  });
});
