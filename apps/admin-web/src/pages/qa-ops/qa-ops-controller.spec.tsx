import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { isNearScrollBottom } from './qa-ops-controller-utils';
import { useQaOpsController } from './qa-ops-controller';

const mocks = vi.hoisted(() => ({
  getConversation: vi.fn(),
  getConversationAttachments: vi.fn(),
  getConversations: vi.fn(),
  getArtifacts: vi.fn(),
  getQaPlugins: vi.fn(),
  getRolePresets: vi.fn(),
  streamAguiAnswer: vi.fn(),
  uploadConversationAttachment: vi.fn(),
}));

vi.mock('./service', () => ({
  getConversation: mocks.getConversation,
  getConversationAttachments: mocks.getConversationAttachments,
  getConversations: mocks.getConversations,
  getQaPlugins: mocks.getQaPlugins,
  getRolePresets: mocks.getRolePresets,
  streamAguiAnswer: mocks.streamAguiAnswer,
  uploadConversationAttachment: mocks.uploadConversationAttachment,
  createArtifact: vi.fn(),
  createArtifactShare: vi.fn(),
  createTtsWebSocket: vi.fn(),
  deleteConversation: vi.fn(),
  deleteConversationAttachment: vi.fn(),
  deleteConversationAttachments: vi.fn(),
  getArtifacts: mocks.getArtifacts,
  getEnabledQaModelOptions: vi.fn().mockReturnValue([]),
  getQaModelConfig: vi.fn().mockReturnValue({ defaultModel: 'qwen', enabledModels: ['qwen'] }),
}));

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  mocks.getConversations.mockResolvedValue({ data: [] });
  mocks.getArtifacts.mockResolvedValue({ data: [] });
  mocks.getQaPlugins.mockResolvedValue({ data: [] });
  mocks.getRolePresets.mockResolvedValue({
    data: { defaultRolePresetId: 'business-owner', roles: [] },
  });
  mocks.getConversationAttachments.mockResolvedValue({ data: [] });
});

describe('QA chat scroll behavior', () => {
  it('follows only when the reader is near the bottom', () => {
    expect(
      isNearScrollBottom({ scrollTop: 780, scrollHeight: 1000, clientHeight: 200 }),
    ).toBe(true);
    expect(
      isNearScrollBottom({ scrollTop: 600, scrollHeight: 1000, clientHeight: 200 }),
    ).toBe(false);
  });
});

describe('QA conversation lifecycle', () => {
  it('leaves artifact polling to the workspace data owner', async () => {
    renderHook(() => useQaOpsController());
    await waitFor(() => expect(mocks.getConversations).toHaveBeenCalled());

    expect(mocks.getArtifacts).not.toHaveBeenCalled();
  });

  it('aborts and marks the streaming message as cancelled when stopped', async () => {
    const abortController = new AbortController();
    mocks.streamAguiAnswer.mockResolvedValue(abortController);
    const { result } = renderHook(() => useQaOpsController());

    act(() => result.current.setInput('hello'));
    await act(async () => result.current.handleSend());
    await waitFor(() => expect(result.current.loading).toBe(true));
    await waitFor(() => expect(mocks.streamAguiAnswer).toHaveBeenCalledOnce());

    act(() => result.current.handleStopGeneration());

    expect(abortController.signal.aborted).toBe(true);
    expect(result.current.loading).toBe(false);
    expect(result.current.messages.at(-1)?.status).toBe('cancelled');
  });

  it('ignores a conversation response that arrives after switching to a new chat', async () => {
    let resolveConversation!: (value: unknown) => void;
    mocks.getConversation.mockReturnValue(
      new Promise((resolve) => {
        resolveConversation = resolve;
      }),
    );
    const { result } = renderHook(() => useQaOpsController());

    let request!: Promise<void>;
    act(() => {
      request = result.current.handleSelectConversation({
        threadId: 'old-thread',
        title: 'Old conversation',
        messageCount: 1,
        createdAt: '',
        updatedAt: '',
      });
    });
    act(() => result.current.handleNewConversation());
    await act(async () => {
      resolveConversation({
        data: {
          threadId: 'old-thread',
          title: 'Old conversation',
          messages: [{ role: 'human', content: 'late response', createdAt: '' }],
        },
      });
      await request;
    });

    expect(result.current.threadId).toBeUndefined();
    expect(result.current.messages).toEqual([]);
  });

  it('retries a failed attachment using the retained local File', async () => {
    const file = new File(['content'], 'notes.txt', { type: 'text/plain' });
    mocks.uploadConversationAttachment
      .mockRejectedValueOnce(new Error('temporary failure'))
      .mockResolvedValueOnce({
        data: {
          id: 'server-attachment',
          filename: 'notes.txt',
          mimeType: 'text/plain',
          size: file.size,
          content: 'content',
          truncated: false,
          createdAt: new Date().toISOString(),
        },
      });
    const { result } = renderHook(() => useQaOpsController());

    await act(async () => result.current.handleAttachmentFiles([file]));
    const failedAttachment = result.current.attachments[0];
    expect(failedAttachment.status).toBe('error');

    await act(async () => result.current.handleRetryAttachment(failedAttachment));

    expect(mocks.uploadConversationAttachment).toHaveBeenCalledTimes(2);
    expect(result.current.attachments[0]).toMatchObject({
      id: 'server-attachment',
      status: 'ready',
    });
  });
});
