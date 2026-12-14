// @vitest-environment jsdom
/** Catalog reads preserve draft ownership and discard responses for a previous provider. */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { ModelListEditor } from '../src/client/ModelListEditor.tsx'
import type { ModelDiscoveryOutcome, ModelsOperations } from '../src/client/operations.ts'
import { en } from '../src/client/locales.ts'

afterEach(cleanup)

function operations(discoverModels: ModelsOperations['discoverModels']): ModelsOperations {
  return {
    discoverModels,
    storeCredential: vi.fn(),
    removeCredential: vi.fn(),
    writeSettings: vi.fn(),
  }
}

it('explains that model discovery does not send chat content or run inference', () => {
  const discover = vi.fn<ModelsOperations['discoverModels']>()
  render(<ModelListEditor
    models={[]} onChange={vi.fn()}
    probe={{ settingsNs: 'llm-pi-ai', baseURL: 'https://gateway.example/v1' }}
    disabled={false} t={key => en[key]} onBusyChange={() => {}}
    operations={operations(discover)}
  />)

  expect(screen.getByText(en.fetchModelsHelp)).toBeTruthy()
  expect(discover).not.toHaveBeenCalled()
})

it('ignores a late catalog response after the provider changes', async () => {
  const oldCatalog = Promise.withResolvers<ModelDiscoveryOutcome>()
  const newCatalog = Promise.withResolvers<ModelDiscoveryOutcome>()
  const discover = vi.fn<ModelsOperations['discoverModels']>()
    .mockReturnValueOnce(oldCatalog.promise)
    .mockReturnValueOnce(newCatalog.promise)
  const actions = operations(discover)
  const onChange = vi.fn()
  const props = {
    models: [{ id: 'm' }], onChange, operations: actions,
    disabled: false, t: (key: keyof typeof en) => en[key], onBusyChange: () => {},
  }
  const { rerender } = render(<ModelListEditor {...props} catalogProvider="old" probe={{ settingsNs: 'llm-pi-ai', provider: 'old' }} />)
  const oldSignal = discover.mock.calls[0]?.[2]
  fireEvent.click(screen.getByRole('button', { name: `${en.modelAdvanced} 1` }))
  expect(screen.getByRole<HTMLInputElement>('checkbox', { name: en.modelInputImage }).disabled).toBe(true)
  rerender(<ModelListEditor {...props} catalogProvider="new" probe={{ settingsNs: 'llm-pi-ai', provider: 'new' }} />)
  expect(oldSignal?.aborted).toBe(true)
  await act(async () => { newCatalog.resolve({ kind: 'found', models: [{ id: 'm', inputModalities: ['text', 'image'] }] }) })
  expect(screen.getByRole<HTMLInputElement>('checkbox', { name: en.modelInputImage }).checked).toBe(true)
  await act(async () => { oldCatalog.resolve({ kind: 'found', models: [{ id: 'm', inputModalities: ['text'] }] }) })
  expect(screen.getByRole<HTMLInputElement>('checkbox', { name: en.modelInputImage }).checked).toBe(true)
  expect(onChange).not.toHaveBeenCalled()
})

it('uses provider input defaults for a model absent from the installed catalog', async () => {
  const onChange = vi.fn()
  render(<ModelListEditor
    models={[{ id: 'custom' }]} onChange={onChange} defaultInput={['image']} catalogProvider="openai"
    probe={{ settingsNs: 'llm-pi-ai', provider: 'openai' }} disabled={false} t={key => en[key]} onBusyChange={() => {}}
    operations={operations(() => Promise.resolve({ kind: 'found', models: [] }))}
  />)
  fireEvent.click(screen.getByRole('button', { name: `${en.modelAdvanced} 1` }))
  const text = screen.getByRole<HTMLInputElement>('checkbox', { name: en.modelInputText })
  await waitFor(() => { expect(text.disabled).toBe(false) })
  expect(text.checked).toBe(false)
  fireEvent.click(text)
  expect(onChange).toHaveBeenCalledWith([{ id: 'custom', input: ['text', 'image'] }])
})

