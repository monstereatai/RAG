// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { ConnectorSettingsTab, type ConnectorSettingsFace, type ConnectorSettingsTabProps } from '../src/client/ConnectorSettingsTab.tsx'
import { zh, type McpConnectorsLocaleKey } from '../src/client/locales.ts'

afterEach(cleanup)

function renderConnectorSettings(face: ConnectorSettingsFace) {
  const t = (key: string) => zh[key as McpConnectorsLocaleKey]
  const props = {
    view: 'main',
    t,
    ...face,
  } as unknown as ConnectorSettingsTabProps
  return render(<ConnectorSettingsTab {...props} />)
}

describe('RAG MCP connector template', () => {
  it('prefills a bearer-protected local connector without putting a token in the draft', async () => {
    const face: ConnectorSettingsFace = {
      list: vi.fn().mockResolvedValue([]),
      save: vi.fn().mockResolvedValue(true),
      reconnect: vi.fn().mockResolvedValue(undefined),
      setCredential: vi.fn().mockResolvedValue(undefined),
      clearCredential: vi.fn().mockResolvedValue(undefined),
    }
    renderConnectorSettings(face)

    fireEvent.click(await screen.findByRole('button', { name: '使用 RAG MCP 模板' }))

    expect((screen.getByLabelText('名称') as HTMLInputElement).value).toBe('RAG Knowledge')
    expect((screen.getByLabelText('ID') as HTMLInputElement).value).toBe('rag-knowledge')
    expect((screen.getByLabelText('Streamable HTTP 地址') as HTMLInputElement).value)
      .toBe('http://127.0.0.1:3104/mcp')
    expect((screen.getByLabelText('Bearer 令牌') as HTMLInputElement).value).toBe('')

    fireEvent.click(screen.getByRole('button', { name: '添加连接器' }))
    await waitFor(() => {
      expect(face.save).toHaveBeenCalledWith([{
        id: 'rag-knowledge',
        name: 'RAG Knowledge',
        url: 'http://127.0.0.1:3104/mcp',
        requiresBearer: true,
        enabled: true,
      }])
    })
    expect(face.setCredential).not.toHaveBeenCalled()
    expect(face.reconnect).not.toHaveBeenCalled()
  })
})
