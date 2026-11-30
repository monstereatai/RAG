export function isExpectedArtifactListConflict(error: unknown): boolean {
  const message = error instanceof Error
    ? error.message
    : typeof error === 'string' ? error : ''
  return /^E_AGENT_OPS_HTTP_409:/.test(message) || /\bHTTP 409\b/i.test(message)
}
