import type {
  CommerceReport,
  CommerceSnapshot,
} from './ecommerce-agent.contract';

type ReportRow = {
  id: string;
  label: string;
  quantity: number;
  day?: string;
  amountMinor?: number;
  status?: string;
};

const rowSort: Record<
  NonNullable<CommerceReport['sort']>,
  (left: ReportRow, right: ReportRow) => number
> = {
  recent: (left, right) => (right.day ?? '').localeCompare(left.day ?? ''),
  oldest: (left, right) => (left.day ?? '').localeCompare(right.day ?? ''),
  quantity_desc: (left, right) => right.quantity - left.quantity,
  amount_desc: (left, right) =>
    (right.amountMinor ?? 0) - (left.amountMinor ?? 0),
  name: (left, right) => left.label.localeCompare(right.label),
};

export function commerceReportRows(
  snapshot: CommerceSnapshot,
  query: CommerceReport,
) {
  const { metric, from, to, status, offset = 0, limit = 200 } = query;
  const term = query.q?.toLowerCase();
  const records: ReportRow[] =
    metric === 'products'
      ? snapshot.products.map(({ id, name, quantity, status }) => ({
          id,
          label: name,
          quantity,
          status,
        }))
      : snapshot[metric].map((row) => ({ ...row, label: row.id }));

  const filtered = records.filter(
    (row) =>
      (!from || (row.day && row.day >= from)) &&
      (!to || (row.day && row.day <= to)) &&
      (!status || row.status === status) &&
      (!term ||
        row.id.toLowerCase().includes(term) ||
        row.label.toLowerCase().includes(term)),
  );
  const sort = query.sort ?? (metric === 'products' ? undefined : 'recent');
  if (sort)
    filtered.sort(
      (left, right) =>
        rowSort[sort](left, right) || left.id.localeCompare(right.id),
    );

  const totals = {
    records: filtered.length,
    ...(metric !== 'orders'
      ? { units: filtered.reduce((sum, row) => sum + row.quantity, 0) }
      : {}),
    ...(metric === 'sales'
      ? {
          revenueMinor: filtered.reduce(
            (sum, row) => sum + (row.amountMinor ?? 0),
            0,
          ),
        }
      : {}),
  };
  const items = filtered.slice(offset, offset + limit);
  const nextOffset =
    offset + items.length < filtered.length ? offset + items.length : null;
  return {
    items,
    totals,
    truncated: nextOffset !== null,
    page: { offset, limit, nextOffset },
  };
}
