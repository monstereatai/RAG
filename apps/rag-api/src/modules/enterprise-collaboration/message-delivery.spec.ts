import {
  attachDeliveryToEnvelope,
  deliveryDelivered,
  deliveryFailed,
  deliveryQueued,
} from './message-delivery';

describe('message-delivery (E03.03)', () => {
  it('tracks queued → delivered / failed without DB columns', () => {
    expect(deliveryQueued().status).toBe('queued');
    expect(deliveryDelivered().status).toBe('delivered');
    expect(deliveryFailed('sse_closed').status).toBe('failed');
    expect(
      attachDeliveryToEnvelope({ id: 'm1' }, deliveryDelivered()).delivery
        .status,
    ).toBe('delivered');
  });
});
