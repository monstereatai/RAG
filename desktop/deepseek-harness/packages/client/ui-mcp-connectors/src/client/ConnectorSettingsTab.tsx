/** Desktop MCP connector manager shown in the Built-in Plugins settings page. */

import { useEffect, useState, type FormEvent, type ReactNode } from 'react'
import type { McpConnectorInfo } from '@deepseek-ai/dsh-api-remotes/client'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type { McpConnectorsLocaleKey } from './locales.ts'
import styles from './ConnectorSettingsTab.module.css'

/** Connector fields persisted in the Desktop profile. */
export interface ConnectorSettingsConfig {
  readonly id: string
  readonly name: string
  readonly url: string
  readonly requiresBearer: boolean
  readonly enabled: boolean
}

/** Operations supplied by the Desktop Host boundary. */
export interface ConnectorSettingsFace {
  /** Read the safe connector snapshot and tool catalog. */
  list: () => Promise<readonly McpConnectorInfo[]>
  /** Persist connector definitions through the Host configuration editor. */
  save: (connectors: readonly ConnectorSettingsConfig[]) => Promise<boolean>
  /** Ask the Host to restart one connector with its current saved credential. */
  reconnect: (id: string) => Promise<void>
  /** Store a token in the Host credential provider. */
  setCredential: (ref: string, value: string) => Promise<void>
  /** Remove one token from the Host credential provider. */
  clearCredential: (ref: string) => Promise<void>
}

/** Props assembled by the Plugins settings slot. */
export type ConnectorSettingsTabProps =
  PropsRuntime<'plugins.item'>
  & PropsLocale<'settings.mcpConnectors'>
  & InjectFace<ConnectorSettingsFace>

interface Draft {
  id: string
  name: string
  url: string
  token: string
  requiresBearer: boolean
}

const EMPTY_DRAFT: Draft = { id: '', name: '', url: '', token: '', requiresBearer: false }
const RAG_MCP_TEMPLATE: Draft = {
  id: 'rag-knowledge',
  name: 'RAG Knowledge',
  url: 'http://127.0.0.1:3104/mcp',
  token: '',
  requiresBearer: true,
}
const ID_PATTERN = /^[a-z0-9][a-z0-9_-]{0,31}$/

/** Accept HTTPS endpoints and loopback-only HTTP without URL-embedded credentials. */
export function validEndpoint(value: string): boolean {
  try {
    const endpoint = new URL(value)
    const localHttp = endpoint.protocol === 'http:'
      && ['localhost', '127.0.0.1', '[::1]'].includes(endpoint.hostname)
    return (endpoint.protocol === 'https:' || localHttp)
      && endpoint.username.length === 0
      && endpoint.password.length === 0
      && endpoint.search.length === 0
      && endpoint.hash.length === 0
  } catch {
    return false
  }
}

const STATUS_KEYS = {
  'disabled': 'disabled',
  'needs-credentials': 'needsCredentials',
  'connecting': 'connecting',
  'connected': 'connected',
  'reconnecting': 'reconnecting',
  'disconnected': 'disconnected',
  'stopped': 'stopped',
} satisfies Record<McpConnectorInfo['state'], McpConnectorsLocaleKey>

