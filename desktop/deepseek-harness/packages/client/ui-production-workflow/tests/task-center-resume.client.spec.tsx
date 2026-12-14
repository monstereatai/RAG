// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { zh as commonZh } from '@deepseek-ai/dsh-client-locale/src/locales/zh.ts'
import { TaskCenterPage, type TaskCenterPageProps } from '../src/client/TaskCenterPage.tsx'
import { zh } from '../src/client/locales.ts'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

function taskCenterProps(
  events: unknown[] = [],
  taskOverrides: Record<string, unknown> = {},
): TaskCenterPageProps {
  const t = makeTranslate(zh, commonZh) as TaskCenterPageProps['t']
  return {
    t,
    workflows: [{
      threadId: 'thread-1',
      projectId: 'resume test',
      status: 'completed',
      selectedRoles: ['backend'],
      completedRoles: ['backend'],
    }],
    tasks: [{
      id: 'task-1',
      threadId: 'thread-1',
      role: 'backend',
      taskType: 'coding_task',
      codingContext: { task: 'code' },
      status: 'failed',
      title: 'Failed coding task',
      runId: 'run-current',
      ...taskOverrides,
      events,
    }],
    artifacts: [],
    events: [],
    loading: false,
    selectedThreadId: 'thread-1',
    selectedTaskId: 'task-1',
    taskDetail: { taskId: 'task-1', status: 'failed', runId: 'run-current', events },
    onStartWorkflow: vi.fn(),
    onGenerateArtifact: vi.fn(),
    onSelectWorkflow: vi.fn(),
    onRefresh: vi.fn(),
    onSubmitCodingTask: vi.fn(),
    onResumeTask: vi.fn(),
    onCancelTask: vi.fn(),
    onReviewTask: vi.fn(),
  }
}

