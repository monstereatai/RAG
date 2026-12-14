// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { SessionListState } from '@deepseek-ai/dsh-api-session-controller/client'
import type { WorkspaceSnapshot } from '@deepseek-ai/dsh-api-workspace-controller/client'
import { allowAllAccess, makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { zh as commonZh } from '@deepseek-ai/dsh-client-locale/src/locales/zh.ts'
import { WorkBuddyPage, type WorkBuddyPageProps } from '../src/client/WorkBuddyPage.tsx'
import { zh } from '../src/client/locales.ts'

const originalClipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard')

afterEach(() => {
  cleanup()
  if (originalClipboard === undefined) Reflect.deleteProperty(navigator, 'clipboard')
  else Object.defineProperty(navigator, 'clipboard', originalClipboard)
})

const unused = (): never => { throw new Error('WorkBuddyPage does not read this standard hook') }
const pluginNavigation = (available: boolean): WorkBuddyPageProps['usePluginNavigation'] => selector => selector(available)

const sessionId = 'workbuddy-session' as SessionListState['ids'][number]
const sessionState: SessionListState = {
  ids: [sessionId],
  byId: {
    [sessionId]: {
      id: sessionId,
      displayTitle: '当前会话',
      cwd: '/projects/demo',
      running: false,
      blank: false,
      updatedAt: 1,
      retainedBy: { mainView: 1 },
    },
  },
  phase: 'ready',
  projectionsBySession: {},
}

describe('WorkBuddyPage', () => {
  it('starts an expert, lists session Skills, opens a Skill file, and routes to connector settings', async () => {
    const startExpert = vi.fn()
    const openSkillFile = vi.fn()
    const openConnectorSettings = vi.fn()
    const fetchExperts = vi.fn(async () => [{ id: 'product-expert', name: '产品专家', description: '整理目标和验收条件' }])
    const fetchSkills = vi.fn(async () => [{
      name: 'repo-review', description: '审查当前仓库变更。', path: 'skills/repo-review/SKILL.md', modelInvocable: false,
    }])
    const fetchConnectors = vi.fn<WorkBuddyPageProps['fetchConnectors']>(async () => [{
      id: 'linear', name: 'Linear', enabled: true, state: 'connected' as const, tools: [{ name: 'issues.list' }],
    }])
    const useSessions: WorkBuddyPageProps['useSessions'] = selector => selector(sessionState)
    const t = makeTranslate(zh, commonZh) as WorkBuddyPageProps['t']

    render(<WorkBuddyPage
      usePanelInfo={unused}
      useSessions={useSessions}
      usePluginNavigation={pluginNavigation(true)}
      useRemoteAccess={allowAllAccess.useRemoteAccess}
      useSessionStatus={unused}
      useSessionRetainInfo={unused}
      useSessionAccess={allowAllAccess.useSessionAccess}
      useWorkspaces={unused}
      useWorkspaceAccess={allowAllAccess.useWorkspaceAccess}
      useContextMenu={unused}
      useResource={unused}
      t={t}
      fetchExperts={fetchExperts}
      fetchDigitalEmployees={vi.fn(async () => [])}
      setDigitalEmployeeFavorite={vi.fn(async () => {})}
      fetchKnowledgeProjects={vi.fn(async () => ({ items: [], nextCursor: null }))}
      fetchProjectDocuments={vi.fn(async () => ({ items: [], nextCursor: null }))}
      fetchWorkspaceLinks={vi.fn(async () => ({ items: [], nextCursor: null }))}
      linkWorkspace={vi.fn(async () => {})}
      unlinkWorkspace={vi.fn(async () => {})}
      searchProjectKnowledge={vi.fn(async () => [])}
      fetchKnowledgeDocument={vi.fn(async () => ({ docId: 'doc-1', filename: 'guide.md' }))}
      fetchSkills={fetchSkills}
      fetchConnectors={fetchConnectors}
      startExpert={startExpert}
      openSkillFile={openSkillFile}
      openConnectorSettings={openConnectorSettings}
    />)

    fireEvent.click(await screen.findByRole('button', { name: /产品专家/ }))
    expect(startExpert).toHaveBeenCalledWith('product-expert')

    fireEvent.click(screen.getByRole('button', { name: 'Skills' }))
    fireEvent.click(await screen.findByRole('button', { name: '查看文件' }))
    expect(fetchSkills).toHaveBeenCalledWith(sessionId, expect.any(AbortSignal))
    expect(openSkillFile).toHaveBeenCalledWith(sessionId, '/projects/demo', 'skills/repo-review/SKILL.md')

    fetchConnectors.mockResolvedValueOnce([{ id: 'linear', name: 'Linear', enabled: true, state: 'reconnecting', tools: [] }])
    vi.useFakeTimers()
    try {
      await act(async () => { fireEvent.click(screen.getByRole('button', { name: '连接器' })) })
      expect(screen.getByText('重连中')).toBeTruthy()
      await act(async () => { await vi.advanceTimersByTimeAsync(3000) })
      expect(screen.getByText('已连接')).toBeTruthy()
      expect(screen.getByText('1 个工具')).toBeTruthy()
      fireEvent.click(screen.getByRole('button', { name: '专家' }))
      await act(async () => { await vi.advanceTimersByTimeAsync(6000) })
      expect(fetchConnectors).toHaveBeenCalledTimes(2)
    } finally { vi.useRealTimers() }
    fireEvent.click(screen.getByRole('button', { name: '连接器' }))
    expect(await screen.findByText('Linear')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '打开连接器设置' }))
    expect(fetchConnectors).toHaveBeenCalledTimes(3)
    expect(openConnectorSettings).toHaveBeenCalledOnce()
  })

  it('loads the authorized employee directory with search, category, favorite, and detail views', async () => {
    const setFavorite = vi.fn(async () => {})
    const fetchDigitalEmployees = vi.fn(async (query: string, _signal: AbortSignal) => [
      {
        id: 'digital.data.analyst', name: '数据数字员工', jobTitle: '数据分析师', roleFamily: 'data' as const,
        aliases: ['分析'], capabilitySummary: 'data · 数据分析师', favorite: true,
      },
      {
        id: 'digital.ecommerce.operator', name: '电商数字员工', jobTitle: '电商运营', roleFamily: 'ecommerce' as const,
        aliases: ['店铺'], capabilitySummary: 'ecommerce · 电商运营', favorite: false,
      },
    ].filter(employee => !query || `${employee.name} ${employee.jobTitle} ${employee.aliases.join(' ')}`.includes(query)))
    const useSessions: WorkBuddyPageProps['useSessions'] = selector => selector(sessionState)
    const t = makeTranslate(zh, commonZh) as WorkBuddyPageProps['t']
    render(<WorkBuddyPage
      usePanelInfo={unused}
      useSessions={useSessions}
      usePluginNavigation={pluginNavigation(false)}
      useRemoteAccess={allowAllAccess.useRemoteAccess}
      useSessionStatus={unused}
      useSessionRetainInfo={unused}
      useSessionAccess={allowAllAccess.useSessionAccess}
      useWorkspaces={unused}
      useWorkspaceAccess={allowAllAccess.useWorkspaceAccess}
      useContextMenu={unused}
      useResource={unused}
      t={t}
      fetchExperts={vi.fn(async () => [])}
      fetchDigitalEmployees={fetchDigitalEmployees}
      setDigitalEmployeeFavorite={setFavorite}
      fetchKnowledgeProjects={vi.fn(async () => ({ items: [], nextCursor: null }))}
      fetchProjectDocuments={vi.fn(async () => ({ items: [], nextCursor: null }))}
      fetchWorkspaceLinks={vi.fn(async () => ({ items: [], nextCursor: null }))}
      linkWorkspace={vi.fn(async () => {})}
      unlinkWorkspace={vi.fn(async () => {})}
      searchProjectKnowledge={vi.fn(async () => [])}
      fetchKnowledgeDocument={vi.fn(async () => ({ docId: 'doc-1', filename: 'guide.md' }))}
      fetchSkills={vi.fn(async () => [])}
      fetchConnectors={vi.fn(async () => [])}
      startExpert={vi.fn()}
      openSkillFile={vi.fn()}
      openConnectorSettings={vi.fn()}
    />)

    fireEvent.click(screen.getByRole('button', { name: '数字员工' }))
    expect(await screen.findByText('数据数字员工')).toBeTruthy()
    expect(screen.getByText('电商数字员工')).toBeTruthy()
    expect(fetchDigitalEmployees).toHaveBeenCalledWith('', expect.any(AbortSignal))

    fireEvent.click(screen.getByRole('button', { name: /^数据$/ }))
    expect(screen.getByText('数据数字员工')).toBeTruthy()
    expect(screen.queryByText('电商数字员工')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '仅看收藏' }))
    fireEvent.click(screen.getByRole('button', { name: /数据数字员工/ }))
    expect(await screen.findAllByText('数据分析师')).toHaveLength(2)
    expect(screen.getByText('分析')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '取消收藏' }))
    expect(await screen.findByText('没有符合当前筛选条件的数字员工。')).toBeTruthy()
    expect(setFavorite).toHaveBeenCalledWith('digital.data.analyst', false, expect.any(AbortSignal))

    fireEvent.click(screen.getByRole('button', { name: '全部类别' }))
    fireEvent.click(screen.getByRole('button', { name: '仅看收藏' }))
    fireEvent.change(screen.getByRole('searchbox', { name: '搜索数字员工' }), { target: { value: '电商' } })
    expect(await screen.findByText('电商数字员工')).toBeTruthy()
    expect(screen.queryByText('数据数字员工')).toBeNull()
    expect(fetchDigitalEmployees).toHaveBeenLastCalledWith('电商', expect.any(AbortSignal))
    fireEvent.click(screen.getByRole('button', { name: '连接器' }))
    expect(await screen.findByText('还没有配置连接器。')).toBeTruthy()
    expect(screen.queryByRole('button', { name: '打开连接器设置' })).toBeNull()
  })

  it('shows a recoverable error when the enterprise directory is unavailable', async () => {
    const fetchDigitalEmployees = vi.fn()
      .mockRejectedValueOnce(new Error('directory unavailable'))
      .mockResolvedValueOnce([])
    const useSessions: WorkBuddyPageProps['useSessions'] = selector => selector(sessionState)
    const t = makeTranslate(zh, commonZh) as WorkBuddyPageProps['t']
    render(<WorkBuddyPage
      usePanelInfo={unused}
      useSessions={useSessions}
      usePluginNavigation={pluginNavigation(false)}
      useRemoteAccess={allowAllAccess.useRemoteAccess}
      useSessionStatus={unused}
      useSessionRetainInfo={unused}
      useSessionAccess={allowAllAccess.useSessionAccess}
      useWorkspaces={unused}
      useWorkspaceAccess={allowAllAccess.useWorkspaceAccess}
      useContextMenu={unused}
      useResource={unused}
      t={t}
      fetchExperts={vi.fn(async () => [])}
      fetchDigitalEmployees={fetchDigitalEmployees}
      setDigitalEmployeeFavorite={vi.fn(async () => {})}
      fetchKnowledgeProjects={vi.fn(async () => ({ items: [], nextCursor: null }))}
      fetchProjectDocuments={vi.fn(async () => ({ items: [], nextCursor: null }))}
      fetchWorkspaceLinks={vi.fn(async () => ({ items: [], nextCursor: null }))}
      linkWorkspace={vi.fn(async () => {})}
      unlinkWorkspace={vi.fn(async () => {})}
      searchProjectKnowledge={vi.fn(async () => [])}
      fetchKnowledgeDocument={vi.fn(async () => ({ docId: 'doc-1', filename: 'guide.md' }))}
      fetchSkills={vi.fn(async () => [])}
      fetchConnectors={vi.fn(async () => [])}
      startExpert={vi.fn()}
      openSkillFile={vi.fn()}
      openConnectorSettings={vi.fn()}
    />)
    fireEvent.click(screen.getByRole('button', { name: '数字员工' }))
    expect(await screen.findByRole('alert')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '重试' }))
    expect(await screen.findByText('当前没有可访问的企业数字员工。')).toBeTruthy()
    expect(fetchDigitalEmployees).toHaveBeenCalledTimes(2)
  })

  it('keeps a digital employee unchanged when saving a favorite fails', async () => {
    const fetchDigitalEmployees = vi.fn(async () => [{
      id: 'digital.data.analyst', name: '数据数字员工', jobTitle: '数据分析师', roleFamily: 'data' as const,
      aliases: [], capabilitySummary: 'data · 数据分析师', favorite: false,
    }])
    const setFavorite = vi.fn().mockRejectedValueOnce(new Error('Redis unavailable'))
    const useSessions: WorkBuddyPageProps['useSessions'] = selector => selector(sessionState)
    const t = makeTranslate(zh, commonZh) as WorkBuddyPageProps['t']
    render(<WorkBuddyPage
      usePanelInfo={unused}
      useSessions={useSessions}
      usePluginNavigation={pluginNavigation(false)}
      useRemoteAccess={allowAllAccess.useRemoteAccess}
      useSessionStatus={unused}
      useSessionRetainInfo={unused}
      useSessionAccess={allowAllAccess.useSessionAccess}
      useWorkspaces={unused}
      useWorkspaceAccess={allowAllAccess.useWorkspaceAccess}
      useContextMenu={unused}
      useResource={unused}
      t={t}
      fetchExperts={vi.fn(async () => [])}
      fetchDigitalEmployees={fetchDigitalEmployees}
      setDigitalEmployeeFavorite={setFavorite}
      fetchKnowledgeProjects={vi.fn(async () => ({ items: [], nextCursor: null }))}
      fetchProjectDocuments={vi.fn(async () => ({ items: [], nextCursor: null }))}
      fetchWorkspaceLinks={vi.fn(async () => ({ items: [], nextCursor: null }))}
      linkWorkspace={vi.fn(async () => {})}
      unlinkWorkspace={vi.fn(async () => {})}
      searchProjectKnowledge={vi.fn(async () => [])}
      fetchKnowledgeDocument={vi.fn(async () => ({ docId: 'doc-1', filename: 'guide.md' }))}
      fetchSkills={vi.fn(async () => [])}
      fetchConnectors={vi.fn(async () => [])}
      startExpert={vi.fn()}
      openSkillFile={vi.fn()}
      openConnectorSettings={vi.fn()}
    />)
    fireEvent.click(screen.getByRole('button', { name: '数字员工' }))
    fireEvent.click(await screen.findByRole('button', { name: /数据数字员工/ }))
    fireEvent.click(screen.getByRole('button', { name: '收藏数字员工' }))
    expect(await screen.findByRole('alert')).toBeTruthy()
    expect(screen.getByRole('button', { name: '收藏数字员工' })).toBeTruthy()
  })

  it('searches only after selecting a project and displays the returned citation and authorized document metadata', async () => {
    const writeText = vi.fn()
      .mockRejectedValueOnce(new Error('clipboard denied'))
      .mockResolvedValueOnce(undefined)
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    })
    const fetchKnowledgeProjects = vi.fn(async (cursor: string | null) => ({
      items: cursor === null ? [{ id: 'project-1', name: '客服知识项目' }] : [],
      nextCursor: null,
    }))
    const searchProjectKnowledge = vi.fn(async () => [{
      id: 'chunk-1', docId: 'doc-1', chunkId: 'chunk-1', content: '退货申请需要在签收后七日内提交。',
      headingPath: '售后流程 › 退货', score: 0.812,
    }])
    let failNextDocumentPage = true
    const fetchKnowledgeDocument = vi.fn(async (_projectId: string, _docId: string, cursor: string | null) => {
      if (cursor === 'cursor-1' && failNextDocumentPage) {
        failNextDocumentPage = false
        throw new Error('connection reset')
      }
      return cursor === null ? ({
        docId: 'doc-1', filename: '售后政策.md', docVersion: 'v3', reviewStatus: 'approved',
        metadata: { title: '售后政策', summary: '退货与换货流程说明。' },
        preview: { items: [{ chunkId: 'chunk-source-1', headingPath: '退款规则', content: '预览中的原始知识片段。' }], truncated: true, nextCursor: 'cursor-1' },
        ingestion: { status: 'completed', stage: 'indexed', progress: 100, updatedAt: '2026-12-06T00:00:00.000Z' },
      }) : ({
        docId: 'doc-1', filename: '售后政策.md',
        preview: { items: [{ chunkId: 'chunk-source-1', headingPath: '退款规则', content: '第二页的原始知识片段。' }], truncated: false, nextCursor: null },
      })
    })
    const useSessions: WorkBuddyPageProps['useSessions'] = selector => selector(sessionState)
    const t = makeTranslate(zh, commonZh) as WorkBuddyPageProps['t']
    render(<WorkBuddyPage
      usePanelInfo={unused}
      useSessions={useSessions}
      usePluginNavigation={pluginNavigation(false)}
      useRemoteAccess={allowAllAccess.useRemoteAccess}
      useSessionStatus={unused}
      useSessionRetainInfo={unused}
      useSessionAccess={allowAllAccess.useSessionAccess}
      useWorkspaces={unused}
      useWorkspaceAccess={allowAllAccess.useWorkspaceAccess}
      useContextMenu={unused}
      useResource={unused}
      t={t}
      fetchExperts={vi.fn(async () => [])}
      fetchDigitalEmployees={vi.fn(async () => [])}
      setDigitalEmployeeFavorite={vi.fn(async () => {})}
      fetchKnowledgeProjects={fetchKnowledgeProjects}
      fetchProjectDocuments={vi.fn(async () => ({ items: [], nextCursor: null }))}
      fetchWorkspaceLinks={vi.fn(async () => ({ items: [], nextCursor: null }))}
      linkWorkspace={vi.fn(async () => {})}
      unlinkWorkspace={vi.fn(async () => {})}
      searchProjectKnowledge={searchProjectKnowledge}
      fetchKnowledgeDocument={fetchKnowledgeDocument}
      fetchSkills={vi.fn(async () => [])}
      fetchConnectors={vi.fn(async () => [])}
      startExpert={vi.fn()}
      openSkillFile={vi.fn()}
      openConnectorSettings={vi.fn()}
    />)

    fireEvent.click(screen.getByRole('button', { name: '知识中心' }))
    const projectPicker = await screen.findByRole('combobox', { name: '企业项目' })
    const searchButton = screen.getByRole('button', { name: '搜索知识' }) as HTMLButtonElement
    expect(searchButton.disabled).toBe(true)
    fireEvent.change(projectPicker, { target: { value: 'project-1' } })
    fireEvent.change(screen.getByRole('searchbox', { name: '知识问题' }), { target: { value: '退货期限' } })
    expect(searchButton.disabled).toBe(false)
    fireEvent.click(searchButton)
    expect(await screen.findByText('退货申请需要在签收后七日内提交。')).toBeTruthy()
    expect(searchProjectKnowledge).toHaveBeenCalledWith('project-1', '退货期限', expect.any(AbortSignal))
    fireEvent.click(screen.getByRole('button', { name: '查看来源信息' }))
    expect(await screen.findByRole('heading', { name: '售后政策' })).toBeTruthy()
    expect(screen.getByText('approved')).toBeTruthy()
    expect(screen.getByText('预览中的原始知识片段。')).toBeTruthy()
    expect(screen.getByText(/completed · indexed · 100%/)).toBeTruthy()
    expect(screen.getByText('每页最多显示 8 KB，可继续加载后续内容。')).toBeTruthy()
    expect(screen.getByText(/文档 doc-1 · 片段 chunk-1/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '复制引用' }))
    expect(await screen.findByText('复制失败，请重试')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '复制引用' }))
    expect(await screen.findByText('引用已复制')).toBeTruthy()
    expect(writeText).toHaveBeenNthCalledWith(2,
      '文档 doc-1 · 片段 chunk-1\n售后流程 › 退货\n退货申请需要在签收后七日内提交。',
    )
    expect(fetchKnowledgeDocument).toHaveBeenCalledWith('project-1', 'doc-1', null, expect.any(AbortSignal))
    fireEvent.click(screen.getByRole('button', { name: '加载更多内容' }))
    expect(await screen.findByText('继续读取失败：connection reset')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '重新加载预览' }))
    expect(await screen.findByRole('button', { name: '加载更多内容' })).toBeTruthy()
    expect(fetchKnowledgeDocument).toHaveBeenCalledTimes(3)
    fireEvent.click(screen.getByRole('button', { name: '加载更多内容' }))
    expect(await screen.findByText('预览中的原始知识片段。第二页的原始知识片段。')).toBeTruthy()
    expect(fetchKnowledgeDocument).toHaveBeenLastCalledWith('project-1', 'doc-1', 'cursor-1', expect.any(AbortSignal))
    expect(screen.queryByRole('button', { name: '加载更多内容' })).toBeNull()
    expect(fetchKnowledgeProjects).toHaveBeenCalledWith(null, expect.any(AbortSignal))
  })

  it('lists project documents with pagination and opens an authorized preview', async () => {
    const fetchProjectDocuments = vi.fn(async (_projectId: string, cursor: string | null) => cursor === null ? ({
      items: [{
        docId: 'doc-1', filename: '员工手册.md', createdAt: '2026-12-10T00:00:00.000Z',
        title: '员工手册', summary: '请假和考勤规则', docVersion: 'v2', sourceAuthority: 'official',
        reviewStatus: 'approved', lifecycleStatus: 'effective', chunkCount: 4,
      }],
      nextCursor: 'doc-1',
    }) : ({
      items: [{
        docId: 'doc-2', filename: '项目流程.md', createdAt: '2026-12-09T00:00:00.000Z',
        title: '项目流程', summary: null, docVersion: null, sourceAuthority: 'normal',
        reviewStatus: 'approved', lifecycleStatus: 'effective', chunkCount: 2,
      }],
      nextCursor: null,
    }))
    const fetchKnowledgeDocument = vi.fn(async (projectId: string, docId: string) => ({
      docId,
      filename: '员工手册.md',
      projectId,
      metadata: { title: '员工手册' },
      preview: { items: [{ chunkId: 'chunk-1', headingPath: '请假', content: '年假规则。' }], truncated: false, nextCursor: null },
    }))
    const useSessions: WorkBuddyPageProps['useSessions'] = selector => selector(sessionState)
    const t = makeTranslate(zh, commonZh) as WorkBuddyPageProps['t']
    render(<WorkBuddyPage
      usePanelInfo={unused}
      useSessions={useSessions}
      usePluginNavigation={pluginNavigation(false)}
      useRemoteAccess={allowAllAccess.useRemoteAccess}
      useSessionStatus={unused}
      useSessionRetainInfo={unused}
      useSessionAccess={allowAllAccess.useSessionAccess}
      useWorkspaces={unused}
      useWorkspaceAccess={allowAllAccess.useWorkspaceAccess}
      useContextMenu={unused}
      useResource={unused}
      t={t}
      fetchExperts={vi.fn(async () => [])}
      fetchDigitalEmployees={vi.fn(async () => [])}
      setDigitalEmployeeFavorite={vi.fn(async () => {})}
      fetchKnowledgeProjects={vi.fn(async () => ({ items: [{ id: 'project-1', name: '企业项目' }], nextCursor: null }))}
      fetchProjectDocuments={fetchProjectDocuments}
      fetchWorkspaceLinks={vi.fn(async () => ({ items: [], nextCursor: null }))}
      linkWorkspace={vi.fn(async () => {})}
      unlinkWorkspace={vi.fn(async () => {})}
      searchProjectKnowledge={vi.fn(async () => [])}
      fetchKnowledgeDocument={fetchKnowledgeDocument}
      fetchSkills={vi.fn(async () => [])}
      fetchConnectors={vi.fn(async () => [])}
      startExpert={vi.fn()}
      openSkillFile={vi.fn()}
      openConnectorSettings={vi.fn()}
    />)

    fireEvent.click(screen.getByRole('button', { name: '知识中心' }))
    fireEvent.change(await screen.findByRole('combobox', { name: '企业项目' }), { target: { value: 'project-1' } })
    expect(await screen.findByText('请假和考勤规则')).toBeTruthy()
    expect(screen.getByText('入库状态：effective · 审核：approved')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '预览文档' }))
    expect(await screen.findByRole('heading', { name: '员工手册' })).toBeTruthy()
    expect(await screen.findByText('年假规则。')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '加载更多文档' }))
    expect(await screen.findByText('项目流程')).toBeTruthy()
    expect(fetchProjectDocuments).toHaveBeenNthCalledWith(1, 'project-1', null, expect.any(AbortSignal))
    expect(fetchProjectDocuments).toHaveBeenNthCalledWith(2, 'project-1', 'doc-1', expect.any(AbortSignal))
    expect(fetchKnowledgeDocument).toHaveBeenCalledWith('project-1', 'doc-1', null, expect.any(AbortSignal))
  })

  it('ignores a stale project document response after switching projects', async () => {
    type ProjectDocumentPage = Awaited<ReturnType<WorkBuddyPageProps['fetchProjectDocuments']>>
    const pending = new Map<string, (page: ProjectDocumentPage) => void>()
    const fetchProjectDocuments = vi.fn<WorkBuddyPageProps['fetchProjectDocuments']>(projectId => new Promise(
      resolve => pending.set(projectId, resolve),
    ))
    const useSessions: WorkBuddyPageProps['useSessions'] = selector => selector(sessionState)
    const t = makeTranslate(zh, commonZh) as WorkBuddyPageProps['t']
    render(<WorkBuddyPage
      usePanelInfo={unused}
      useSessions={useSessions}
      usePluginNavigation={pluginNavigation(false)}
      useRemoteAccess={allowAllAccess.useRemoteAccess}
      useSessionStatus={unused}
      useSessionRetainInfo={unused}
      useSessionAccess={allowAllAccess.useSessionAccess}
      useWorkspaces={unused}
      useWorkspaceAccess={allowAllAccess.useWorkspaceAccess}
      useContextMenu={unused}
      useResource={unused}
      t={t}
      fetchExperts={vi.fn(async () => [])}
      fetchDigitalEmployees={vi.fn(async () => [])}
      setDigitalEmployeeFavorite={vi.fn(async () => {})}
      fetchKnowledgeProjects={vi.fn(async () => ({ items: [
        { id: 'project-a', name: '项目 A' }, { id: 'project-b', name: '项目 B' },
      ], nextCursor: null }))}
      fetchProjectDocuments={fetchProjectDocuments}
      fetchWorkspaceLinks={vi.fn(async () => ({ items: [], nextCursor: null }))}
      linkWorkspace={vi.fn(async () => {})}
      unlinkWorkspace={vi.fn(async () => {})}
      searchProjectKnowledge={vi.fn(async () => [])}
      fetchKnowledgeDocument={vi.fn(async () => ({ docId: 'doc-1', filename: 'guide.md' }))}
      fetchSkills={vi.fn(async () => [])}
      fetchConnectors={vi.fn(async () => [])}
      startExpert={vi.fn()}
      openSkillFile={vi.fn()}
      openConnectorSettings={vi.fn()}
    />)

    fireEvent.click(screen.getByRole('button', { name: '知识中心' }))
    const picker = await screen.findByRole('combobox', { name: '企业项目' })
    fireEvent.change(picker, { target: { value: 'project-a' } })
    await waitFor(() => expect(pending.has('project-a')).toBe(true))
    fireEvent.change(picker, { target: { value: 'project-b' } })
    await waitFor(() => expect(pending.has('project-b')).toBe(true))
    pending.get('project-b')?.({
      items: [{ docId: 'doc-b', filename: '项目B资料.md', createdAt: '2026-12-10T00:00:00.000Z', title: '当前项目资料', summary: null, docVersion: null, sourceAuthority: 'normal', reviewStatus: 'approved', lifecycleStatus: 'effective', chunkCount: 1 }],
      nextCursor: null,
    })
    expect(await screen.findByText('当前项目资料')).toBeTruthy()
    pending.get('project-a')?.({
      items: [{ docId: 'doc-a', filename: '项目A资料.md', createdAt: '2026-12-10T00:00:00.000Z', title: '旧项目资料', summary: null, docVersion: null, sourceAuthority: 'normal', reviewStatus: 'approved', lifecycleStatus: 'effective', chunkCount: 1 }],
      nextCursor: null,
    })
    expect(screen.queryByText('旧项目资料')).toBeNull()
  })

  it('surfaces project search errors and rejects blank input without issuing a request', async () => {
    const searchProjectKnowledge = vi.fn().mockRejectedValueOnce(new Error('search unavailable'))
    const useSessions: WorkBuddyPageProps['useSessions'] = selector => selector(sessionState)
    const t = makeTranslate(zh, commonZh) as WorkBuddyPageProps['t']
    render(<WorkBuddyPage
      usePanelInfo={unused}
      useSessions={useSessions}
      usePluginNavigation={pluginNavigation(false)}
      useRemoteAccess={allowAllAccess.useRemoteAccess}
      useSessionStatus={unused}
      useSessionRetainInfo={unused}
      useSessionAccess={allowAllAccess.useSessionAccess}
      useWorkspaces={unused}
      useWorkspaceAccess={allowAllAccess.useWorkspaceAccess}
      useContextMenu={unused}
      useResource={unused}
      t={t}
      fetchExperts={vi.fn(async () => [])}
      fetchDigitalEmployees={vi.fn(async () => [])}
      setDigitalEmployeeFavorite={vi.fn(async () => {})}
      fetchKnowledgeProjects={vi.fn(async () => ({ items: [{ id: 'project-1', name: '项目一' }], nextCursor: null }))}
      fetchProjectDocuments={vi.fn(async () => ({ items: [], nextCursor: null }))}
      fetchWorkspaceLinks={vi.fn(async () => ({ items: [], nextCursor: null }))}
      linkWorkspace={vi.fn(async () => {})}
      unlinkWorkspace={vi.fn(async () => {})}
      searchProjectKnowledge={searchProjectKnowledge}
      fetchKnowledgeDocument={vi.fn(async () => ({ docId: 'doc-1', filename: 'guide.md' }))}
      fetchSkills={vi.fn(async () => [])}
      fetchConnectors={vi.fn(async () => [])}
      startExpert={vi.fn()}
      openSkillFile={vi.fn()}
      openConnectorSettings={vi.fn()}
    />)

    fireEvent.click(screen.getByRole('button', { name: '知识中心' }))
    const searchButton = await screen.findByRole('button', { name: '搜索知识' }) as HTMLButtonElement
    fireEvent.change(screen.getByRole('combobox', { name: '企业项目' }), { target: { value: 'project-1' } })
    expect(searchButton.disabled).toBe(true)
    fireEvent.change(screen.getByRole('searchbox', { name: '知识问题' }), { target: { value: '登录流程' } })
    fireEvent.click(searchButton)
    expect(await screen.findByRole('alert')).toBeTruthy()
    expect(searchProjectKnowledge).toHaveBeenCalledTimes(1)
  })

  it('links only the opaque DSH Workspace id to an authorized project and can unlink it', async () => {
    const workspaceId = '11111111-1111-4111-8111-111111111111' as WorkspaceSnapshot['items'][number]['workspaceId']
    const workspaceState: WorkspaceSnapshot = {
      items: [{
        workspaceId,
        path: '/Users/private/work/company-repo',
        title: 'company-repo',
        sessionIds: [],
        createdAt: '2026-12-01T00:00:00.000Z',
        updatedAt: '2026-12-01T00:00:00.000Z',
      }],
      archivedSessionIds: [],
      pinnedSessionIds: [],
      state: 'idle',
      phase: 'ready',
      error: null,
    }
    const useWorkspaces: WorkBuddyPageProps['useWorkspaces'] = selector => selector(workspaceState)
    const fetchWorkspaceLinks = vi.fn(async () => ({ items: [], nextCursor: null }))
    const linkWorkspace = vi.fn(async () => {})
    const unlinkWorkspace = vi.fn(async () => {})
    const t = makeTranslate(zh, commonZh) as WorkBuddyPageProps['t']

    render(<WorkBuddyPage
      usePanelInfo={unused}
      useSessions={selector => selector(sessionState)}
      usePluginNavigation={pluginNavigation(false)}
      useRemoteAccess={allowAllAccess.useRemoteAccess}
      useSessionStatus={unused}
      useSessionRetainInfo={unused}
      useSessionAccess={allowAllAccess.useSessionAccess}
      useWorkspaces={useWorkspaces}
      useWorkspaceAccess={allowAllAccess.useWorkspaceAccess}
      useContextMenu={unused}
      useResource={unused}
      t={t}
      fetchExperts={vi.fn(async () => [])}
      fetchDigitalEmployees={vi.fn(async () => [])}
      setDigitalEmployeeFavorite={vi.fn(async () => {})}
      fetchKnowledgeProjects={vi.fn(async () => ({ items: [{ id: 'project-1', name: '客户项目' }], nextCursor: null }))}
      fetchProjectDocuments={vi.fn(async () => ({ items: [], nextCursor: null }))}
      fetchWorkspaceLinks={fetchWorkspaceLinks}
      linkWorkspace={linkWorkspace}
      unlinkWorkspace={unlinkWorkspace}
      searchProjectKnowledge={vi.fn(async () => [])}
      fetchKnowledgeDocument={vi.fn(async () => ({ docId: 'doc-1', filename: 'guide.md' }))}
      fetchSkills={vi.fn(async () => [])}
      fetchConnectors={vi.fn(async () => [])}
      startExpert={vi.fn()}
      openSkillFile={vi.fn()}
      openConnectorSettings={vi.fn()}
    />)

    fireEvent.click(screen.getByRole('button', { name: '项目工作区' }))
    fireEvent.change(await screen.findByRole('combobox', { name: '企业项目' }), { target: { value: 'project-1' } })
    fireEvent.click(screen.getByRole('button', { name: '关联项目' }))
    expect(await screen.findByText('当前关联项目')).toBeTruthy()
    expect(linkWorkspace).toHaveBeenCalledWith('project-1', workspaceId, expect.any(AbortSignal))
    expect(linkWorkspace.mock.calls[0]).not.toContain('/Users/private/work/company-repo')

    fireEvent.click(screen.getByRole('button', { name: '解除关联：company-repo' }))
    expect(unlinkWorkspace).toHaveBeenCalledWith(workspaceId, expect.any(AbortSignal))
    expect(await screen.findByRole('button', { name: '关联项目' })).toBeTruthy()
    expect(fetchWorkspaceLinks).toHaveBeenCalledWith(null, expect.any(AbortSignal))

    linkWorkspace.mockRejectedValueOnce(new Error('network unavailable'))
    fireEvent.click(screen.getByRole('button', { name: '关联项目' }))
    expect(await screen.findByRole('alert')).toBeTruthy()
    expect(screen.getByRole('button', { name: '关联项目' })).toBeTruthy()
    expect(screen.queryByText('当前关联项目')).toBeNull()
  })
})