/** A connector row and its managed tools. */
function ConnectorCard({
  connector, t, busy, token, onToken, onEnable, onReconnect, onSaveToken, onClearToken, onRemove,
}: {
  connector: McpConnectorInfo
  t: (key: McpConnectorsLocaleKey) => string
  busy: boolean
  token: string
  onToken: (value: string) => void
  onEnable: () => void
  onReconnect: () => void
  onSaveToken: () => void
  onClearToken: () => void
  onRemove: () => void
}): ReactNode {
  return (
    <article className={styles.card} data-connector-id={connector.id}>
      <header className={styles.cardHeader}>
        <div className={styles.identity}>
          <strong>{connector.name}</strong>
          <code>{connector.id}</code>
        </div>
        <span className={styles.state} data-state={connector.state}>{t(STATUS_KEYS[connector.state])}</span>
      </header>
      <p className={styles.endpoint} title={connector.url}>{connector.url}</p>
      <div className={styles.actions}>
        <button type="button" disabled={busy} onClick={onEnable}>
          {t(connector.enabled ? 'disable' : 'enable')}
        </button>
        <button type="button" disabled={busy || !connector.enabled} onClick={onReconnect}>{t('reconnect')}</button>
        <button type="button" className={styles.danger} disabled={busy} onClick={onRemove}>{t('remove')}</button>
      </div>
      {connector.requiresBearer ? (
        <div className={styles.credential}>
          <label>
            <span>{t('token')}</span>
            <input
              type="password"
              autoComplete="new-password"
              value={token}
              disabled={busy || !connector.credentialWritable}
              onChange={(event) => { onToken(event.currentTarget.value) }}
            />
          </label>
          <p className={styles.hint}>{connector.credentialConfigured ? t('credentialSet') : t('credentialUnset')}. {t('tokenHint')}</p>
          {!connector.credentialWritable ? <p className={styles.hint}>{t('readOnlyCredential')}</p> : null}
          <div className={styles.actions}>
            <button type="button" disabled={busy || !connector.credentialWritable || token.length === 0} onClick={onSaveToken}>{t('token')}</button>
            <button type="button" disabled={busy || !connector.credentialWritable || !connector.credentialConfigured} onClick={onClearToken}>{t('clearToken')}</button>
          </div>
        </div>
      ) : null}
      <section className={styles.tools} aria-label={t('tools')}>
        <h4>{t('tools')} ({connector.tools.length})</h4>
        {connector.tools.length === 0
          ? <p className={styles.hint}>{t('noTools')}</p>
          : <ul>{connector.tools.map(tool => (
            <li key={tool.name}>
              <code>{tool.name}</code>
              {tool.description ? <span>{tool.description}</span> : null}
            </li>
          ))}</ul>}
      </section>
    </article>
  )
}

/** Render the one-line description or the connector manager. */
export function ConnectorSettingsTab(props: ConnectorSettingsTabProps) {
  const { t } = props
  if (props.view === 'summary') return t('description')
  return <ConnectorEditor face={props} t={t} />
}

