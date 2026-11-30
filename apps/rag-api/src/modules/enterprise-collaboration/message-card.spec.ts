import { createSideEffectReceipt } from '../agent-core/side-effect-receipt';
import { cardFromReceipt, downgradeUnknownCard } from './message-card';

describe('message-card (E09)', () => {
  it('binds receipt state and downgrades unknown versions', () => {
    const receipt = createSideEffectReceipt({
      receiptId: 'r1',
      operation: 'ecommerce.write',
      status: 'failed',
      errorCode: 'TIMEOUT',
    });
    const card = cardFromReceipt({
      type: 'status',
      title: '写入失败',
      receipt,
      canRetry: true,
      canOpenLink: false,
    });
    expect(card.state).toBe('failed');
    expect(card.actions.find((item) => item.id === 'retry')?.enabled).toBe(
      true,
    );
    expect(downgradeUnknownCard({ version: 99 }).title).toContain('降级');
  });
});
