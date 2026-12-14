export interface Config {
  apiBaseUrl: string
  collaborationApiBaseUrl?: string
  accessTokenRef: string
  refreshTokenRef: string
  developmentUsernameRef?: string
  developmentPasswordRef?: string
  timeoutMs: number
  workflowStartTimeoutMs: number
}
