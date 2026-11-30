import { describe, expect, it } from 'vitest'
import type { StartProductionWorkflowRequest } from '../src/types.ts'
import {
  optimisticWorkflowRow,
  preserveWorkflowRow,
  upsertWorkflowRow,
} from '../src/client/workflow-list.ts'

const request: StartProductionWorkflowRequest = { projectId: 'desktop-v4', brief: 'Test workflow', roles: ['frontend', 'backend'] }

describe('production workflow list updates', () => {
  it('projects a newly accepted workflow response into a list row', () => {
    expect(optimisticWorkflowRow({
      threadId: 'thread-1',
      projectId: 'desktop-v4',
      selectedRoles: ['frontend', 'backend'],
      status: 'running',
    }, request, '2026-11-23T03:00:00.000Z')).toEqual({
      threadId: 'thread-1',
      projectId: 'desktop-v4',
      status: 'running',
      currentRole: '',
      selectedRoles: ['frontend', 'backend'],
      completedRoles: [],
      updatedAt: '2026-11-23T03:00:00.000Z',
    })
  })

  it('reads a nested workflow response and falls back to submitted project details', () => {
    expect(optimisticWorkflowRow({ workflow: { threadId: 'thread-2', status: 'queued' } }, request))
      .toMatchObject({ threadId: 'thread-2', projectId: 'desktop-v4', status: 'queued', selectedRoles: request.roles })
    expect(optimisticWorkflowRow({ status: 'running' }, request)).toBeUndefined()
  })

  it('upserts the accepted workflow first without duplicate thread ids', () => {
    const previous = [{ threadId: 'thread-1', projectId: 'old' }, { threadId: 'thread-2' }]
    const result = upsertWorkflowRow(previous, { threadId: 'thread-1', projectId: 'new' })

    expect(result).toEqual([{ threadId: 'thread-1', projectId: 'new' }, { threadId: 'thread-2' }])
  })

  it('retains the optimistic row until a successful refresh returns it', () => {
    const optimistic = { threadId: 'thread-1', projectId: 'desktop-v4' }
    expect(preserveWorkflowRow([{ threadId: 'thread-2' }], optimistic)).toEqual([
      optimistic,
      { threadId: 'thread-2' },
    ])
    const serverRow = { threadId: 'thread-1', projectId: 'server' }
    expect(preserveWorkflowRow([serverRow], optimistic)).toEqual([serverRow])
  })
})
