import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildQaConvertRequest,
  clearQaConvertPending,
  projectScopedQaPath,
  qaMessageDeepLink,
  workflowDetailPath,
} from './qa-convert';

describe('qa-convert contract', () => {
  afterEach(() => {
    clearQaConvertPending();
    vi.unstubAllGlobals();
  });

  it('reuses requestId for identical convert payloads', () => {
    vi.stubGlobal('crypto', { randomUUID: vi.fn(() => 'uuid-1') });
    const first = buildQaConvertRequest({
      threadId: 'thread-a',
      messageId: 'msg-1',
      brief: '请做活动页需求拆解并输出方案',
      projectId: 'proj-1',
    });
    expect(first.requestId).toBe('uuid-1');

    vi.stubGlobal('crypto', { randomUUID: vi.fn(() => 'uuid-2') });
    const second = buildQaConvertRequest({
      threadId: 'thread-a',
      messageId: 'msg-1',
      brief: '请做活动页需求拆解并输出方案',
      projectId: 'proj-1',
    });
    expect(second.requestId).toBe('uuid-1');
  });

  it('builds deep links for message focus, project scope, and workflow detail', () => {
    expect(qaMessageDeepLink('t1', 'm1')).toBe('/qa-ops?threadId=t1&messageId=m1');
    expect(
      projectScopedQaPath({
        projectId: 'p1',
        collaborationProjectId: 'c1',
        threadId: 't1',
      }),
    ).toBe(
      '/qa-ops?projectScope=c1&collaborationProjectId=c1&projectId=p1&threadId=t1',
    );
    expect(workflowDetailPath('wf-1')).toBe('/agent-ops/workflows/wf-1');
  });

  it('issues a new requestId after cancel/clear and for different payloads (C03.05)', () => {
    vi.stubGlobal('crypto', { randomUUID: vi.fn(() => 'uuid-a') });
    const first = buildQaConvertRequest({
      threadId: 'thread-a',
      messageId: 'msg-1',
      brief: '请做活动页需求拆解并输出方案',
      projectId: 'proj-1',
    });
    clearQaConvertPending();
    vi.stubGlobal('crypto', { randomUUID: vi.fn(() => 'uuid-b') });
    const afterCancel = buildQaConvertRequest({
      threadId: 'thread-a',
      messageId: 'msg-1',
      brief: '请做活动页需求拆解并输出方案',
      projectId: 'proj-1',
    });
    expect(first.requestId).toBe('uuid-a');
    expect(afterCancel.requestId).toBe('uuid-b');

    vi.stubGlobal('crypto', { randomUUID: vi.fn(() => 'uuid-c') });
    const different = buildQaConvertRequest({
      threadId: 'thread-a',
      messageId: 'msg-2',
      brief: '请做活动页需求拆解并输出方案',
      projectId: 'proj-1',
    });
    expect(different.requestId).toBe('uuid-c');
  });
});


