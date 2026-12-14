import { RedisProvider } from './redis.provider';

describe('RedisProvider', () => {
  it('uses an atomic Lua read-delete fallback when GETDEL is unavailable', async () => {
    const client = {
      getdel: jest.fn().mockRejectedValue(new Error('unknown command')),
      eval: jest.fn().mockResolvedValue('payload'),
      get: jest.fn(),
      del: jest.fn(),
    };
    const provider = new RedisProvider({ get: jest.fn() } as never);
    Object.assign(provider, { client, enabled: true });

    await expect(provider.getdel('sse-ticket:key')).resolves.toBe('payload');
    expect(client.eval).toHaveBeenCalledWith(
      expect.stringContaining("redis.call('get', KEYS[1])"),
      1,
      'sse-ticket:key',
    );
    expect(client.get).not.toHaveBeenCalled();
    expect(client.del).not.toHaveBeenCalled();
  });

  it('surfaces strict persistence failures instead of returning an empty value', async () => {
    const client = {
      get: jest.fn().mockRejectedValue(new Error('connection lost')),
    };
    const provider = new RedisProvider({ get: jest.fn() } as never);
    Object.assign(provider, { client, enabled: true });

    await expect(provider.getRequired('checkpoint:key')).rejects.toThrow(
      'connection lost',
    );
    expect(provider.isEnabled()).toBe(false);
  });

  it('conditionally updates the expected value and preserves an expiring TTL', async () => {
    const client = { eval: jest.fn().mockResolvedValue(1) };
    const provider = new RedisProvider({ get: jest.fn() } as never);
    Object.assign(provider, { client, enabled: true });

    await expect(
      provider.compareAndSetRequired('prefs:key', null, '{"muted":true}', 60),
    ).resolves.toBe(true);
    expect(client.eval).toHaveBeenCalledWith(
      expect.stringContaining(
        "redis.call('set', KEYS[1], ARGV[3], 'EX', ARGV[4])",
      ),
      1,
      'prefs:key',
      '1',
      '',
      '{"muted":true}',
      '60',
    );
  });

  it('returns a monotonic fencing counter for workspace task leases', async () => {
    const client = { incr: jest.fn().mockResolvedValueOnce(4).mockResolvedValueOnce(5) };
    const provider = new RedisProvider({ get: jest.fn() } as never);
    Object.assign(provider, { client, enabled: true });

    await expect(provider.incrementRequired('workspace:fence')).resolves.toBe(4);
    await expect(provider.incrementRequired('workspace:fence')).resolves.toBe(5);
    expect(client.incr).toHaveBeenCalledTimes(2);
    expect(provider.isEnabled()).toBe(true);
  });
});
