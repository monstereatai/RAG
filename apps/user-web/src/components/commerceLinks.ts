export type MetricsRoute = {
  projectId: string;
  shopId: string;
  sourceId: string;
  from: string;
  to: string;
};

export function commerceMetricsLink(link: string): MetricsRoute | undefined {
  if (!link.startsWith('/?')) return undefined;
  const query = new URLSearchParams(link.slice(2));
  const projectId = query.get('collaborationProject');
  const shopId = query.get('commerceShop');
  const sourceId = query.get('commerceSource');
  const from = query.get('commerceFrom');
  const to = query.get('commerceTo');
  const id = /^[a-zA-Z0-9_-]{1,64}$/;
  const date = /^(?:\d{4}-\d{2}-\d{2})?$/;
  if (!projectId || !id.test(projectId) || !shopId?.trim() || shopId.length > 64 ||
    !sourceId || !id.test(sourceId) || from === null || to === null ||
    !date.test(from) || !date.test(to) || (from && to && from > to)) return undefined;
  const canonical = new URLSearchParams({
    collaborationProject: projectId, commerceShop: shopId, commerceSource: sourceId, commerceFrom: from, commerceTo: to,
  });
  if (link !== `/?${canonical}`) return undefined;
  return { projectId, shopId, sourceId, from, to };
}

export const commerceReceiptLink = /^\/\?collaborationProject=([a-zA-Z0-9_-]{1,64})&saleApproval=([a-f0-9]{64})$/;
export type ReceiptRoute = { projectId: string; approvalId: string };
