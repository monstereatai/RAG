export type OperationsProjectReference =
  | { kind: 'run'; runId: string; evidenceId?: string }
  | { kind: 'alert'; shareId: string; groupId: string }
  | { kind: 'task'; taskId: string }
  | { kind: 'incident'; incidentId: string }

export function parseOperationsProjectLink(link: string): {
  projectId: string
  reference: OperationsProjectReference
} | undefined {
  if (!link.startsWith('/?') || link.includes('#') || link.length > 1024) return
  const params = new URLSearchParams(link.slice(2))
  const projectId = params.get('collaborationProject')
  const runId = params.get('operationsRun')
  const evidenceId = params.get('operationsEvidence')
  const shareId = params.get('operationsAlert')
  const incidentId = params.get('operationsIncident')
  const groupId = params.get('operationsGroup')
  const resource = /^[A-Za-z0-9_-]{1,64}$/
  const hash = /^[a-f0-9]{64}$/
  const count = [...params].length
  if (!projectId || !resource.test(projectId)) return
  if (count === 2 && incidentId && hash.test(incidentId)) {
    return { projectId, reference: { kind: 'incident', incidentId } }
  }
  if (count === 3 && shareId && hash.test(shareId) && groupId && resource.test(groupId)) {
    return { projectId, reference: { kind: 'alert', shareId, groupId } }
  }
  if (!runId || !resource.test(runId)) return
  if (count === 2) return { projectId, reference: { kind: 'run', runId } }
  if (count === 3 && evidenceId && hash.test(evidenceId)) {
    return { projectId, reference: { kind: 'run', runId, evidenceId } }
  }
}
