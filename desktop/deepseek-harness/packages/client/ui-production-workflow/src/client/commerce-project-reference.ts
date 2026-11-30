export type CommerceProjectReference =
  | { kind: 'metrics'; shopId: string; sourceId: string; from: string; to: string }
  | { kind: 'sale'; approvalId: string }

export function parseCommerceProjectLink(link: string): {
  projectId: string
  reference: CommerceProjectReference
} | undefined {
  if (!link.startsWith('/?') || link.includes('#') || link.length > 1024) return
  const params = new URLSearchParams(link.slice(2))
  const projectId = params.get('collaborationProject')
  if (!projectId || !/^[\w-]{1,64}$/.test(projectId)) return

  const approvalId = params.get('saleApproval')
  if ([...params].length === 2 && approvalId && /^[a-f0-9]{64}$/.test(approvalId)) {
    return { projectId, reference: { kind: 'sale', approvalId } }
  }

  const shopId = params.get('commerceShop')
  const sourceId = params.get('commerceSource')
  const from = params.get('commerceFrom')
  const to = params.get('commerceTo')
  const date = /^(?:\d{4}-\d{2}-\d{2})?$/
  if ([...params].length !== 5 || !shopId || shopId.length > 64 ||
      !sourceId || !/^[\w-]{1,64}$/.test(sourceId) ||
      from === null || to === null || !date.test(from) || !date.test(to) ||
      (from && to && from > to)) return
  return { projectId, reference: { kind: 'metrics', shopId, sourceId, from, to } }
}
