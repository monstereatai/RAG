import { describe, expect, it } from 'vitest'
import { isExpectedArtifactListConflict } from '../src/client/artifact-status.ts'

describe('isExpectedArtifactListConflict', () => {
  it('recognizes the Agent Ops HTTP error before localization', () => {
    expect(isExpectedArtifactListConflict(new Error('E_AGENT_OPS_HTTP_409:{"message":"not ready"}'))).toBe(true)
  })

  it('recognizes the localized HTTP conflict message', () => {
    expect(isExpectedArtifactListConflict('请求失败（HTTP 409）：工作流尚未完成')).toBe(true)
  })

  it('does not hide other HTTP failures or non-error values', () => {
    expect(isExpectedArtifactListConflict(new Error('请求失败（HTTP 500）：internal server error'))).toBe(false)
    expect(isExpectedArtifactListConflict({ status: 409 })).toBe(false)
  })
})
