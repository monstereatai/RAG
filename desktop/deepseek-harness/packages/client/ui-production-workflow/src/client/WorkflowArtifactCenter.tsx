import { useEffect, useRef, useState } from 'react'
import type { Context } from '@deepseek-ai/cordis'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import { saveArtifactDownload } from './artifact-download.ts'
import type { NS } from './locales.ts'
import styles from './TaskCenterPage.module.css'
import collaborationStyles from './CollaborationPanel.module.css'

type Remote = Context['remote']['ragAgentOps']
type Artifact = {
  id: string
  title: string
  status: string
  kind: string
  threadId: string
  projectId: string
  projectName: string
  createdAt: string
  downloadable: boolean
  parentArtifactId?: string
  version?: number
}
type Page = { items: Artifact[]; nextCursor: string | null }
type Preview = { title?: string; preview: string; truncated: boolean }
type VersionComparison = { artifactId: string; previous: Preview; current: Preview }

function unwrap(result: unknown): unknown {
  if (result && typeof result === 'object' && 'ok' in result) {
    const wrapped = result as { ok: boolean; value?: unknown; error?: { message?: string } }
    if (!wrapped.ok) throw new Error(wrapped.error?.message ?? 'Request failed')
    return wrapped.value
  }
  return result
}

function parsePreview(value: unknown): Preview {
  if (!value || typeof value !== 'object'
    || typeof (value as { preview?: unknown }).preview !== 'string'
    || typeof (value as { truncated?: unknown }).truncated !== 'boolean') {
    throw new Error('Invalid artifact preview response')
  }
  const preview = value as { title?: unknown; preview: string; truncated: boolean }
  return {
    ...(typeof preview.title === 'string' ? { title: preview.title } : {}),
    preview: preview.preview,
    truncated: preview.truncated,
  }
}

function parseDownload(value: unknown): { filename: string; base64: string } {
  if (!value || typeof value !== 'object'
    || typeof (value as { filename?: unknown }).filename !== 'string'
    || typeof (value as { base64?: unknown }).base64 !== 'string') {
    throw new Error('Invalid artifact download response')
  }
  const file = value as { filename: string; base64: string }
  return { filename: file.filename, base64: file.base64 }
}

function parsePage(value: unknown): Page {
  if (!value || typeof value !== 'object' || !Array.isArray((value as { items?: unknown }).items)) {
    throw new Error('Invalid artifact page response')
  }
  const page = value as { items: unknown[]; nextCursor?: unknown }
  return {
    items: page.items.flatMap((value): Artifact[] => {
      if (!value || typeof value !== 'object') return []
      const item = value as Record<string, unknown>
      if (typeof item.id !== 'string' || typeof item.title !== 'string'
        || typeof item.status !== 'string' || typeof item.kind !== 'string'
        || typeof item.threadId !== 'string' || typeof item.projectId !== 'string'
        || typeof item.projectName !== 'string') return []
      return [{
        id: item.id,
        title: item.title,
        status: item.status,
        kind: item.kind,
        threadId: item.threadId,
        projectId: item.projectId,
        projectName: item.projectName,
        createdAt: typeof item.createdAt === 'string' ? item.createdAt : '',
        downloadable: item.downloadable === true,
        ...(typeof item.parentArtifactId === 'string' && item.parentArtifactId.trim().length > 0
          && item.parentArtifactId.length <= 64 ? { parentArtifactId: item.parentArtifactId.trim() } : {}),
        ...(typeof item.version === 'number' && Number.isSafeInteger(item.version) && item.version > 0
          ? { version: item.version } : {}),
      }]
    }),
    nextCursor: typeof page.nextCursor === 'string' ? page.nextCursor : null,
  }
}

