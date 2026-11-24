import React from 'react';
import { Form } from 'antd';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { QaOpsController } from './qa-ops-controller';
import { QaOpsView } from './qa-ops-view';
import {
  copyTextToClipboard,
  extractMarkdownCodeBlocks,
} from './qa-ops-view-utils';

vi.mock('@umijs/max', () => ({ history: { push: vi.fn() } }));
vi.mock('@/components/AdminShell', () => ({
  ModulePage: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  qaNav: [],
}));
vi.mock('./workbench/workbench-layout', () => ({
  WorkbenchLayout: (props: {
    header: React.ReactNode;
    navigation: React.ReactNode;
    chat: React.ReactNode;
    workspace: React.ReactNode;
  }) => (
    <div>
      {props.header}
      {props.navigation}
      {props.chat}
      {props.workspace}
    </div>
  ),
}));
vi.mock('./workbench/workspace-panel', () => ({
  WorkspacePanel: ({ executionPanel }: { executionPanel: React.ReactNode }) => (
    <div>
      workspace slot
      {executionPanel}
    </div>
  ),
}));
vi.mock('./workbench/task-progress-panel', () => ({
  TaskProgressPanel: () => <div>task progress slot</div>,
}));
vi.mock('./service', () => ({
  deleteConversation: vi.fn(),
  deleteConversationAttachments: vi.fn(),
  downloadArtifact: vi.fn(),
  submitConversationBadCase: vi.fn(),
}));

const answer = {
  id: 'answer-1',
  role: 'assistant' as const,
  content: 'Use this snippet:\n\n```ts\nconst value = 42;\n```',
  createdAt: '2026-11-24T00:00:00.000Z',
  status: 'done' as const,
};

