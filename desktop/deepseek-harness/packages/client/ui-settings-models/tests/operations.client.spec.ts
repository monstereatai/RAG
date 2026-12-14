// @vitest-environment jsdom
/** Settings UI forwards cancellation through the Host Remote operation. */
import { expect, it, vi } from 'vitest'
import type { Context as ClientContext } from '@deepseek-ai/cordis'
import { createModelsOperations } from '../src/client/operations.ts'

it('forwards the caller AbortSignal to llm.discoverModels', async () => {
  const discoverModels = vi.fn().mockResolvedValue({ ok: true, value: [] })
  const ctx = {
    remote: { llm: { discoverModels } },
  } as unknown as ClientContext
  const signal = new AbortController().signal

  const result = await createModelsOperations(ctx).discoverModels(
    'llm-pi-ai',
    { provider: 'custom', baseURL: 'https://provider.example/v1' },
    signal,
  )

  expect(discoverModels).toHaveBeenCalledWith(
    'llm-pi-ai',
    { provider: 'custom', baseURL: 'https://provider.example/v1' },
    signal,
  )
  expect(result).toEqual({ kind: 'found', models: [] })
})

it('forwards an explicit model test to the Host and shows only its stable result', async () => {
  const testConnection = vi.fn().mockResolvedValue({ ok: true, value: { ok: false, code: 'AUTH' } })
  const ctx = {
    remote: { llm: { testConnection } },
  } as unknown as ClientContext
  const signal = new AbortController().signal

  const result = await createModelsOperations(ctx).testConnection?.('deepseek-official', 'deepseek-v4-flash', signal)

  expect(testConnection).toHaveBeenCalledWith('deepseek-official', 'deepseek-v4-flash', signal)
  expect(result).toEqual({ kind: 'refused', message: 'Model test failed (AUTH).' })
})
