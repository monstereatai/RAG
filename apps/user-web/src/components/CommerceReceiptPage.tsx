import { useEffect, useState } from 'react';
import { requestCollaboration } from '../api';

import type { ReceiptRoute } from './commerceLinks';

type ApprovedSale = {
  status: 'success';
  draft: { operation: string; shopId: string; currency: string; sale: { id: string; day: string; amountMinor: number; quantity: number } };
  receipt: { sourceId: string; decidedBy: string; decidedAt: string };
};

export default function CommerceReceiptPage({ projectId, approvalId, onBack }: ReceiptRoute & { onBack: () => void }) {
  const [receipt, setReceipt] = useState<ApprovedSale>();
  const [error, setError] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    const route = `projects/${encodeURIComponent(projectId)}/ecommerce/sales/approvals/${encodeURIComponent(approvalId)}`;
    void requestCollaboration<ApprovedSale>(route, { signal: controller.signal }).then((value) => {
      if (controller.signal.aborted) return;
      if (value.status !== 'success' || !value.receipt?.sourceId) setError('该销售变更尚未写入。');
      else setReceipt(value);
    }).catch((failure: unknown) => {
      if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : '读取销售回执失败。');
    });
    return () => controller.abort();
  }, [projectId, approvalId]);
  const sale = receipt?.draft.sale;
  const displayAmount = (() => {
    if (!receipt || !sale) return '';
    const format = new Intl.NumberFormat('zh-CN', { style: 'currency', currency: receipt.draft.currency });
    return format.format(sale.amountMinor / 10 ** (format.resolvedOptions().maximumFractionDigits ?? 2));
  })();
  return <section className="collaboration-details" aria-label="销售记录回执">
    <h2>销售记录回执</h2>
    <button type="button" onClick={onBack}>返回企业协作</button>
    {error && <p role="alert">{error}</p>}
    {!error && !receipt && <p role="status">正在读取回执…</p>}
    {receipt && sale && <dl>
      <dt>记录编号</dt><dd>{sale.id}</dd>
      <dt>店铺</dt><dd>{receipt.draft.shopId}</dd>
      <dt>业务日期</dt><dd><time dateTime={sale.day}>{sale.day}</time></dd>
      <dt>金额</dt><dd>{displayAmount} · {receipt.draft.currency}</dd>
      <dt>数量</dt><dd>{sale.quantity}</dd>
      <dt>快照版本</dt><dd><code>{receipt.receipt.sourceId}</code></dd>
      <dt>批准人</dt><dd>{receipt.receipt.decidedBy}</dd>
      <dt>批准时间</dt><dd><time dateTime={receipt.receipt.decidedAt}>{new Date(receipt.receipt.decidedAt).toLocaleString('zh-CN')}</time></dd>
    </dl>}
  </section>;
}
