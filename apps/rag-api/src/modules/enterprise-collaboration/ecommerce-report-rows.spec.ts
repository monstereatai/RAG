import type { CommerceSnapshot } from './ecommerce-agent.contract';
import { commerceReportRows } from './ecommerce-report-rows';

const snapshot: CommerceSnapshot = {
  shop: { id: 'shop-only', name: '测试店铺', currency: 'CNY' },
  asOf: '2026-11-27',
  sales: [
    { id: 'S1', day: '2026-11-26', quantity: 2, amountMinor: 3950 },
    { id: 'S2', day: '2026-11-27', quantity: 1, amountMinor: -525 },
    { id: 'OTHER', day: '2026-11-27', quantity: 3, amountMinor: 9500 },
  ],
  orders: [
    {
      id: 'O1',
      day: '2026-11-26',
      quantity: 1,
      amountMinor: 800,
      status: 'paid',
    },
    {
      id: 'O2',
      day: '2026-11-27',
      quantity: 1,
      amountMinor: 1200,
      status: 'cancelled',
    },
  ],
  products: [
    { id: 'P2', name: '北区夹克', quantity: 18, status: 'active' },
    { id: 'P1', name: '南区夹克', quantity: 6, status: 'draft' },
  ],
};

describe('commerce report rows', () => {
  it('counts and sums all filtered sales before applying a stable page', () => {
    const request = {
      metric: 'sales',
      shopId: snapshot.shop.id,
      q: 's',
      sort: 'amount_desc',
      limit: 1,
    } as const;
    const first = commerceReportRows(snapshot, request);
    expect(first.totals).toEqual({ records: 2, units: 3, revenueMinor: 3425 });
    expect(first.items.map(({ id }) => id)).toEqual(['S1']);
    expect(first.page.nextOffset).toBe(1);
    const remainder = commerceReportRows(snapshot, { ...request, offset: 1 });
    expect(remainder.items.map(({ id }) => id)).toEqual(['S2']);
    expect(remainder.totals).toEqual(first.totals);
    expect(remainder.page.nextOffset).toBeNull();
  });

  it('applies dates and status to orders, and searches product names', () => {
    expect(
      commerceReportRows(snapshot, {
        metric: 'orders',
        shopId: snapshot.shop.id,
        status: 'paid',
        from: '2026-11-27',
      }).items,
    ).toEqual([]);
    expect(
      commerceReportRows(snapshot, {
        metric: 'products',
        shopId: snapshot.shop.id,
        status: 'active',
        q: '夹克',
      }).items.map(({ id }) => id),
    ).toEqual(['P2']);
    expect(
      commerceReportRows(snapshot, {
        metric: 'products',
        shopId: snapshot.shop.id,
      }).items.map(({ id }) => id),
    ).toEqual(['P2', 'P1']);
  });
});
