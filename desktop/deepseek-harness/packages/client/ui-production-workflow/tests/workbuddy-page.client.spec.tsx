// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { SessionListState } from '@deepseek-ai/dsh-api-session-controller/client'
import { allowAllAccess, makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { zh as commonZh } from '@deepseek-ai/dsh-client-locale/src/locales/zh.ts'
import { WorkBuddyPage, type WorkBuddyPageProps } from '../src/client/WorkBuddyPage.tsx'
import { zh } from '../src/client/locales.ts'

afterEach(cleanup)

const unused = (): never => { throw new Error('WorkBuddyPage does not read this standard hook') }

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
    const fetchConnectors = vi.fn(async () => [{
      id: 'linear', name: 'Linear', enabled: true, state: 'connected' as const, tools: [{ name: 'issues.list' }],
    }])
    const useSessions: WorkBuddyPageProps['useSessions'] = selector => selector(sessionState)
    const t = makeTranslate(zh, commonZh) as WorkBuddyPageProps['t']

    render(<WorkBuddyPage
      usePanelInfo={unused}
      useSessions={useSessions}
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

    fireEvent.click(screen.getByRole('button', { name: '连接器' }))
    expect(await screen.findByText('Linear')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '打开连接器设置' }))
    expect(fetchConnectors).toHaveBeenCalledOnce()
    expect(openConnectorSettings).toHaveBeenCalledOnce()
  })
})
