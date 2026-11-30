export interface Config {
  apiBaseUrl: string
  collaborationApiBaseUrl?: string
  accessTokenRef: string
  refreshTokenRef: string
  timeoutMs: number
  workflowStartTimeoutMs: number
}
