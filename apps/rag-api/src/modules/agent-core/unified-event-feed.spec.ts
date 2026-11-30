import { appendFeedEvent } from './unified-event-feed';

describe('unified-event-feed (I15)', () => {
  it('enforces increasing sequence within a run scope', () => {
    const feed = appendFeedEvent([], { runId: 'r1', type: 'start' });
    const next = appendFeedEvent(feed, { runId: 'r1', type: 'delta' });
    expect(next[1]?.sequence).toBe(2);
    expect(() =>
      appendFeedEvent(next, { runId: 'r2', type: 'other' }),
    ).toThrow(/run_scope/);
  });
});
