/**
 * E03.03 — in-app delivery status without a new DB column.
 * External-channel receipts can map onto the same shape later.
 */
export type MessageDeliveryStatus = 'queued' | 'delivered' | 'failed';

export interface MessageDelivery {
  status: MessageDeliveryStatus;
  reason?: string;
  updatedAt: string;
}

export function deliveryQueued(reason = 'awaiting_ack'): MessageDelivery {
  return {
    status: 'queued',
    reason,
    updatedAt: new Date().toISOString(),
  };
}

export function deliveryDelivered(
  reason = 'persisted_and_visible',
): MessageDelivery {
  return {
    status: 'delivered',
    reason,
    updatedAt: new Date().toISOString(),
  };
}

export function deliveryFailed(reason: string): MessageDelivery {
  return {
    status: 'failed',
    reason,
    updatedAt: new Date().toISOString(),
  };
}

/** After successful persistence, in-app stream consumers see delivered. */
export function attachDeliveryToEnvelope<T extends Record<string, unknown>>(
  envelope: T,
  status: MessageDelivery = deliveryDelivered(),
): T & { delivery: MessageDelivery } {
  return { ...envelope, delivery: status };
}