export function WorkflowArtifactCenter({ list, search, load, t, query, initialArtifactId }: {
  list: Remote['collaborationArtifactCenter']
  search: Remote['collaborationSearchArtifacts']
  load: Remote['collaborationWorkflowArtifact']
  t: PropsLocale<typeof NS>['t']
  query?: string | undefined
  initialArtifactId?: string | undefined
}) {
  const [page, setPage] = useState<Page>()
  const [selectedId, setSelectedId] = useState<string>()
  const [preview, setPreview] = useState<Preview>()
  const [error, setError] = useState('')
  const [previewError, setPreviewError] = useState('')
  const [comparisonTargetId, setComparisonTargetId] = useState<string>()
  const [comparison, setComparison] = useState<VersionComparison>()
  const [comparisonLoading, setComparisonLoading] = useState(false)
  const [comparisonError, setComparisonError] = useState('')
  const [loading, setLoading] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  const [downloadingId, setDownloadingId] = useState<string>()
  const [revision, setRevision] = useState(0)
  const request = useRef<AbortController>()
  const moreRequest = useRef<AbortController>()
  const download = useRef<AbortController>()
  const comparisonRequest = useRef<AbortController>()
  const moreBusy = useRef(false)
  const generation = useRef(0)
  const selected = page?.items.find(item => item.id === selectedId)

  useEffect(() => () => {
    request.current?.abort()
    request.current = undefined
    moreRequest.current?.abort()
    moreRequest.current = undefined
    download.current?.abort()
    download.current = undefined
    comparisonRequest.current?.abort()
    comparisonRequest.current = undefined
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    generation.current += 1
    request.current?.abort()
    moreRequest.current?.abort()
    comparisonRequest.current?.abort()
    comparisonRequest.current = undefined
    moreRequest.current = undefined
    moreBusy.current = false
    setLoadingMore(false)
    request.current = controller
    setLoading(true)
    setError('')
    setPage(undefined)
    setSelectedId(undefined)
    setPreview(undefined)
    setComparisonTargetId(undefined)
    setComparison(undefined)
    setComparisonLoading(false)
    setComparisonError('')
    const initialPage = query ? search(query, null, controller.signal) : list(null, controller.signal)
    void Promise.resolve(initialPage).then(unwrap).then(parsePage).then((value) => {
      if (!controller.signal.aborted) {
        setPage(value)
        if (initialArtifactId && value.items.some(item => item.id === initialArtifactId)) {
          setSelectedId(initialArtifactId)
        }
      }
    }).catch((failure: unknown) => {
      if (!controller.signal.aborted) setError(String(failure))
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false)
    })
    return () => {
      controller.abort()
    }
  }, [initialArtifactId, list, query, revision, search])

  useEffect(() => {
    comparisonRequest.current?.abort()
    comparisonRequest.current = undefined
    setComparisonTargetId(undefined)
    setComparison(undefined)
    setComparisonLoading(false)
    setComparisonError('')
  }, [selectedId])

  useEffect(() => {
    if (!selected) return
    const controller = new AbortController()
    setPreview(undefined)
    setPreviewError('')
    void Promise.resolve(load(selected.projectId, selected.threadId, selected.id, 'preview', controller.signal))
      .then(unwrap)
      .then(parsePreview)
      .then((value) => {
        if (!controller.signal.aborted) setPreview(value)
      })
      .catch((failure: unknown) => {
        if (!controller.signal.aborted) setPreviewError(String(failure))
      })
    return () => {
      controller.abort()
    }
  }, [selected, load])

  async function loadMore() {
    if (!page?.nextCursor || moreBusy.current) return
    const controller = new AbortController()
    const currentGeneration = generation.current
    moreBusy.current = true
    moreRequest.current = controller
    setLoadingMore(true)
    setError('')
    try {
      const nextPage = query
        ? search(query, page.nextCursor, controller.signal)
        : list(page.nextCursor, controller.signal)
      const next = parsePage(unwrap(await nextPage))
      if (controller.signal.aborted || currentGeneration !== generation.current) return
      setPage(current => current ? {
        items: [...current.items, ...next.items.filter(item => !current.items.some(existing => existing.id === item.id))],
        nextCursor: next.nextCursor,
      } : next)
    } catch (failure) {
      if (!controller.signal.aborted) setError(String(failure))
    } finally {
      if (moreRequest.current === controller) {
        moreRequest.current = undefined
        moreBusy.current = false
        setLoadingMore(false)
      }
    }
  }

  async function downloadArtifact(item: Artifact) {
    if (!item.downloadable || download.current) return
    const controller = new AbortController()
    download.current = controller
    setDownloadingId(item.id)
    setError('')
    try {
      const file = parseDownload(unwrap(
        await load(item.projectId, item.threadId, item.id, 'download', controller.signal),
      ))
      if (!controller.signal.aborted) saveArtifactDownload(file)
    } catch (failure) {
      if (!controller.signal.aborted) setError(String(failure))
    } finally {
      if (download.current === controller) {
        download.current = undefined
        if (!controller.signal.aborted) setDownloadingId(undefined)
      }
    }
  }

  async function comparePreviousVersion(item: Artifact) {
    if (!item.parentArtifactId || item.parentArtifactId === item.id || item.status !== 'ready' || item.kind === 'image') return
    if (comparisonTargetId === item.id) {
      comparisonRequest.current?.abort()
      comparisonRequest.current = undefined
      setComparisonTargetId(undefined)
      setComparison(undefined)
      setComparisonLoading(false)
      setComparisonError('')
      return
    }
    comparisonRequest.current?.abort()
    const controller = new AbortController()
    comparisonRequest.current = controller
    setComparisonTargetId(item.id)
    setComparison(undefined)
    setComparisonError('')
    setComparisonLoading(true)
    try {
      const [previous, current] = await Promise.all([
        Promise.resolve(load(item.projectId, item.threadId, item.parentArtifactId, 'preview', controller.signal))
          .then(unwrap)
          .then(parsePreview),
        Promise.resolve(load(item.projectId, item.threadId, item.id, 'preview', controller.signal))
          .then(unwrap)
          .then(parsePreview),
      ])
      if (!controller.signal.aborted) setComparison({ artifactId: item.id, previous, current })
    } catch (failure) {
      if (!controller.signal.aborted) {
        controller.abort()
        setComparisonError(String(failure))
      }
    } finally {
      if (comparisonRequest.current === controller) {
        comparisonRequest.current = undefined
        setComparisonLoading(false)
      }
    }
  }

  return <section className={collaborationStyles.roster} aria-label={t('collaboration.artifactCenter')}>
    <header>
      <h2>{t('collaboration.artifactCenter')}</h2>
      <p>{t('collaboration.artifactCenterScope')}</p>
      <button type="button" className={styles.secondaryButton} disabled={loading}
        onClick={() => {
          setRevision(value => value + 1)
        }}>{t('collaboration.artifactCenterRefresh')}</button>
    </header>
    {error && <p role="alert">{error}</p>}
    {loading && <p role="status">{t('workbuddy.loading')}</p>}
    {!loading && page?.items.length === 0 && !error && <p>{t('collaboration.artifactCenterEmpty')}</p>}
    {page?.items.length ? <ul>{page.items.map(item => <li key={item.id}>
      <button type="button" className={styles.secondaryButton} aria-pressed={selectedId === item.id}
        onClick={() => {
          comparisonRequest.current?.abort()
          setSelectedId(current => current === item.id ? undefined : item.id)
        }}>
        <strong>{item.title}</strong><span> · {item.status}{item.version ? ` · ${t('collaboration.versionNumber', { version: String(item.version) })}` : ''}</span>
      </button>
      <p>{t('collaboration.artifactCenterProject')}: {item.projectName}</p>
      {item.createdAt && <small>{t('collaboration.artifactCenterCreated')}: {item.createdAt}</small>}
      {selectedId === item.id && (previewError ? <p role="alert">{previewError}</p>
        : preview ? <>
          <h3>{preview.title ?? item.title}</h3>
          <pre className={collaborationStyles.outputPreview}>{preview.preview}</pre>
          {preview.truncated && <p>{t('collaboration.outputPreviewLimit')}</p>}
        </> : <p role="status">{t('workbuddy.loading')}</p>)}
      {item.parentArtifactId && item.parentArtifactId !== item.id && item.status === 'ready' && item.kind !== 'image' && <>
        <button type="button" className={styles.secondaryButton}
          aria-expanded={comparisonTargetId === item.id}
          onClick={() => { void comparePreviousVersion(item) }}>{t('collaboration.comparePreviousVersion')}</button>
        {comparisonTargetId === item.id && (comparisonError ? <p role="alert">{comparisonError}</p>
          : comparisonLoading ? <p role="status">{t('workbuddy.loading')}</p>
            : comparison?.artifactId === item.id && <div className={collaborationStyles.versionCompare}
              role="region" aria-label={t('collaboration.versionComparison')}>
              <section className={collaborationStyles.versionComparePanel}>
                <h4>{t('collaboration.previousVersion')}{comparison.previous.title ? ` · ${comparison.previous.title}` : ''}</h4>
                <pre className={collaborationStyles.outputPreview}>{comparison.previous.preview}</pre>
                {comparison.previous.truncated && <p>{t('collaboration.outputPreviewLimit')}</p>}
              </section>
              <section className={collaborationStyles.versionComparePanel}>
                <h4>{t('collaboration.currentVersion')}{comparison.current.title ? ` · ${comparison.current.title}` : ''}</h4>
                <pre className={collaborationStyles.outputPreview}>{comparison.current.preview}</pre>
                {comparison.current.truncated && <p>{t('collaboration.outputPreviewLimit')}</p>}
              </section>
            </div>)}
      </>}
      {item.downloadable && <button type="button" className={styles.secondaryButton}
        disabled={Boolean(downloadingId)} onClick={() => void downloadArtifact(item)}>
        {downloadingId === item.id ? t('workbuddy.loading') : t('collaboration.downloadOutput')}
      </button>}
    </li>)}</ul> : null}
    {page?.nextCursor && <button type="button" className={styles.secondaryButton} disabled={loadingMore}
      onClick={() => void loadMore()}>{t(loadingMore ? 'workbuddy.loading' : 'collaboration.artifactCenterMore')}</button>}
  </section>
}
