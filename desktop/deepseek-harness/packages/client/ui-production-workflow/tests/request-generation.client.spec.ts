import { describe, expect, it } from 'vitest'
import { RequestGeneration } from '../src/client/request-generation.ts'

describe('RequestGeneration', () => {
  it('allows only the latest request to commit results', () => {
    const requests = new RequestGeneration()
    const older = requests.begin()
    const newer = requests.begin()

    expect(requests.isCurrent(older)).toBe(false)
    expect(requests.isCurrent(newer)).toBe(true)
  })

  it('invalidates pending requests when its owner is disposed', () => {
    const requests = new RequestGeneration()
    const pending = requests.begin()

    requests.invalidate()

    expect(requests.isCurrent(pending)).toBe(false)
  })
})
