import { CollaborationGroupsController } from './enterprise-collaboration.controller';

describe('group stream authorization lifetime', () => {
  beforeEach(() => {
    jest.useFakeTimers({ now: 100_000 });
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  async function open(exp?: number, latency = 0) {
    const actor = { tenantId: 'tenant', userId: 'member' };
    const user = { ...actor, username: 'member', role: 'user' as const, exp };
    const access = {
      authenticate: jest.fn().mockResolvedValue(actor),
      requireTenantMember: jest.fn().mockResolvedValue(undefined),
    };
    const groups = {
      detail: jest.fn().mockResolvedValue({}),
      listMessages: jest.fn(async () => {
        if (latency) await new Promise((resolve) => setTimeout(resolve, latency));
        return { items: [{ sequence: '1' }] };
      }),
    };
    const controller = new CollaborationGroupsController(
      access as never,
      groups as never,
      {} as never,
      {} as never,
    );
    const events = await controller.followMessages(user, 'group', '0', undefined);
    const observer = { next: jest.fn(), complete: jest.fn() };
    const subscription = events.subscribe(observer);
    return { observer, subscription, groups };
  }

  it('ends at JWT expiry so a reconnect can refresh the token', async () => {
    const { observer, groups } = await open(101);
    await jest.advanceTimersByTimeAsync(3000);
    expect(observer.next).toHaveBeenCalledTimes(1);
    expect(observer.complete).toHaveBeenCalledTimes(1);
    expect(groups.listMessages).toHaveBeenCalledTimes(1);
  });

  it('drops an in-flight page that arrives after expiry', async () => {
    const { observer } = await open(101, 1200);
    await jest.advanceTimersByTimeAsync(1500);
    expect(observer.next).not.toHaveBeenCalled();
    expect(observer.complete).toHaveBeenCalledTimes(1);
  });

  it('does not start a read if authorization expired during setup', async () => {
    const { observer, groups } = await open(100);
    await jest.advanceTimersByTimeAsync(1);
    expect(groups.listMessages).not.toHaveBeenCalled();
    expect(observer.complete).toHaveBeenCalledTimes(1);
  });

  it('retains the one minute cap for identities without a JWT deadline', async () => {
    const { observer } = await open();
    await jest.advanceTimersByTimeAsync(60_000);
    expect(observer.next).toHaveBeenCalledTimes(24);
    expect(observer.complete).toHaveBeenCalledTimes(1);
  });
});
