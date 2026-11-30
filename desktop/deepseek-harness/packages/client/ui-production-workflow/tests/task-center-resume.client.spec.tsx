// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { zh as commonZh } from '@deepseek-ai/dsh-client-locale/src/locales/zh.ts'
import { TaskCenterPage, type TaskCenterPageProps } from '../src/client/TaskCenterPage.tsx'
import { zh } from '../src/client/locales.ts'

afterEach(cleanup)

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
})
