import { simulateSideEffectFault } from './side-effect-faults';

describe('side-effect-faults (O06.05)', () => {
  const base = {
    receiptId: 'r-f',
    operation: 'tool.write',
    idempotencyKey: 'idem-1',
  };

  it('covers timeout, duplicate, concurrent, and worker crash', () => {
    expect(simulateSideEffectFault('write_ok_no_response', base).next).toBe(
      'query_then_decide',
    );
    expect(
      simulateSideEffectFault('duplicate_callback', base).receipts[1]?.status,
    ).toBe('deduplicated');
    expect(
      simulateSideEffectFault('concurrent_write', base).receipts.map(
        (item) => item.status,
      ),
    ).toEqual(['confirmed', 'deduplicated']);
    expect(simulateSideEffectFault('worker_crash', base).next).toBe(
      'retry_same_key',
    );
  });
});
