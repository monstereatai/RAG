import { z } from 'zod';
import { resourceId } from './collaboration.dto';

const currencies = new Set(Intl.supportedValuesOf('currency'));
const currency = z
  .string()
  .refine((code) => currencies.has(code), '请输入有效的店铺币种');
const quantity = z.number().int().min(0).max(1_000_000);
const amount = z.number().int().min(-1_000_000_000_000).max(1_000_000_000_000);
const sale = z
  .object({
    id: resourceId,
    day: z.iso.date(),
    amountMinor: amount,
    quantity,
  })
  .strict();
export const commerceSaleDraft = z
  .object({
    requestId: z.uuid(),
    operation: z.enum(['create_sales', 'update_sales']),
    shopId: resourceId,
    expectedSourceId: resourceId,
    currency,
    sale,
  })
  .strict();
export const commerceSaleDecision = z
  .object({
    decision: z.enum(['approve', 'reject']),
    planHash: z.string().regex(/^[a-f0-9]{64}$/),
  })
  .strict();
export type CommerceSaleDraft = z.infer<typeof commerceSaleDraft>;
export type CommerceSaleDecision = z.infer<typeof commerceSaleDecision>;
export const commerceSaleText = commerceSaleDraft
  .omit({ operation: true, sale: true })
  .extend({ text: z.string().trim().min(1).max(500) });

export function parseCommerceSaleText(input: z.infer<typeof commerceSaleText>) {
  const { text, ...scope } = input;
  const match =
    /^(录入|新增|补录|修改)销售(?:记录)?\s+编号\s+(\S{1,64})\s+日期\s+(\d{4}-\d{2}-\d{2})\s+金额\s+(-?\d{1,13}(?:\.\d{1,6})?)\s+数量\s+(\d{1,7})[。]?$/u.exec(
      text,
    );
  if (!match) return null;
  const [, mode, id, day, value, units] = match;
  const places =
    new Intl.NumberFormat('zh-CN', {
      style: 'currency',
      currency: scope.currency,
    }).resolvedOptions().maximumFractionDigits ?? 2;
  const [whole, decimal = ''] = value.replace(/^-/, '').split('.');
  if (decimal.length > places) return null;
  const minor =
    BigInt(whole) * 10n ** BigInt(places) +
    BigInt(decimal.padEnd(places, '0') || '0');
  const parsed = commerceSaleDraft.safeParse({
    ...scope,
    operation: mode === '修改' ? 'update_sales' : 'create_sales',
    sale: {
      id,
      day,
      quantity: Number(units),
      amountMinor: Number(value.startsWith('-') ? -minor : minor),
    },
  });
  return parsed.success ? parsed.data : null;
}
const order = sale.extend({
  amountMinor: amount.min(0),
  status: z.enum(['pending', 'paid', 'fulfilled', 'cancelled', 'refunded']),
});
const product = z
  .object({
    id: resourceId,
    name: z.string().trim().min(1).max(120),
    quantity,
    status: z.enum(['active', 'draft', 'archived']),
  })
  .strict();
export const commerceSnapshot = z
  .object({
    shop: z
      .object({
        id: resourceId,
        name: z.string().trim().min(1).max(120),
        currency,
      })
      .strict(),
    asOf: z.iso.date(),
    sales: z.array(sale).max(500),
    orders: z.array(order).max(500),
    products: z.array(product).max(500),
  })
  .strict()
  .refine(
    ({ sales, orders, products, asOf }) =>
      sales.every((row) => row.day <= asOf) &&
      orders.every((row) => row.day <= asOf) &&
      [sales, orders, products].every(
        (rows) => new Set(rows.map(({ id }) => id)).size === rows.length,
      ),
    '数据行编号不得重复，业务日期不得晚于快照日期',
  );
export const commerceImport = z
  .object({
    requestId: z.uuid(),
    shop: commerceSnapshot.shape.shop,
    asOf: commerceSnapshot.shape.asOf,
    sales: commerceSnapshot.shape.sales,
    orders: commerceSnapshot.shape.orders,
    products: commerceSnapshot.shape.products,
  })
  .strict();
export const commerceReport = z
  .object({
    shopId: resourceId,
    sourceId: resourceId.optional(),
    metric: z.enum(['sales', 'orders', 'products']),
    from: z.iso.date().optional(),
    to: z.iso.date().optional(),
    q: z.string().trim().min(1).max(120).optional(),
    status: z.union([order.shape.status, product.shape.status]).optional(),
    sort: z
      .enum(['recent', 'oldest', 'quantity_desc', 'amount_desc', 'name'])
      .optional(),
    offset: z.number().int().min(0).max(500).optional(),
    limit: z.number().int().min(1).max(200).optional(),
  })
  .strict()
  .refine(
    ({ from, to, metric }) =>
      !(from && to && from > to) && (metric !== 'products' || !(from || to)),
    '日期区间不合法，商品库存按快照日期读取',
  )
  .refine(
    ({ metric, status }) =>
      !status ||
      (metric === 'orders' && order.shape.status.safeParse(status).success) ||
      (metric === 'products' && product.shape.status.safeParse(status).success),
    '状态与查询内容不匹配',
  )
  .refine(
    ({ metric, sort }) =>
      metric === 'products'
        ? !sort || sort === 'quantity_desc' || sort === 'name'
        : sort !== 'name',
    '排序方式与查询内容不匹配',
  )
  .refine(
    ({ offset, sourceId }) => !offset || !!sourceId,
    '翻页需要指定首次查询的快照',
  );
export type CommerceSnapshot = z.infer<typeof commerceSnapshot>;
export type CommerceReport = z.infer<typeof commerceReport>;
const metricQuery = z
  .object({
    shopId: resourceId,
    sourceId: resourceId.optional(),
    from: z.iso.date().optional(),
    to: z.iso.date().optional(),
  })
  .strict();
const validMetricRange = ({ from, to }: { from?: string; to?: string }) =>
  !from || !to || from <= to;
export const commerceMetricQuery = metricQuery.refine(
  validMetricRange,
  '日期区间不合法',
);
export const commerceMetricPublication = metricQuery
  .extend({ sourceId: resourceId, groupId: resourceId })
  .refine(validMetricRange, '日期区间不合法');
export type CommerceMetricQuery = z.infer<typeof commerceMetricQuery>;
export const commerceQuestion = z
  .object({
    shopId: resourceId,
    question: z.string().trim().min(1).max(500),
    from: z.iso.date().optional(),
    to: z.iso.date().optional(),
  })
  .strict();
export const commerceIntent = z.discriminatedUnion('operation', [
  z
    .object({
      operation: z.literal('read'),
      metric: z.enum(['sales', 'orders', 'products']),
    })
    .strict(),
  z.object({ operation: z.enum(['write', 'unsupported']) }).strict(),
]);
export type CommerceQuestion = z.infer<typeof commerceQuestion>;

export const commerceAgent = {
  id: 'ecommerce-operator',
  name: '电商运营 Agent',
  roles: ['运营', '选品', '营销', '分析'],
  skills: [
    'ecommerce-operations',
    'ecommerce-assortment',
    'ecommerce-marketing',
    'ecommerce-analysis',
  ],
  queryStrategy: 'llm-route-with-deterministic-report',
  knowledgeScope: 'project-approved-shop-snapshots',
  evaluation: [
    'sales_minor_units',
    'orders_status',
    'inventory_counts',
    'tenant_shop_isolation',
  ],
} as const;
