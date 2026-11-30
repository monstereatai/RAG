import type { CommerceSnapshot } from './ecommerce-agent.contract';

export const ECOMMERCE_METRIC_VERSION = 'shop-snapshot-v1';

export const ECOMMERCE_METRIC_DEFINITIONS = {
  netSalesMinor:
    '按销售记录的业务日期求和，保留负数调整，金额为店铺币种最小单位。',
  unitsSold: '按该区间的销售记录数量字段求和。',
  orderCount: '统计该区间所有状态的订单记录。',
  paidOrderCount: '只统计已付款和已履约状态的订单。',
  averagePaidOrderValueMinor:
    '已付款和已履约订单金额之和除以对应订单数，按最小货币单位四舍五入。',
  advertisingSpendMinor: '广告支出需要广告费用数据。',
  costMinor: '成本额需要成本数据。',
  profitMinor: '利润需要完整成本和费用数据。',
  profitMargin: '利润率需要利润和有效的收入分母。',
  traffic: '访问量需要流量数据。',
  conversionRate: '转化率需要流量数据和明确的转化口径。',
} as const;

const unavailable = {
  advertisingSpendMinor: 'missing_advertising_spend',
  costMinor: 'missing_cost',
  profitMinor: 'missing_cost_and_expenses',
  profitMargin: 'missing_profit',
  traffic: 'missing_traffic',
  conversionRate: 'missing_traffic',
} as const;

type Range = { from?: string; to?: string };
type SaleDay = {
  netSalesMinor: number;
  unitsSold: number;
  saleRecordCount: number;
};
type OrderDay = {
  orderCount: number;
  paidOrderCount: number;
  paidOrderAmountMinor: number;
};
type TrendPoint = {
  day: string;
  sales: SaleDay | null;
  orders: OrderDay | null;
};

class DailyMetrics {
  readonly sales = new Map<string, SaleDay>();
  readonly orders = new Map<string, OrderDay>();
  readonly salesTotals: SaleDay = {
    netSalesMinor: 0,
    unitsSold: 0,
    saleRecordCount: 0,
  };
  readonly ordersTotals: OrderDay = {
    orderCount: 0,
    paidOrderCount: 0,
    paidOrderAmountMinor: 0,
  };
  readonly ordersByStatus = {
    pending: 0,
    paid: 0,
    fulfilled: 0,
    cancelled: 0,
    refunded: 0,
  };

  addSale(row: CommerceSnapshot['sales'][number]) {
    const day = this.sales.get(row.day) ?? {
      netSalesMinor: 0,
      unitsSold: 0,
      saleRecordCount: 0,
    };
    for (const total of [day, this.salesTotals]) {
      total.netSalesMinor += row.amountMinor;
      total.unitsSold += row.quantity;
      total.saleRecordCount++;
    }
    this.sales.set(row.day, day);
  }

  addOrder(row: CommerceSnapshot['orders'][number]) {
    const day = this.orders.get(row.day) ?? {
      orderCount: 0,
      paidOrderCount: 0,
      paidOrderAmountMinor: 0,
    };
    const paid = row.status === 'paid' || row.status === 'fulfilled';
    for (const total of [day, this.ordersTotals]) {
      total.orderCount++;
      if (paid) {
        total.paidOrderCount++;
        total.paidOrderAmountMinor += row.amountMinor;
      }
    }
    this.orders.set(row.day, day);
    this.ordersByStatus[row.status]++;
  }

  trend(): TrendPoint[] {
    return [...new Set([...this.sales.keys(), ...this.orders.keys()])]
      .sort()
      .map((day) => ({
        day,
        sales: this.sales.get(day) ?? null,
        orders: this.orders.get(day) ?? null,
      }));
  }
}

function shiftDay(day: string, offset: number): string {
  const utc = new Date(`${day}T00:00:00.000Z`);
  utc.setUTCDate(utc.getUTCDate() + offset);
  return utc.toISOString().slice(0, 10);
}

function gaps(trend: TrendPoint[], from: string | null, to: string) {
  const missing: { from: string; to: string }[] = [];
  let next = from;
  for (const { day } of trend) {
    if (next && next < day) missing.push({ from: next, to: shiftDay(day, -1) });
    if (day === to) return missing;
    next = shiftDay(day, 1);
  }
  if (next && next <= to) missing.push({ from: next, to });
  return missing;
}

function roundMinorUnits(amount: number, denominator: number): number | null {
  if (!denominator) return null;
  return (
    Math.floor(amount / denominator) +
    ((amount % denominator) * 2 >= denominator ? 1 : 0)
  );
}

export function calculateEcommerceMetrics(
  snapshot: CommerceSnapshot,
  range: Range = {},
) {
  const to = range.to && range.to < snapshot.asOf ? range.to : snapshot.asOf;
  const matches = (day: string) =>
    (!range.from || day >= range.from) && day <= to;
  const metrics = new DailyMetrics();
  snapshot.sales
    .filter(({ day }) => matches(day))
    .forEach((row) => metrics.addSale(row));
  snapshot.orders
    .filter(({ day }) => matches(day))
    .forEach((row) => metrics.addOrder(row));

  const trend = metrics.trend();
  const from = range.from ?? trend[0]?.day ?? null;
  const { paidOrderCount, paidOrderAmountMinor } = metrics.ordersTotals;
  return {
    metricVersion: ECOMMERCE_METRIC_VERSION,
    currency: snapshot.shop.currency,
    asOf: snapshot.asOf,
    range: {
      from,
      to,
      requestedTo: range.to ?? null,
      endsAtSnapshot: !!range.to && range.to > snapshot.asOf,
      outsideSnapshot: !!from && from > to,
    },
    totals: {
      ...metrics.salesTotals,
      ...metrics.ordersTotals,
      ordersByStatus: metrics.ordersByStatus,
      averagePaidOrderValueMinor: roundMinorUnits(
        paidOrderAmountMinor,
        paidOrderCount,
      ),
    },
    trend,
    missingDays: gaps(trend, from, to),
    unavailable: {
      ...unavailable,
      averagePaidOrderValueMinor:
        paidOrderCount === 0 ? 'no_paid_orders' : null,
    },
  };
}