describe('TaskCenterPage resume action', () => {
  it('shows recent tasks across workflows and passes the owning workflow when selected', () => {
    const props = taskCenterProps()
    props.workflows = [
      ...props.workflows,
      { threadId: 'thread-2', projectId: 'Support portal', status: 'running', selectedRoles: ['frontend'] },
    ]
    props.tasks = [
      ...props.tasks,
      { id: 'task-2', threadId: 'thread-2', role: 'frontend', taskType: 'coding_task', status: 'running', title: 'Build support portal' },
    ]
    props.onSelectTask = vi.fn()
    render(<TaskCenterPage {...props} />)

    fireEvent.click(screen.getByRole('button', { name: '全部工作流' }))
    expect(screen.getByRole('heading', { name: /全部工作流任务/ })).toBeTruthy()
    expect(screen.getAllByText('Support portal')).toHaveLength(2)
    fireEvent.click(screen.getByRole('button', { name: /Build support portal/ }))
    expect(props.onSelectTask).toHaveBeenCalledWith('task-2', 'thread-2')
  })

  it('loads older cross-workflow tasks on demand and disables duplicate requests while loading', () => {
    const props = taskCenterProps()
    props.globalTasksHasMore = true
    props.loadingMoreTasks = true
    props.onLoadMoreTasks = vi.fn()
    render(<TaskCenterPage {...props} />)

    fireEvent.click(screen.getByRole('button', { name: '全部工作流' }))
    const loading = screen.getByRole('button', { name: '正在加载任务…' }) as HTMLButtonElement
    expect(loading.disabled).toBe(true)
    fireEvent.click(loading)
    expect(props.onLoadMoreTasks).not.toHaveBeenCalled()
  })

  it('requests another task page when the cross-workflow list has a continuation cursor', () => {
    const props = taskCenterProps()
    props.globalTasksHasMore = true
    props.onLoadMoreTasks = vi.fn()
    render(<TaskCenterPage {...props} />)

    fireEvent.click(screen.getByRole('button', { name: '全部工作流' }))
    fireEvent.click(screen.getByRole('button', { name: '加载更多任务' }))
    expect(props.onLoadMoreTasks).toHaveBeenCalledOnce()
  })

  it('hides resume when a failed task has no saved checkpoint', () => {
    render(<TaskCenterPage {...taskCenterProps([{ eventType: 'agent.loop.started' }])} />)

    expect(screen.queryByRole('button', { name: '继续执行' })).toBeNull()
  })

  it('offers resume when a failed task has a saved checkpoint', () => {
    render(<TaskCenterPage {...taskCenterProps([{
      eventType: 'agent.loop.checkpoint.saved',
      runId: 'run-current',
    }])} />)

    expect(screen.getByRole('button', { name: '继续执行' })).toBeTruthy()
  })

  it('does not offer resume for a checkpoint from an earlier run', () => {
    render(<TaskCenterPage {...taskCenterProps([{
      eventType: 'agent.loop.checkpoint.saved',
      runId: 'run-old',
    }])} />)

    expect(screen.queryByRole('button', { name: '继续执行' })).toBeNull()
  })

  it('uses the run ID from the task list before its detail loads', () => {
    const events = [{
      eventType: 'agent.loop.checkpoint.saved',
      runId: 'run-current',
    }]
    const props = taskCenterProps()
    render(<TaskCenterPage {...props} events={events} taskDetail={undefined} />)

    expect(screen.getByRole('button', { name: '继续执行' })).toBeTruthy()
  })

  it('prefills QA diagnosis and failing checks into an editable remediation task', () => {
    render(<TaskCenterPage {...taskCenterProps([], {
      role: 'qa',
      taskType: 'coding_task',
      codingContext: { task: 'verify', artifactId: 'source-artifact' },
      status: 'verification_failed',
      title: 'QA 回归',
      error: '测试失败',
      verification: {
        diagnosis: '列表筛选后结果没有更新。',
        checks: [{ name: 'test', status: 'failed', summary: '筛选用例断言失败。' }],
        suggestedFixes: ['检查筛选条件变更后的状态同步。'],
      },
      outputArtifactId: 'qa-report-artifact',
    })} />)

    fireEvent.click(screen.getByRole('button', { name: '创建修复' }))

    const instruction = screen.getByRole('textbox', { name: '任务说明' }) as HTMLTextAreaElement
    expect(instruction.value).toContain('列表筛选后结果没有更新。')
    expect(instruction.value).toContain('test：筛选用例断言失败。')
    expect(instruction.value).toContain('qa-report-artifact')
    expect(instruction.value).toContain('检查筛选条件变更后的状态同步。')
  })

  it('keeps the review form and comment when the review request fails', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    const props = taskCenterProps()
    props.tasks = [{
      ...props.tasks[0] as Record<string, unknown>,
      status: 'waiting_review',
      codingKind: 'code',
    }]
    props.taskDetail = undefined
    props.onReviewTask = vi.fn().mockRejectedValue(new Error('审批服务不可用'))
    render(<TaskCenterPage {...props} />)

    fireEvent.click(screen.getByRole('button', { name: '审核结果' }))
    const comment = screen.getByRole('textbox', { name: '审核意见' }) as HTMLTextAreaElement
    fireEvent.change(comment, { target: { value: '请先修复失败检查' } })
    fireEvent.click(screen.getByRole('button', { name: '通过' }))

    await waitFor(() => {
      expect(screen.getByRole('alert').textContent).toContain('审批服务不可用')
    })
    expect(screen.getByRole('textbox', { name: '审核意见' })).toBe(comment)
    expect(comment.value).toBe('请先修复失败检查')
    expect(props.onReviewTask).toHaveBeenCalledTimes(1)
  })

  it('closes the review form only after the review request succeeds', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    const props = taskCenterProps()
    props.tasks = [{
      ...props.tasks[0] as Record<string, unknown>,
      status: 'waiting_review',
      codingKind: 'code',
    }]
    props.taskDetail = undefined
    props.onReviewTask = vi.fn().mockResolvedValue(undefined)
    render(<TaskCenterPage {...props} />)

    fireEvent.click(screen.getByRole('button', { name: '审核结果' }))
    fireEvent.change(screen.getByRole('textbox', { name: '审核意见' }), { target: { value: '已核对' } })
    fireEvent.click(screen.getByRole('button', { name: '通过' }))

    await waitFor(() => {
      expect(screen.queryByRole('textbox', { name: '审核意见' })).toBeNull()
    })
    expect(props.onReviewTask).toHaveBeenCalledWith('thread-1', 'task-1', 'approved', '已核对')
  })

  it('prevents duplicate review submissions while the request is pending', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    const props = taskCenterProps()
    props.tasks = [{
      ...props.tasks[0] as Record<string, unknown>,
      status: 'waiting_review',
      codingKind: 'code',
    }]
    props.taskDetail = undefined
    let completeReview!: () => void
    const pendingReview = new Promise<void>((resolve) => { completeReview = resolve })
    props.onReviewTask = vi.fn(() => pendingReview)
    render(<TaskCenterPage {...props} />)

    fireEvent.click(screen.getByRole('button', { name: '审核结果' }))
    fireEvent.click(screen.getByRole('button', { name: '通过' }))
    const approveButton = screen.getByRole('button', { name: '通过' }) as HTMLButtonElement
    expect(approveButton.disabled).toBe(true)
    fireEvent.click(approveButton)
    expect(props.onReviewTask).toHaveBeenCalledTimes(1)

    await act(async () => {
      completeReview()
      await pendingReview
    })
    await waitFor(() => {
      expect(screen.queryByRole('textbox', { name: '审核意见' })).toBeNull()
    })
  })
})