it('inherits catalog inputs once an incomplete draft has a model id', async () => {
  const onChange = vi.fn()
  const props = {
    onChange, catalogProvider: 'openai',
    probe: { settingsNs: 'llm-pi-ai', provider: 'openai' },
    disabled: false, t: (key: keyof typeof en) => en[key], onBusyChange: () => {},
    operations: operations(() => Promise.resolve({
      kind: 'found', models: [{ id: 'vision', inputModalities: ['text', 'image'] }],
    })),
  }
  const { rerender } = render(<ModelListEditor {...props} models={[{}]} />)
  fireEvent.click(screen.getByRole('button', { name: `${en.modelAdvanced} 1` }))
  const image = screen.getByRole<HTMLInputElement>('checkbox', { name: en.modelInputImage })
  await waitFor(() => { expect(image.disabled).toBe(false) })
  expect(screen.getByRole<HTMLInputElement>('checkbox', { name: en.modelInputText }).checked).toBe(true)
  expect(image.checked).toBe(false)
  expect(onChange).not.toHaveBeenCalled()

  const id = screen.getByLabelText<HTMLInputElement>(`${en.modelId} 1`)
  expect(id.value).toBe('')
  fireEvent.change(id, { target: { value: 'vision' } })
  expect(onChange).toHaveBeenCalledExactlyOnceWith([{ id: 'vision' }])
  rerender(<ModelListEditor {...props} models={[{ id: 'vision' }]} />)
  expect(image.checked).toBe(true)
  expect(onChange).toHaveBeenCalledTimes(1)
})

it('restores inherited image input after a failed catalog read is retried manually', async () => {
  const discover = vi.fn<ModelsOperations['discoverModels']>()
    .mockResolvedValueOnce({ kind: 'refused', message: 'Catalog unavailable' })
    .mockResolvedValueOnce({ kind: 'found', models: [{ id: 'vision', inputModalities: ['text', 'image'] }] })
  const onChange = vi.fn()
  render(<ModelListEditor
    models={[{ id: 'vision' }]} onChange={onChange} catalogProvider="openai"
    probe={{ settingsNs: 'llm-pi-ai', provider: 'openai' }} disabled={false} t={key => en[key]} onBusyChange={() => {}}
    operations={operations(discover)}
  />)
  await screen.findByText('Catalog unavailable')
  fireEvent.click(screen.getByRole('button', { name: `${en.modelAdvanced} 1` }))
  const image = screen.getByRole<HTMLInputElement>('checkbox', { name: en.modelInputImage })
  expect(image.checked).toBe(false)

  fireEvent.click(screen.getByRole('button', { name: en.fetchModels }))
  const picker = await screen.findByRole('dialog', { name: en.fetchTitle })
  fireEvent.click(within(picker).getByRole('button', { name: en.cancel }))
  expect(image.checked).toBe(true)
  expect(screen.queryByText('Catalog unavailable')).toBeNull()
  expect(discover).toHaveBeenCalledTimes(2)
  expect(onChange).not.toHaveBeenCalled()
})

it('shows a rejected inherited catalog read in the editor', async () => {
  render(<ModelListEditor
    models={[{ id: 'known' }]} onChange={vi.fn()} catalogProvider="remote-provider"
    probe={{ settingsNs: 'llm-pi-ai', provider: 'remote-provider' }} disabled={false}
    t={key => en[key]} onBusyChange={() => {}}
    operations={operations(() => Promise.reject(new Error('Catalog transport failed')))}
  />)

  expect(await screen.findByText('Catalog transport failed')).toBeTruthy()
})

it('keeps an automatic catalog result when the manual endpoint probe fails', async () => {
  const automaticCatalog = Promise.withResolvers<ModelDiscoveryOutcome>()
  const discover = vi.fn<ModelsOperations['discoverModels']>()
    .mockReturnValueOnce(automaticCatalog.promise)
    .mockRejectedValueOnce(new Error('Endpoint unavailable'))
  render(<ModelListEditor
    models={[{ id: 'vision' }]} onChange={vi.fn()} catalogProvider="openai"
    probe={{ settingsNs: 'llm-pi-ai', provider: 'openai', baseURL: 'https://gateway.example/v1' }}
    disabled={false} t={key => en[key]} onBusyChange={() => {}} operations={operations(discover)}
  />)

  fireEvent.click(screen.getByRole('button', { name: en.fetchModels }))
  expect(await screen.findByText('Endpoint unavailable')).toBeTruthy()
  await act(async () => {
    automaticCatalog.resolve({ kind: 'found', models: [{ id: 'vision', inputModalities: ['text', 'image'] }] })
  })

  fireEvent.click(screen.getByRole('button', { name: `${en.modelAdvanced} 1` }))
  expect(screen.getByRole<HTMLInputElement>('checkbox', { name: en.modelInputImage }).checked).toBe(true)
  expect(screen.queryByText('Endpoint unavailable')).toBeNull()
})

