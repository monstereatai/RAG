import { commerceSnapshot } from './ecommerce-agent.contract';
import {
  calculateEcommerceMetrics,
  ECOMMERCE_METRIC_VERSION,
} from './ecommerce-metrics';

const snapshot = commerceSnapshot.parse({
  shop: { id: 'shop-1', name: 'Store', currency: 'CNY' },
  asOf: '2026-11-07',
  sales: [
    { id: 's1', day: '2026-11-02', quantity: 3, amountMinor: 501 },
    { id: 's2', day: '2026-11-04', quantity: 0, amountMinor: -101 },
    { id: 's3', day: '2026-11-07', quantity: 1, amountMinor: 100 },
  ],
  orders: [
    {
      id: 'o1',
      day: '2026-11-02',
      quantity: 1,
      amountMinor: 101,
      status: 'paid',
    },
    {
      id: 'o2',
      day: '2026-11-04',
      quantity: 1,
      amountMinor: 100,
      status: 'fulfilled',
    },
    {
      id: 'o3',
      day: '2026-11-05',
      quantity: 1,
      amountMinor: 800,
      status: 'cancelled',
    },
  ],
  products: [],
});

describe('ecommerce snapshot metrics', () => {
  it('recomputes signed sales, paid order average, and missing daily evidence', () => {
    const result = calculateEcommerceMetrics(snapshot, {
      from: '2026-11-01',
      to: '2026-11-06',
    });
    expect(result).toMatchObject({
      metricVersion: ECOMMERCE_METRIC_VERSION,
      currency: 'CNY',
      range: { from: '2026-11-01', to: '2026-11-06', outsideSnapshot: false },
      totals: {
        netSalesMinor: 400,
        unitsSold: 3,
        saleRecordCount: 2,
        orderCount: 3,
        paidOrderAmountMinor: 201,
        paidOrderCount: 2,
        averagePaidOrderValueMinor: 101,
        ordersByStatus: { paid: 1, fulfilled: 1, cancelled: 1 },
      },
      missingDays: [
        { from: '2026-11-01', to: '2026-11-01' },
        { from: '2026-11-03', to: '2026-11-03' },
        { from: '2026-11-06', to: '2026-11-06' },
      ],
    });
    expect(result.trend.find(({ day }) => day === '2026-11-05')).toMatchObject({
      sales: null,
      orders: { orderCount: 1, paidOrderCount: 0 },
    });
  });

  it('keeps an undefined denominator and absent sources distinct from zero', () => {
    const result = calculateEcommerceMetrics(snapshot, {
      from: '2026-11-05',
      to: '2026-11-25',
    });
    expect(result).toMatchObject({
      range: {
        to: '2026-11-07',
        requestedTo: '2026-11-25',
        endsAtSnapshot: true,
      },
      totals: { paidOrderCount: 0, averagePaidOrderValueMinor: null },
      unavailable: {
        averagePaidOrderValueMinor: 'no_paid_orders',
        advertisingSpendMinor: 'missing_advertising_spend',
        profitMinor: 'missing_cost_and_expenses',
        conversionRate: 'missing_traffic',
      },
    });
    const future = calculateEcommerceMetrics(snapshot, { from: '2026-11-08' });
    expect(future).toMatchObject({
      range: { outsideSnapshot: true },
      trend: [],
      missingDays: [],
    });
  });
});