function ViewHarness({
  controllerOverrides = {},
}: {
  controllerOverrides?: Partial<QaOpsController>;
}) {
  const [artifactForm] = Form.useForm();
  const [shareForm] = Form.useForm();
  const [badCaseForm] = Form.useForm();
  const attachmentInputRef = React.useRef<HTMLInputElement>(null);
  const chatBodyRef = React.useRef<HTMLDivElement>(null);
  const defaults = {
    PAGE_SIZE: 10,
    activeRolePreset: undefined,
    activeTitle: '会话标题',
    artifactForm,
    artifactKindLabel: {
      markdown: 'Markdown',
      word: 'Word',
      excel: 'Excel',
      architecture: '架构图',
      image: '图片',
    },
    artifactModalOpen: false,
    artifactSubmitting: false,
    attachmentInputRef,
    attachmentUploading: false,
    attachments: [],
    availableQaPlugins: [],
    badCaseForm,
    badCaseMessage: null,
    badCaseSubmitting: false,
    chatBodyRef,
    convPage: 1,
    conversations: [],
    formatTime: () => '',
    getTtsButtonText: () => '朗读',
    handleAttachmentFiles: vi.fn(),
    handleAttachmentSelection: vi.fn(),
    handleChatScroll: vi.fn(),
    handleClearConversation: vi.fn(),
    handleCreateArtifact: vi.fn(),
    handleCreateShare: vi.fn(),
    handleNewConversation: vi.fn(),
    handlePlayTts: vi.fn(),
    handleRemoveAttachment: vi.fn(),
    handleRolePresetChange: vi.fn(),
    handleSelectConversation: vi.fn(),
    handleSend: vi.fn(),
    handleStopGeneration: vi.fn(),
    handleRetryAttachment: vi.fn(),
    handleWorkspaceArtifactsChange: vi.fn(),
    input: '',
    loading: false,
    messages: [answer],
    model: 'qwen' as const,
    modelOptions: [{ key: 'qwen', label: '通义千问' }],
    openArtifactModal: vi.fn(),
    pluginKeys: [],
    rolePresetId: 'business-owner',
    rolePresets: [],
    rolePresetsLoading: false,
    selectedArtifact: null,
    setActiveTitle: vi.fn(),
    setArtifactModalOpen: vi.fn(),
    setAttachments: vi.fn(),
    setBadCaseMessage: vi.fn(),
    setBadCaseSubmitting: vi.fn(),
    setConvPage: vi.fn(),
    setConversations: vi.fn(),
    setInput: vi.fn(),
    setMessages: vi.fn(),
    setModel: vi.fn(),
    setPluginKeys: vi.fn(),
    setSelectedArtifact: vi.fn(),
    setShareModalOpen: vi.fn(),
    setThreadId: vi.fn(),
    shareForm,
    shareModalOpen: false,
    sidebarLoading: false,
    threadId: 'thread-1',
    threadIdRef: { current: 'thread-1' },
    ttsStatusByMessageId: {},
    workspaceRefreshKey: 0,
  };

  return (
    <QaOpsView
      {...({ ...defaults, ...controllerOverrides } as QaOpsController)}
    />
  );
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('QA workbench view', () => {
  it('renders the workspace and task progress slots with answer copy actions', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });
    render(<ViewHarness />);

    expect(screen.getByText('workspace slot')).toBeInTheDocument();
    expect(screen.getByText('task progress slot')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /复制回答/ }));
    fireEvent.click(screen.getByRole('button', { name: /复制代码块 1/ }));

    await waitFor(() =>
      expect(writeText).toHaveBeenNthCalledWith(1, answer.content),
    );
    expect(writeText).toHaveBeenNthCalledWith(2, 'const value = 42;');
  });

  it('routes chat file drops through the shared attachment handler', () => {
    const handleAttachmentFiles = vi.fn();
    const file = new File(['content'], 'brief.pdf', { type: 'application/pdf' });
    render(<ViewHarness controllerOverrides={{ handleAttachmentFiles }} />);

    fireEvent.drop(screen.getByRole('region', { name: '聊天工作区' }), {
      dataTransfer: { files: [file], types: ['Files'] },
    });

    expect(handleAttachmentFiles).toHaveBeenCalledWith([file]);
  });

  it('shows the real stop action while a response is streaming', () => {
    const handleStopGeneration = vi.fn();
    render(
      <ViewHarness
        controllerOverrides={{
          handleStopGeneration,
          loading: true,
          messages: [{ ...answer, status: 'streaming', content: '' }],
        }}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /停止/ }));
    expect(handleStopGeneration).toHaveBeenCalledOnce();
  });

  it('opens Cmd/Ctrl+K search and selects a loaded conversation', async () => {
    const handleSelectConversation = vi.fn();
    render(
      <ViewHarness
        controllerOverrides={{
          conversations: [
            {
              threadId: 'thread-deploy',
              title: 'Deploy Guide',
              messageCount: 2,
              createdAt: '2026-11-24T00:00:00.000Z',
              updatedAt: '2026-11-24T00:00:00.000Z',
            },
          ],
          handleSelectConversation,
        }}
      />,
    );

    fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
    const searchInput = await screen.findByPlaceholderText('搜索会话、文件或任务');
    fireEvent.change(searchInput, { target: { value: 'deploy' } });
    fireEvent.click(await screen.findByRole('button', { name: '会话 · Deploy Guide' }));

    expect(handleSelectConversation).toHaveBeenCalledWith({
      threadId: 'thread-deploy',
      title: 'Deploy Guide',
      messageCount: 2,
      createdAt: '2026-11-24T00:00:00.000Z',
      updatedAt: '2026-11-24T00:00:00.000Z',
    });
  });

  it('sends with Cmd/Ctrl+Enter from the composer and ignores IME composition', () => {
    const handleSend = vi.fn();
    render(<ViewHarness controllerOverrides={{ handleSend }} />);
    const composer = screen.getByPlaceholderText('请输入问题，Shift + Enter 换行');

    fireEvent.keyDown(composer, { key: 'Enter', ctrlKey: true });
    expect(handleSend).toHaveBeenCalledOnce();

    handleSend.mockClear();
    fireEvent.keyDown(composer, {
      key: 'Enter',
      ctrlKey: true,
      isComposing: true,
    });
    expect(handleSend).not.toHaveBeenCalled();
  });
});

describe('QA view utilities', () => {
  it('extracts fenced code blocks and preserves language metadata', () => {
    expect(extractMarkdownCodeBlocks('```ts\nconst n = 1;\n```')).toEqual([
      { id: 'code-0', language: 'ts', code: 'const n = 1;' },
    ]);
  });

  it('copies text through the browser clipboard API', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });

    await copyTextToClipboard('answer');
    expect(writeText).toHaveBeenCalledWith('answer');
  });
});