function ConnectorEditor({ face, t }: {
  face: ConnectorSettingsFace
  t: ConnectorSettingsTabProps['t']
}): ReactNode {
  const [connectors, setConnectors] = useState<readonly McpConnectorInfo[]>([])
  const [draft, setDraft] = useState<Draft>(EMPTY_DRAFT)
  const [tokens, setTokens] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  const refresh = async (): Promise<void> => {
    try {
      const result = await face.list()
      setConnectors(result)
      setError('')
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason))
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    let active = true
    const load = async (): Promise<void> => {
      try {
        const result = await face.list()
        if (active) {
          setConnectors(result)
          setError('')
        }
      } catch (reason) {
        if (active) setError(reason instanceof Error ? reason.message : String(reason))
      } finally {
        if (active) setLoading(false)
      }
    }
    void load()
    const timer = window.setInterval(() => { void load() }, 3000)
    return () => {
      active = false
      window.clearInterval(timer)
    }
  }, [face])

  const persist = async (next: readonly ConnectorSettingsConfig[]): Promise<void> => {
    const accepted = await face.save(next)
    if (!accepted) throw new Error(t('saveFailed'))
    await refresh()
  }

  const submit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault()
    const id = draft.id.trim()
    const name = draft.name.trim()
    const url = draft.url.trim()
    if (!ID_PATTERN.test(id)) { setError(t('invalidId')); return }
    if (connectors.some(connector => connector.id === id)) { setError(t('duplicateId')); return }
    if (!validEndpoint(url)) { setError(t('invalidUrl')); return }
    setBusy('add')
    setError('')
    try {
      const requiresBearer = draft.requiresBearer || draft.token.length > 0
      const next = [...connectors, { id, name, url, requiresBearer, enabled: true }]
      await persist(next)
      if (draft.token.length > 0) {
        const saved = (await face.list()).find(connector => connector.id === id)
        if (saved === undefined) throw new Error(t('saveFailed'))
        await face.setCredential(saved.credentialRef, draft.token)
        await face.reconnect(id)
        await refresh()
      }
      setDraft(EMPTY_DRAFT)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason))
    } finally {
      setBusy(null)
    }
  }

  const update = async (connector: McpConnectorInfo, action: 'toggle' | 'reconnect' | 'remove'): Promise<void> => {
    setBusy(connector.id)
    setError('')
    try {
      if (action === 'reconnect') {
        await face.reconnect(connector.id)
      } else if (action === 'toggle') {
        await persist(connectors.map(row => row.id === connector.id ? { ...row, enabled: !row.enabled } : row))
      } else {
        await persist(connectors.filter(row => row.id !== connector.id))
        if (connector.credentialWritable && connector.credentialConfigured) await face.clearCredential(connector.credentialRef)
        setTokens(current => Object.fromEntries(Object.entries(current).filter(([id]) => id !== connector.id)))
      }
      await refresh()
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason))
    } finally {
      setBusy(null)
    }
  }

  const saveToken = async (connector: McpConnectorInfo, clear: boolean): Promise<void> => {
    setBusy(connector.id)
    setError('')
    try {
      if (clear) await face.clearCredential(connector.credentialRef)
      else await face.setCredential(connector.credentialRef, tokens[connector.id] ?? '')
      await face.reconnect(connector.id)
      setTokens(current => ({ ...current, [connector.id]: '' }))
      await refresh()
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason))
    } finally {
      setBusy(null)
    }
  }

  return (
    <div className={styles.root}>
      <div className={styles.toolbar}>
        <p>{t('description')}</p>
        <button type="button" disabled={busy !== null} onClick={() => { void refresh() }}>{t('refresh')}</button>
      </div>
      {error ? <p className={styles.error} role="alert">{error}</p> : null}
      {loading ? <p role="status">{t('loading')}</p> : null}
      {!loading && connectors.length === 0 ? <p className={styles.empty}>{t('empty')}</p> : null}
      <div className={styles.list}>
        {connectors.map(connector => (
          <ConnectorCard
            key={connector.id}
            connector={connector}
            t={t}
            busy={busy === connector.id || busy === 'add'}
            token={tokens[connector.id] ?? ''}
            onToken={(value) => { setTokens(current => ({ ...current, [connector.id]: value })) }}
            onEnable={() => { void update(connector, 'toggle') }}
            onReconnect={() => { void update(connector, 'reconnect') }}
            onSaveToken={() => { void saveToken(connector, false) }}
            onClearToken={() => { void saveToken(connector, true) }}
            onRemove={() => { void update(connector, 'remove') }}
          />
        ))}
      </div>
      <form className={styles.add} onSubmit={(event) => { void submit(event) }}>
        <div className={styles.addHeader}>
          <h3>{t('addTitle')}</h3>
          <button
            type="button"
            disabled={busy !== null || connectors.some(connector => connector.id === RAG_MCP_TEMPLATE.id)}
            onClick={() => { setDraft({ ...RAG_MCP_TEMPLATE }); setError('') }}
          >
            {t('useRagTemplate')}
          </button>
        </div>
        <div className={styles.fields}>
          <label><span>{t('name')}</span><input required maxLength={80} value={draft.name} onChange={(event) => { setDraft(current => ({ ...current, name: event.currentTarget.value })) }} /></label>
          <label><span>{t('id')}</span><input required pattern="[a-z0-9][a-z0-9_-]{0,31}" maxLength={32} value={draft.id} onChange={(event) => { setDraft(current => ({ ...current, id: event.currentTarget.value })) }} /></label>
          <label className={styles.wide}><span>{t('url')}</span><input required type="url" value={draft.url} onChange={(event) => { setDraft(current => ({ ...current, url: event.currentTarget.value })) }} /></label>
          <label className={styles.wide}><span>{t('token')}</span><input type="password" autoComplete="new-password" value={draft.token} onChange={(event) => { setDraft(current => ({ ...current, token: event.currentTarget.value })) }} /></label>
        </div>
        <p className={styles.hint}>{t('endpointHint')} {t('tokenHint')}</p>
        {draft.requiresBearer ? <p className={styles.hint}>{t('ragTemplateHint')}</p> : null}
        {connectors.some(connector => connector.id === RAG_MCP_TEMPLATE.id)
          ? <p className={styles.hint}>{t('ragTemplateExists')}</p>
          : null}
        <button type="submit" disabled={busy !== null}>{busy === 'add' ? t('adding') : t('add')}</button>
      </form>
    </div>
  )
}
