import * as React from 'react'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import { writeClipboard } from '@deepseek-ai/dsh-client-ui-primitives'
import { NS } from './locales.ts'
import styles from './WorkBuddyPage.module.css'

export interface WorkBuddyProject {
  readonly id: string
  readonly name: string
}

export interface WorkBuddyProjectPage {
  readonly items: readonly WorkBuddyProject[]
  readonly nextCursor: string | null
}

export interface WorkBuddyProjectDocument {
  readonly docId: string
  readonly filename: string
  readonly createdAt: string
  readonly title: string | null
  readonly summary: string | null
  readonly docVersion: string | null
  readonly sourceAuthority: string
  readonly reviewStatus: string
  readonly lifecycleStatus: string
  readonly chunkCount: number
}

export interface WorkBuddyProjectDocumentPage {
  readonly items: readonly WorkBuddyProjectDocument[]
  readonly nextCursor: string | null
}

export interface WorkBuddyKnowledgeHit {
  readonly id: string
  readonly docId: string
  readonly chunkId: string
  readonly content: string
  readonly projectId?: string
  readonly projectName?: string
  readonly headingPath?: string
  readonly snippetTruncated?: boolean
  readonly score?: number
}

export interface WorkBuddyKnowledgeSearchPage {
  readonly items: readonly (WorkBuddyKnowledgeHit & { readonly projectId: string; readonly projectName: string })[]
  readonly nextCursor: string | null
  readonly unavailableProjectCount: number
}

export interface WorkBuddyDocumentPreview {
  readonly docId: string
  readonly filename: string
  readonly createdAt?: string
  readonly docVersion?: string | null
  readonly sourceAuthority?: string
  readonly reviewStatus?: string
  readonly projectId?: string | null
  readonly summary?: string
  readonly metadata?: { readonly title?: string }
  readonly preview?: {
    readonly items: readonly { readonly chunkId: string; readonly headingPath?: string; readonly content: string }[]
    readonly truncated: boolean
    readonly nextCursor: string | null
  }
  readonly ingestion?: { readonly status: string; readonly stage: string; readonly progress: number; readonly updatedAt: string }
}

type LoadState<T> = { readonly status: 'idle' | 'loading' } | { readonly status: 'ready'; readonly value: readonly T[] } | { readonly status: 'error'; readonly message: string }
type LoadOneState<T> = { readonly status: 'idle' | 'loading' } | { readonly status: 'ready'; readonly value: T } | { readonly status: 'error'; readonly message: string }

