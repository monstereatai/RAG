import { useEffect, useRef, useState, type FormEvent } from 'react';
import { requestCollaboration } from '../api';
import PublishCommerceMessage from './PublishCommerceMessage';

type Proposal = {
  id: string;
  planHash: string;
  status: 'waiting_approval' | 'success' | 'skipped';
  riskLevel: 'medium' | 'high';
  canPublishReceipt?: boolean;
  draft: {
    operation: 'create_sales' | 'update_sales';
    shopId: string;
    currency: string;
    expectedSourceId: string;
    sale: { id: string; day: string; quantity: number; amountMinor: number };
  };
  receipt: { decision: 'approve' | 'reject'; decidedAt: string; sourceId?: string; saleId?: string } | null;
};

const statuses = { waiting_approval: '待审批', success: '已写入', skipped: '已驳回' };

export default function CommerceSalesApprovals({ endpoint, shopId, currency, sourceId, canApprove, onApplied }: {
  endpoint: string; shopId: string; currency: string; sourceId?: string; canApprove: boolean; onApplied: () => void;
}) {
  const route = `${endpoint}/sales/approvals`;
  const [items, setItems] = useState<Proposal[]>();
  const [text, setText] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const request = useRef<{ key: string; id: string }>();
  const active = useRef<AbortController>();
  const [revision, setRevision] = useState(0);
  useEffect(() => () => active.current?.abort(), []);
  useEffect(() => {
    const controller = new AbortController();
    void requestCollaboration<{ items: Proposal[] }>(route, { signal: controller.signal })
      .then((result) => { if (!controller.signal.aborted) setItems(result.items); })
      .catch((failure: unknown) => {
        if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : '读取销售审批失败');
      });
    return () => controller.abort();
  }, [route, revision]);

  async function post(path: string, data: object) {
    if (active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setBusy(true);
    setError('');
    try {
      const item = await requestCollaboration<Proposal>(path, { method: 'POST', data, signal: controller.signal });
      if (controller.signal.aborted) return;
      setItems((previous) => [item, ...(previous ?? []).filter(({ id }) => id !== item.id)]);
      setRevision((current) => current + 1);
      return item;
    } catch (failure) {
      if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : '销售审批操作失败');
    } finally {
      if (active.current === controller) active.current = undefined;
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  function propose(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const draft = text.trim();
    if (!sourceId || !draft) return;
    const key = JSON.stringify([shopId, sourceId, draft]);
    if (request.current?.key !== key) request.current = { key, id: crypto.randomUUID() };
    void post(`${route}/from-text`, {
      requestId: request.current.id, shopId, currency, expectedSourceId: sourceId, text: draft,
    }).then((item) => { if (item) setText(''); });
  }

  function decide(item: Proposal, decision: 'approve' | 'reject') {
    void post(`${route}/${encodeURIComponent(item.id)}/decision`, { decision, planHash: item.planHash })
      .then((result) => { if (result?.status === 'success') onApplied(); });
  }

  return <section className="collaboration-details" aria-label="销售审批">
    {error && <p role="alert">{error}</p>}
    {sourceId ? <form className="collaboration-form" onSubmit={propose}>
      <label>销售变更说明<textarea value={text} required maxLength={500} rows={3} disabled={busy}
        placeholder="录入销售 编号 S1 日期 2026-11-27 金额 12.50 数量 2"
        onChange={(event) => setText(event.currentTarget.value)} /></label>
      <p>支持录入、补录、修改。金额按店铺币种填写，变更经审批后写入。</p>
      <button type="submit" disabled={busy || !text.trim()}>提交销售审批</button>
    </form> : <p>先查询店铺，取得销售变更所用的数据版本。</p>}
    {items ? items.length ? <ul>{items.map((item) => {
      const sale = item.draft.sale;
      const format = new Intl.NumberFormat('zh-CN', { style: 'currency', currency: item.draft.currency });
      const amount = format.format(sale.amountMinor / 10 ** (format.resolvedOptions().maximumFractionDigits ?? 2));
      return <li key={item.id}>
        <p>{item.draft.shopId} · {item.draft.operation === 'create_sales' ? '新增' : '修改'} {sale.id} · {statuses[item.status]} · {item.riskLevel === 'high' ? '高风险' : '中等风险'}</p>
        <p>{sale.day} · {amount} · 数量 {sale.quantity} · 基础版本 <code>{item.draft.expectedSourceId}</code></p>
        {item.status === 'waiting_approval' && canApprove && <>
          <button type="button" disabled={busy} onClick={() => decide(item, 'approve')}>批准写入 {sale.id}</button>
          <button type="button" disabled={busy} onClick={() => decide(item, 'reject')}>驳回 {sale.id}</button>
        </>}
        {item.receipt?.sourceId && <p>写入回执 <code>{item.receipt.sourceId}</code></p>}
        {item.canPublishReceipt && <PublishCommerceMessage
        requestPath={`${route}/${encodeURIComponent(item.id)}/publish-receipt`}
        projectPath={endpoint.slice(0, -'/ecommerce'.length)}
        label="回执" />}
      </li>;
    })}</ul> : <p>暂无销售审批。</p> : <p role="status">正在读取销售审批…</p>}
  </section>;
}