it('shows a rejected endpoint probe and enables retry', async () => {
  const discover = vi.fn<ModelsOperations['discoverModels']>()
    .mockRejectedValueOnce(new Error('Provider is offline'))
  render(<ModelListEditor
    models={[]} onChange={vi.fn()} probe={{ settingsNs: 'llm-pi-ai', baseURL: 'http://127.0.0.1:9/v1' }}
    disabled={false} t={key => en[key]} onBusyChange={() => {}} operations={operations(discover)}
  />)

  fireEvent.click(screen.getByRole('button', { name: en.fetchModels }))

  expect(await screen.findByText('Provider is offline')).toBeTruthy()
  await waitFor(() => {
    expect(screen.getByRole<HTMLButtonElement>('button', { name: en.fetchModels }).disabled).toBe(false)
  })
  expect(discover).toHaveBeenCalledTimes(1)
  expect(discover.mock.calls[0]?.[2]).toBeInstanceOf(AbortSignal)
})

it('aborts probes when the endpoint draft changes and ignores a late old response', async () => {
  const oldProbe = Promise.withResolvers<ModelDiscoveryOutcome>()
  const currentProbe = Promise.withResolvers<ModelDiscoveryOutcome>()
  const signals: AbortSignal[] = []
  const discover = vi.fn<ModelsOperations['discoverModels']>()
    .mockImplementationOnce((_settingsNs, _request, signal) => {
      if (signal !== undefined) signals.push(signal)
      return oldProbe.promise
    })
    .mockImplementationOnce((_settingsNs, _request, signal) => {
      if (signal !== undefined) signals.push(signal)
      return currentProbe.promise
    })
  const props = {
    models: [], onChange: vi.fn(), disabled: false, t: (key: keyof typeof en) => en[key],
    onBusyChange: () => {}, operations: operations(discover),
  }
  const { rerender } = render(<ModelListEditor
    {...props} probe={{ settingsNs: 'llm-pi-ai', baseURL: 'https://old.example/v1' }}
  />)
  fireEvent.click(screen.getByRole('button', { name: en.fetchModels }))
  expect(signals[0]?.aborted).toBe(false)

  rerender(<ModelListEditor
    {...props} probe={{ settingsNs: 'llm-pi-ai', baseURL: 'https://new.example/v1' }}
  />)
  await waitFor(() => { expect(signals[0]?.aborted).toBe(true) })
  fireEvent.click(screen.getByRole('button', { name: en.fetchModels }))
  expect(discover).toHaveBeenCalledTimes(2)

  await act(async () => {
    oldProbe.resolve({ kind: 'found', models: [{ id: 'old-model' }] })
  })
  expect(screen.queryByRole('dialog', { name: en.fetchTitle })).toBeNull()

  await act(async () => {
    currentProbe.resolve({ kind: 'found', models: [{ id: 'new-model' }] })
  })
  expect(await screen.findByRole('dialog', { name: en.fetchTitle })).toBeTruthy()
  expect(screen.getByText('new-model')).toBeTruthy()
  expect(screen.queryByText('old-model')).toBeNull()
})

it('aborts a pending endpoint probe when its editor unmounts', () => {
  const pending = Promise.withResolvers<ModelDiscoveryOutcome>()
  let signal: AbortSignal | undefined
  const discover = vi.fn<ModelsOperations['discoverModels']>().mockImplementation((_settingsNs, _request, nextSignal) => {
    signal = nextSignal
    return pending.promise
  })
  const { unmount } = render(<ModelListEditor
    models={[]} onChange={vi.fn()} probe={{ settingsNs: 'llm-pi-ai', baseURL: 'https://provider.example/v1' }}
    disabled={false} t={key => en[key]} onBusyChange={() => {}} operations={operations(discover)}
  />)

  fireEvent.click(screen.getByRole('button', { name: en.fetchModels }))
  expect(signal?.aborted).toBe(false)
  unmount()
  expect(signal?.aborted).toBe(true)
})