export interface KnowledgeCenterProps {
  readonly t: PropsLocale<typeof NS>['t']
  readonly fetchProjects: (cursor: string | null, signal: AbortSignal) => Promise<WorkBuddyProjectPage>
  readonly fetchProjectDocuments: (projectId: string, cursor: string | null, signal: AbortSignal) => Promise<WorkBuddyProjectDocumentPage>
  readonly searchKnowledge: (projectId: string, query: string, signal: AbortSignal) => Promise<readonly WorkBuddyKnowledgeHit[]>
  readonly fetchDocument: (
    projectId: string,
    docId: string,
    cursor: string | null,
    signal: AbortSignal,
  ) => Promise<WorkBuddyDocumentPreview>
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export function KnowledgeCenter({ t, fetchProjects, fetchProjectDocuments, searchKnowledge, fetchDocument }: KnowledgeCenterProps) {
  const [projects, setProjects] = React.useState<LoadState<WorkBuddyProject>>({ status: 'loading' })
  const [projectCursor, setProjectCursor] = React.useState<string | null>(null)
  const [projectsRevision, setProjectsRevision] = React.useState(0)
  const [loadingMoreProjects, setLoadingMoreProjects] = React.useState(false)
  const [projectError, setProjectError] = React.useState<string>()
  const [projectId, setProjectId] = React.useState('')
  const [projectDocuments, setProjectDocuments] = React.useState<LoadState<WorkBuddyProjectDocument>>({ status: 'idle' })
  const [projectDocumentsCursor, setProjectDocumentsCursor] = React.useState<string | null>(null)
  const [projectDocumentsRevision, setProjectDocumentsRevision] = React.useState(0)
  const [projectDocumentsMoreLoading, setProjectDocumentsMoreLoading] = React.useState(false)
  const [projectDocumentsError, setProjectDocumentsError] = React.useState<string>()
  const [query, setQuery] = React.useState('')
  const [results, setResults] = React.useState<LoadState<WorkBuddyKnowledgeHit>>({ status: 'idle' })
  const [selectedHit, setSelectedHit] = React.useState<WorkBuddyKnowledgeHit>()
  const [selectedDocumentId, setSelectedDocumentId] = React.useState<string>()
  const [document, setDocument] = React.useState<LoadOneState<WorkBuddyDocumentPreview>>({ status: 'idle' })
  const [documentMoreLoading, setDocumentMoreLoading] = React.useState(false)
  const [documentMoreError, setDocumentMoreError] = React.useState<string>()
  const [citationCopyState, setCitationCopyState] = React.useState<'idle' | 'copying' | 'copied' | 'failed'>('idle')
  const searchRequest = React.useRef<AbortController | null>(null)
  const documentRequest = React.useRef<AbortController | null>(null)
  const documentMoreRequest = React.useRef<AbortController | null>(null)
  const moreProjectsRequest = React.useRef<AbortController | null>(null)
  const projectDocumentsRequest = React.useRef<AbortController | null>(null)
  const projectDocumentsMoreRequest = React.useRef<AbortController | null>(null)
  const citationCopyGeneration = React.useRef(0)
  const citationCopyPending = React.useRef(false)

  React.useEffect(() => {
    const controller = new AbortController()
    setProjects({ status: 'loading' })
    setProjectError(undefined)
    void fetchProjects(null, controller.signal).then((page) => {
      if (controller.signal.aborted) return
      setProjects({ status: 'ready', value: page.items })
      setProjectCursor(page.nextCursor)
    }).catch((error: unknown) => {
      if (!controller.signal.aborted) setProjects({ status: 'error', message: messageOf(error) })
    })
    return () => { controller.abort() }
  }, [fetchProjects, projectsRevision])

  React.useEffect(() => {
    projectDocumentsMoreRequest.current?.abort()
    setProjectDocumentsMoreLoading(false)
    setProjectDocumentsError(undefined)
    setProjectDocumentsCursor(null)
    if (!projectId) {
      setProjectDocuments({ status: 'idle' })
      return
    }
    const controller = new AbortController()
    projectDocumentsRequest.current?.abort()
    projectDocumentsRequest.current = controller
    setProjectDocuments({ status: 'loading' })
    void fetchProjectDocuments(projectId, null, controller.signal).then((page) => {
      if (controller.signal.aborted) return
      setProjectDocuments({ status: 'ready', value: page.items })
      setProjectDocumentsCursor(page.nextCursor)
    }).catch((error: unknown) => {
      if (!controller.signal.aborted) setProjectDocuments({ status: 'error', message: messageOf(error) })
    }).finally(() => {
      if (projectDocumentsRequest.current === controller) projectDocumentsRequest.current = null
    })
    return () => { controller.abort() }
  }, [projectId, fetchProjectDocuments, projectDocumentsRevision])

  React.useEffect(() => () => {
    searchRequest.current?.abort()
    documentRequest.current?.abort()
    documentMoreRequest.current?.abort()
    moreProjectsRequest.current?.abort()
    projectDocumentsRequest.current?.abort()
    projectDocumentsMoreRequest.current?.abort()
    citationCopyGeneration.current += 1
    citationCopyPending.current = false
  }, [])

  const resetCitationCopy = (): void => {
    citationCopyGeneration.current += 1
    citationCopyPending.current = false
    setCitationCopyState('idle')
  }

  const copyCitation = (): void => {
    if (!selectedHit || citationCopyPending.current) return
    const citation = t('workbuddy.knowledge.citation', {
      docId: selectedHit.docId,
      chunkId: selectedHit.chunkId,
    })
    const text = [citation, selectedHit.headingPath, selectedHit.content]
      .filter((part): part is string => typeof part === 'string' && part.length > 0)
      .join('\n')
    const generation = ++citationCopyGeneration.current
    citationCopyPending.current = true
    setCitationCopyState('copying')
    void writeClipboard(text).then((accepted) => {
      if (generation === citationCopyGeneration.current) {
        setCitationCopyState(accepted ? 'copied' : 'failed')
      }
    }).catch(() => {
      if (generation === citationCopyGeneration.current) setCitationCopyState('failed')
    }).finally(() => {
      if (generation === citationCopyGeneration.current) citationCopyPending.current = false
    })
  }

  const loadMoreProjects = (): void => {
    if (projectCursor === null || moreProjectsRequest.current !== null) return
    const controller = new AbortController()
    moreProjectsRequest.current = controller
    setLoadingMoreProjects(true)
    setProjectError(undefined)
    void fetchProjects(projectCursor, controller.signal).then((page) => {
      if (controller.signal.aborted) return
      setProjects((current) => {
        const currentRows = current.status === 'ready' ? current.value : []
        const rows = new Map(currentRows.map(item => [item.id, item]))
        page.items.forEach(item => rows.set(item.id, item))
        return { status: 'ready', value: [...rows.values()] }
      })
      setProjectCursor(page.nextCursor)
    }).catch((error: unknown) => {
      if (!controller.signal.aborted) setProjectError(messageOf(error))
    }).finally(() => {
      if (moreProjectsRequest.current === controller) {
        moreProjectsRequest.current = null
        if (!controller.signal.aborted) setLoadingMoreProjects(false)
      }
    })
  }

  const loadMoreProjectDocuments = (): void => {
    if (!projectId || projectDocumentsCursor === null || projectDocumentsMoreRequest.current !== null) return
    const controller = new AbortController()
    projectDocumentsMoreRequest.current = controller
    setProjectDocumentsMoreLoading(true)
    setProjectDocumentsError(undefined)
    void fetchProjectDocuments(projectId, projectDocumentsCursor, controller.signal).then((page) => {
      if (controller.signal.aborted) return
      setProjectDocuments((current) => {
        const currentRows = current.status === 'ready' ? current.value : []
        const rows = new Map(currentRows.map(item => [item.docId, item]))
        page.items.forEach(item => rows.set(item.docId, item))
        return { status: 'ready', value: [...rows.values()] }
      })
      setProjectDocumentsCursor(page.nextCursor)
    }).catch((error: unknown) => {
      if (!controller.signal.aborted) setProjectDocumentsError(messageOf(error))
    }).finally(() => {
      if (projectDocumentsMoreRequest.current === controller) {
        projectDocumentsMoreRequest.current = null
        if (!controller.signal.aborted) setProjectDocumentsMoreLoading(false)
      }
    })
  }

  const editQuery = (nextQuery: string): void => {
    resetCitationCopy()
    searchRequest.current?.abort()
    documentRequest.current?.abort()
    documentMoreRequest.current?.abort()
    setQuery(nextQuery)
    setResults({ status: 'idle' })
    setSelectedHit(undefined)
    setSelectedDocumentId(undefined)
    setDocument({ status: 'idle' })
    setDocumentMoreLoading(false)
    setDocumentMoreError(undefined)
  }

  const submitSearch = (event: React.FormEvent<HTMLFormElement>): void => {
    event.preventDefault()
    const normalized = query.trim()
    if (!projectId || !normalized) return
    resetCitationCopy()
    searchRequest.current?.abort()
    documentRequest.current?.abort()
    documentMoreRequest.current?.abort()
    const controller = new AbortController()
    searchRequest.current = controller
    setResults({ status: 'loading' })
    setSelectedHit(undefined)
    setSelectedDocumentId(undefined)
    setDocument({ status: 'idle' })
    setDocumentMoreLoading(false)
    setDocumentMoreError(undefined)
    void searchKnowledge(projectId, normalized, controller.signal).then((items) => {
      if (!controller.signal.aborted) setResults({ status: 'ready', value: items })
    }).catch((error: unknown) => {
      if (!controller.signal.aborted) setResults({ status: 'error', message: messageOf(error) })
    }).finally(() => {
      if (searchRequest.current === controller) searchRequest.current = null
    })
  }

  const selectProject = (nextProjectId: string): void => {
    resetCitationCopy()
    searchRequest.current?.abort()
    documentRequest.current?.abort()
    documentMoreRequest.current?.abort()
    projectDocumentsRequest.current?.abort()
    projectDocumentsMoreRequest.current?.abort()
    setProjectId(nextProjectId)
    setProjectDocuments({ status: nextProjectId ? 'loading' : 'idle' })
    setProjectDocumentsCursor(null)
    setProjectDocumentsMoreLoading(false)
    setProjectDocumentsError(undefined)
    setResults({ status: 'idle' })
    setSelectedHit(undefined)
    setSelectedDocumentId(undefined)
    setDocument({ status: 'idle' })
    setDocumentMoreLoading(false)
    setDocumentMoreError(undefined)
  }

  const openDocument = (docId: string, hit?: WorkBuddyKnowledgeHit): void => {
    resetCitationCopy()
    documentRequest.current?.abort()
    documentMoreRequest.current?.abort()
    setDocumentMoreLoading(false)
    setDocumentMoreError(undefined)
    const controller = new AbortController()
    documentRequest.current = controller
    setSelectedHit(hit)
    setSelectedDocumentId(docId)
    setDocument({ status: 'loading' })
    void fetchDocument(projectId, docId, null, controller.signal).then((value) => {
      if (!controller.signal.aborted) setDocument({ status: 'ready', value })
    }).catch((error: unknown) => {
      if (!controller.signal.aborted) setDocument({ status: 'error', message: messageOf(error) })
    })
  }

  const openSource = (hit: WorkBuddyKnowledgeHit): void => { openDocument(hit.docId, hit) }

  const loadMoreDocument = (): void => {
    if (document.status !== 'ready' || documentMoreRequest.current !== null) return
    const cursor = document.value.preview?.nextCursor
    if (!cursor) return
    const controller = new AbortController()
    documentMoreRequest.current = controller
    setDocumentMoreLoading(true)
    setDocumentMoreError(undefined)
    void fetchDocument(projectId, document.value.docId, cursor, controller.signal).then((nextPage) => {
      if (controller.signal.aborted) return
      setDocument((current) => {
        if (current.status !== 'ready' || current.value.docId !== nextPage.docId) return current
        const previous = current.value.preview
        const items = new Map((previous?.items ?? []).map(item => [item.chunkId, item]))
        nextPage.preview?.items.forEach((item) => {
          const existing = items.get(item.chunkId)
          items.set(item.chunkId, existing
            ? { ...existing, content: existing.content + item.content }
            : item)
        })
        return {
          status: 'ready',
          value: {
            ...current.value,
            preview: {
              items: [...items.values()],
              truncated: nextPage.preview?.truncated ?? false,
              nextCursor: nextPage.preview?.nextCursor ?? null,
            },
          },
        }
      })
    }).catch((error: unknown) => {
      if (!controller.signal.aborted) setDocumentMoreError(messageOf(error))
    }).finally(() => {
      if (documentMoreRequest.current === controller) {
        documentMoreRequest.current = null
        if (!controller.signal.aborted) setDocumentMoreLoading(false)
      }
    })
  }

  const reloadDocument = (): void => {
    if (selectedDocumentId) openDocument(selectedDocumentId, selectedHit)
  }

  const projectRows = projects.status === 'ready' ? projects.value : []
  const documentRows = projectDocuments.status === 'ready' ? projectDocuments.value : []
  const selectedDocument = document.status === 'ready' ? document.value : undefined

  return (
    <div className={styles.knowledgeCenter}>
      <div className={styles.sectionHeader}>
        <div><span className={styles.sectionLabel}>{t('workbuddy.tab.knowledge')}</span><h2>{t('workbuddy.knowledge.heading')}</h2></div>
      </div>
      <p className={styles.directoryNote}>{t('workbuddy.knowledge.scopeNote')}</p>
      {projects.status === 'loading' ? <p className={styles.status} role="status">{t('workbuddy.loading')}</p> : null}
      {projects.status === 'error' ? <div className={styles.failure} role="alert"><span>{t('workbuddy.knowledge.projectsError', { error: projects.message })}</span>
        <button type="button" className={styles.textButton} onClick={() => { setProjectsRevision(value => value + 1) }}>{t('workbuddy.retry')}</button>
      </div> : null}
      {projects.status === 'ready' && projectRows.length === 0 ? <p className={styles.empty}>{t('workbuddy.knowledge.noProjects')}</p> : null}
      {projectRows.length > 0 ? (
        <form className={styles.knowledgeSearch} onSubmit={submitSearch}>
          <label className={styles.knowledgeProject}>
            <span>{t('workbuddy.knowledge.project')}</span>
            <select value={projectId} onChange={(event) => { selectProject(event.currentTarget.value) }}>
              <option value="">{t('workbuddy.knowledge.chooseProject')}</option>
              {projectRows.map(project => <option key={project.id} value={project.id}>{project.name}</option>)}
            </select>
          </label>
          <label className={styles.knowledgeQuery}>
            <span>{t('workbuddy.knowledge.query')}</span>
            <input type="search" value={query} maxLength={200} placeholder={t('workbuddy.knowledge.queryPlaceholder')}
              onChange={(event) => { editQuery(event.currentTarget.value) }} />
          </label>
          <button type="submit" className={styles.manageButton} disabled={!projectId || !query.trim() || results.status === 'loading'}>
            {results.status === 'loading' ? t('workbuddy.knowledge.searching') : t('workbuddy.knowledge.search')}
          </button>
        </form>
      ) : null}
      {projectCursor !== null ? <button type="button" className={styles.textButton} disabled={loadingMoreProjects}
        onClick={loadMoreProjects}>{loadingMoreProjects ? t('workbuddy.loading') : t('workbuddy.knowledge.moreProjects')}</button> : null}
      {projectError ? <p role="alert">{t('workbuddy.knowledge.projectsError', { error: projectError })}</p> : null}

      {projectId ? <section className={styles.knowledgeDocuments} aria-label={t('workbuddy.knowledge.documentsHeading')}>
        <div className={styles.sectionHeader}>
          <div><span className={styles.sectionLabel}>{t('workbuddy.knowledge.projectDocuments')}</span><h3>{t('workbuddy.knowledge.documentsHeading')}</h3></div>
        </div>
        {projectDocuments.status === 'loading' ? <p className={styles.status} role="status">{t('workbuddy.knowledge.documentsLoading')}</p> : null}
        {projectDocuments.status === 'error' ? <div className={styles.failure} role="alert">
          <span>{t('workbuddy.knowledge.documentsError', { error: projectDocuments.message })}</span>
          <button type="button" className={styles.textButton} onClick={() => { setProjectDocumentsRevision(value => value + 1) }}>{t('workbuddy.retry')}</button>
        </div> : null}
        {projectDocuments.status === 'ready' && documentRows.length === 0 ? <p className={styles.empty}>{t('workbuddy.knowledge.documentsEmpty')}</p> : null}
        {documentRows.length > 0 ? <div className={styles.knowledgeResults}>
          {documentRows.map(item => <article key={item.docId} className={styles.knowledgeHit}>
            <div className={styles.knowledgeHitHeading}>
              <div><strong>{item.title || item.filename}</strong><small>{item.filename}</small></div>
              <span>{t('workbuddy.knowledge.documentChunks', { count: String(item.chunkCount) })}</span>
            </div>
            {item.summary ? <p>{item.summary}</p> : null}
            <small>{t('workbuddy.knowledge.documentStatus', { lifecycle: item.lifecycleStatus, review: item.reviewStatus })}</small>
            <button type="button" className={styles.textButton} onClick={() => { openDocument(item.docId) }}>{t('workbuddy.knowledge.openDocument')}</button>
          </article>)}
        </div> : null}
        {projectDocumentsError ? <p className={styles.failure} role="alert">{t('workbuddy.knowledge.documentsMoreError', { error: projectDocumentsError })}</p> : null}
        {projectDocumentsCursor !== null ? <button type="button" className={styles.textButton}
          disabled={projectDocumentsMoreLoading} onClick={loadMoreProjectDocuments}>
          {projectDocumentsMoreLoading ? t('workbuddy.knowledge.documentsLoadingMore')
            : projectDocumentsError ? t('workbuddy.knowledge.documentsRetryMore') : t('workbuddy.knowledge.documentsMore')}
        </button> : null}
      </section> : null}

      {results.status === 'loading' ? <p className={styles.status} role="status">{t('workbuddy.knowledge.searching')}</p> : null}
      {results.status === 'error' ? <p className={styles.failure} role="alert">{t('workbuddy.knowledge.searchError', { error: results.message })}</p> : null}
      {results.status === 'ready' && results.value.length === 0 ? <p className={styles.empty}>{t('workbuddy.knowledge.noResults')}</p> : null}
      {results.status === 'ready' && results.value.length > 0 ? (
        <div className={styles.knowledgeResults}>
          {results.value.map((hit, index) => (
            <article key={`${hit.docId}:${hit.chunkId}:${index}`} className={styles.knowledgeHit}>
              <div className={styles.knowledgeHitHeading}>
                <div><strong>{t('workbuddy.knowledge.resultNumber', { number: String(index + 1) })}</strong>
                  <small>{hit.headingPath || hit.docId}</small></div>
                {typeof hit.score === 'number' ? <span>{t('workbuddy.knowledge.score', { score: hit.score.toFixed(3) })}</span> : null}
              </div>
              <p>{hit.content}</p>
              <button type="button" className={styles.textButton} onClick={() => { openSource(hit) }}>{t('workbuddy.knowledge.openSource')}</button>
            </article>
          ))}
        </div>
      ) : null}
      {selectedDocumentId ? (
        <section className={styles.knowledgeSource} aria-label={t('workbuddy.knowledge.sourceDetail')}>
          <div className={styles.sectionHeader}>
            <div><span className={styles.sectionLabel}>{t('workbuddy.knowledge.sourceDetail')}</span>
              <h3>{selectedDocument?.metadata?.title || selectedDocument?.filename || selectedHit?.docId || selectedDocumentId}</h3></div>
          </div>
          {document.status === 'loading' ? <p className={styles.status} role="status">{t('workbuddy.loading')}</p> : null}
          {document.status === 'error' ? <p className={styles.failure} role="alert">{t('workbuddy.knowledge.documentError', { error: document.message })}</p> : null}
          {selectedDocument ? <dl className={styles.knowledgeMetadata}>
            <div><dt>{t('workbuddy.knowledge.file')}</dt><dd>{selectedDocument.filename}</dd></div>
            {selectedDocument.docVersion ? <div><dt>{t('workbuddy.knowledge.version')}</dt><dd>{selectedDocument.docVersion}</dd></div> : null}
            {selectedDocument.reviewStatus ? <div><dt>{t('workbuddy.knowledge.reviewStatus')}</dt><dd>{selectedDocument.reviewStatus}</dd></div> : null}
            {selectedDocument.sourceAuthority ? <div><dt>{t('workbuddy.knowledge.authority')}</dt><dd>{selectedDocument.sourceAuthority}</dd></div> : null}
            {selectedDocument.summary ? <div><dt>{t('workbuddy.knowledge.summary')}</dt><dd>{selectedDocument.summary}</dd></div> : null}
            {selectedDocument.ingestion ? <div><dt>{t('workbuddy.knowledge.ingestion')}</dt><dd>{t('workbuddy.knowledge.ingestionProgress', {
              status: selectedDocument.ingestion.status,
              stage: selectedDocument.ingestion.stage,
              progress: String(selectedDocument.ingestion.progress),
            })}</dd></div> : null}
          </dl> : null}
          {selectedDocument?.preview ? <section className={styles.knowledgePreview} aria-label={t('workbuddy.knowledge.preview')}>
            <h4>{t('workbuddy.knowledge.preview')}</h4>
            {selectedDocument.preview.items.map(item => <article key={item.chunkId}>
              {item.headingPath ? <strong>{item.headingPath}</strong> : null}
              <p>{item.content}</p>
            </article>)}
            {selectedDocument.preview.items.length === 0 ? <p className={styles.empty}>{t('workbuddy.knowledge.previewUnavailable')}</p> : null}
            {selectedDocument.preview.truncated ? <p className={styles.status}>{t('workbuddy.knowledge.previewTruncated')}</p> : null}
            {documentMoreError ? <p className={styles.failure} role="alert">
              {t('workbuddy.knowledge.previewMoreError', { error: documentMoreError })}
            </p> : null}
            {selectedDocument.preview.nextCursor ? <button type="button" className={styles.textButton}
              disabled={documentMoreLoading}
              onClick={documentMoreError ? reloadDocument : loadMoreDocument}>
              {documentMoreLoading ? t('workbuddy.knowledge.previewMoreLoading')
                : documentMoreError ? t('workbuddy.knowledge.previewReload') : t('workbuddy.knowledge.previewMore')}
            </button> : null}
          </section> : null}
          {selectedHit ? <>
            <p className={styles.knowledgeExcerpt}>{selectedHit.content}</p>
            <div className={styles.knowledgeCitation}>
              <small>{t('workbuddy.knowledge.citation', { docId: selectedHit.docId, chunkId: selectedHit.chunkId })}</small>
              <button type="button" className={styles.textButton} disabled={citationCopyState === 'copying'} onClick={copyCitation}>
                {t('workbuddy.knowledge.copyCitation')}
              </button>
              {citationCopyState === 'copying' ? <small className={styles.citationStatus} role="status">{t('workbuddy.knowledge.copyCitationPending')}</small> : null}
              {citationCopyState === 'copied' ? <small className={styles.citationStatus} role="status">{t('workbuddy.knowledge.copyCitationSuccess')}</small> : null}
              {citationCopyState === 'failed' ? <small className={styles.citationFailure} role="alert">{t('workbuddy.knowledge.copyCitationFailure')}</small> : null}
            </div>
          </> : null}
        </section>
      ) : null}
    </div>
  )
}
