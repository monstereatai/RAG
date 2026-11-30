import { useEffect, useState } from 'react';
import { requestCollaboration } from '../api';
import { CommerceMetricsReport, type Overview } from './ProjectEcommerce';

import type { MetricsRoute } from './commerceLinks';

export default function CommerceMetricsPage({ projectId, shopId, sourceId, from, to, onBack }: MetricsRoute & { onBack: () => void }) {
  const [overview, setOverview] = useState<Overview>();
  const [error, setError] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    void requestCollaboration<Overview>(`projects/${encodeURIComponent(projectId)}/ecommerce/metrics`, {
      method: 'POST',
      data: { shopId, sourceId, ...(from ? { from } : {}), ...(to ? { to } : {}) },
      signal: controller.signal,
    }).then((value) => {
      if (!controller.signal.aborted) setOverview(value);
    }).catch((failure: unknown) => {
      if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : '读取经营指标失败。');
    });
    return () => controller.abort();
  }, [projectId, shopId, sourceId, from, to]);
  return <section className="collaboration-details" aria-label="工作群经营指标报告">
    <h2>工作群经营指标报告</h2>
    <button type="button" onClick={onBack}>返回企业协作</button>
    {error && <p role="alert">{error}</p>}
    {!error && !overview && <p role="status">正在读取经营指标…</p>}
    {overview && <CommerceMetricsReport overview={overview} />}
  </section>;
}
