import React from 'react';
import { Form, message as antdMessage, Modal } from 'antd';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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
  WorkspacePanel: ({
    executionPanel,
    isWorkflow,
    workflowLookupFailed,
    viewState,
    onViewStateChange,
  }: {
    executionPanel: React.ReactNode;
    isWorkflow?: boolean;
    workflowLookupFailed?: boolean;
    viewState?: { activeTab: string; selectedFileKey?: string };
    onViewStateChange?: (state: { activeTab: string; selectedFileKey?: string }) => void;
  }) => (
    <div>
      workspace slot
      <output data-testid="workflow-lookup">
        {workflowLookupFailed ? 'unavailable' : isWorkflow ? 'found' : 'none'}
      </output>
      <output data-testid="workspace-view-state">
        {viewState?.selectedFileKey ?? 'no file'}
      </output>
      <button
        onClick={() =>
          onViewStateChange?.({ activeTab: 'preview', selectedFileKey: 'task-file' })
        }
        type="button"
      >
        select workspace file
      </button>
      {executionPanel}
    </div>
  ),
}));
vi.mock('./workbench/task-progress-panel', () => ({
  TaskProgressPanel: ({
    viewState,
    onViewStateChange,
  }: {
    viewState?: { openTaskKeys: string[]; activeTaskKey?: string };
    onViewStateChange?: (state: {
      openTaskKeys: string[];
      activeTaskKey?: string;
    }) => void;
  }) => (
    <div>
      task progress slot
      <button
        onClick={() =>
          onViewStateChange?.({
            ...viewState,
            openTaskKeys: ['agent-task:a'],
            activeTaskKey: 'agent-task:a',
          })
        }
        type="button"
      >
        select task a
      </button>
      <button
        onClick={() =>
          onViewStateChange?.({
            ...viewState,
            openTaskKeys: ['agent-task:a', 'agent-task:b'],
            activeTaskKey: 'agent-task:b',
          })
        }
        type="button"
      >
        select task b
      </button>
    </div>
  ),
}));
const taskMocks = vi.hoisted(() => ({
  getAgentTasks: vi.fn(),
  getProductionWorkflow: vi.fn(),
  getProductionWorkspaceCodingTask: vi.fn(),
}));
const qaServiceMocks = vi.hoisted(() => ({
  renameConversation: vi.fn(),
  searchConversationMessages: vi.fn(),
}));
const confirmationCalls: Array<Parameters<typeof Modal.confirm>[0]> = [];
vi.mock('../agent-ops/service', () => ({
  getAgentTasks: taskMocks.getAgentTasks,
  getProductionWorkflow: taskMocks.getProductionWorkflow,
  unwrapData: (value: unknown) => {
    let current = value as { data?: unknown } | undefined;
    while (current && typeof current === 'object' && current.data !== undefined) {
      current = current.data as { data?: unknown };
    }
    return current;
  },
}));
vi.mock('../agent-ops/workspace-service', () => ({
  getProductionWorkspaceCodingTask: taskMocks.getProductionWorkspaceCodingTask,
}));
vi.mock('./service', () => ({
  QA_ATTACHMENT_ACCEPT: '.png,.jpg,.jpeg,.gif,.webp,.bmp,.md,.markdown,.txt,.docx,.pdf',
  QA_ATTACHMENT_MAX_BYTES: 10 * 1024 * 1024,
  QA_ATTACHMENT_MAX_PER_THREAD: 5,
  downloadArtifact: vi.fn(),
  renameConversation: qaServiceMocks.renameConversation,
  searchConversationMessages: qaServiceMocks.searchConversationMessages,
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
    handleDeleteConversation: vi.fn().mockResolvedValue(true),
    handleCreateArtifact: vi.fn(),
    handleCreateShare: vi.fn(),
    handleNewConversation: vi.fn(),
    handlePlayTts: vi.fn(),
    handleRemoveAttachment: vi.fn(),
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
    roleCatalog: {
      defaultRolePresetId: 'business-owner',
      roles: [{ id: 'business-owner', name: '业务负责人', shortName: '负责人' }],
    },
    rolePresetId: 'business-owner',
    activeRolePreset: {
      id: 'business-owner',
      name: '业务负责人',
      shortName: '负责人',
    },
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
    setRolePresetId: vi.fn(),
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

beforeEach(() => {
  vi.clearAllMocks();
  confirmationCalls.length = 0;
  vi.spyOn(Modal, 'confirm').mockImplementation((config) => {
    confirmationCalls.push(config);
    return { destroy: vi.fn(), update: vi.fn() };
  });
  taskMocks.getAgentTasks.mockResolvedValue({ data: [] });
  taskMocks.getProductionWorkflow.mockResolvedValue({ data: null, available: true });
  taskMocks.getProductionWorkspaceCodingTask.mockResolvedValue({ data: null });
  qaServiceMocks.renameConversation.mockResolvedValue({
    data: { threadId: 'thread-deploy', title: 'Release notes' },
  });
  qaServiceMocks.searchConversationMessages.mockResolvedValue({ data: [] });
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('QA workbench view', () => {
  it('detects the current workflow independently of the execution panel', async () => {
    taskMocks.getProductionWorkflow.mockResolvedValueOnce({
      data: { threadId: 'workflow-thread' },
    });
    const view = render(
      <ViewHarness controllerOverrides={{ threadId: 'workflow-thread' }} />,
    );
    await waitFor(() =>
      expect(screen.getByTestId('workflow-lookup')).toHaveTextContent('found'),
    );

    taskMocks.getProductionWorkflow.mockResolvedValueOnce({
      available: false,
      status: 503,
    });
    view.rerender(
      <ViewHarness controllerOverrides={{ threadId: 'another-thread' }} />,
    );
    expect(screen.getByTestId('workflow-lookup')).toHaveTextContent('none');
    await waitFor(() =>
      expect(screen.getByTestId('workflow-lookup')).toHaveTextContent('unavailable'),
    );
  });

  it('renders the workspace and task progress slots with answer copy actions', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });
    render(<ViewHarness />);

    expect(screen.getByText('workspace slot')).toBeInTheDocument();
    expect(screen.getByText('task progress slot')).toBeInTheDocument();
    expect(
      screen.getAllByRole('button', { name: /生成文件/ }),
    ).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: /复制回答/ }));
    fireEvent.click(screen.getByRole('button', { name: /复制代码块 1/ }));

    await waitFor(() =>
      expect(writeText).toHaveBeenNthCalledWith(1, answer.content),
    );
    expect(writeText).toHaveBeenNthCalledWith(2, 'const value = 42;');
  });

  it('blocks session deletion when the current task API reports a nonterminal task', async () => {
    const handleDeleteConversation = vi.fn().mockResolvedValue(true);
    taskMocks.getAgentTasks.mockResolvedValue({
      data: [
        {
          id: 'agent-task-1',
          threadId: 'thread-1',
          taskType: 'agent',
          status: 'running',
        },
      ],
    });
    render(<ViewHarness controllerOverrides={{ handleDeleteConversation }} />);

    fireEvent.click(screen.getByRole('button', { name: /删除会话/ }));
    expect(confirmationCalls.at(-1)).toMatchObject({
      title: '删除会话',
      okText: '删除会话',
      cancelText: '取消',
    });
    await act(async () => confirmationCalls.at(-1)?.onOk?.());

    await waitFor(() =>
      expect(taskMocks.getAgentTasks).toHaveBeenCalledWith('thread-1'),
    );
    expect(handleDeleteConversation).not.toHaveBeenCalled();
    expect(await screen.findByText(/尚未终态的任务/)).toBeInTheDocument();
  });

  it('deletes only after the task APIs return terminal states', async () => {
    const handleDeleteConversation = vi.fn().mockResolvedValue(true);
    taskMocks.getAgentTasks.mockResolvedValue({
      data: [
        {
          id: 'agent-task-1',
          threadId: 'thread-1',
          taskType: 'agent',
          status: 'completed',
        },
      ],
    });
    render(<ViewHarness controllerOverrides={{ handleDeleteConversation }} />);

    fireEvent.click(screen.getByRole('button', { name: /删除会话/ }));
    await act(async () => confirmationCalls.at(-1)?.onOk?.());

    await waitFor(() =>
      expect(handleDeleteConversation).toHaveBeenCalledWith('thread-1'),
    );
    expect(taskMocks.getAgentTasks).toHaveBeenCalledWith('thread-1');
  });

  it('asks before removing an attachment', async () => {
    const handleRemoveAttachment = vi.fn().mockResolvedValue(undefined);
    const attachment = {
      id: 'attachment-1',
      filename: 'notes.md',
      mimeType: 'text/markdown',
      size: 4,
      content: 'notes',
      contentSource: 'parsed-content' as const,
      truncated: false,
      createdAt: '2026-11-24T00:00:00.000Z',
    };
    render(
      <ViewHarness
        controllerOverrides={{
          attachments: [attachment],
          handleRemoveAttachment,
        }}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: '移除 notes.md' }));
    expect(confirmationCalls.at(-1)).toMatchObject({
      title: '移除附件',
      okText: '移除',
      cancelText: '取消',
    });
    expect(handleRemoveAttachment).not.toHaveBeenCalled();
    await act(async () => confirmationCalls.at(-1)?.onOk?.());

    await waitFor(() =>
      expect(handleRemoveAttachment).toHaveBeenCalledWith(attachment),
    );
  });

  it('accepts text attachments supported by the backend', () => {
    const { container } = render(<ViewHarness />);
    const attachmentInput = container.querySelector<HTMLInputElement>(
      'input[type="file"]',
    );

    expect(attachmentInput?.accept).toContain('.txt');
    expect(screen.getByText(/支持 PDF、DOCX、MD、TXT 和图片/)).toBeInTheDocument();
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

  it('uploads images pasted into the composer', () => {
    const handleAttachmentFiles = vi.fn();
    const image = new File(['image'], 'clipboard.png', { type: 'image/png' });
    const text = new File(['text'], 'notes.txt', { type: 'text/plain' });
    render(<ViewHarness controllerOverrides={{ handleAttachmentFiles }} />);

    fireEvent.paste(screen.getByPlaceholderText('请输入问题，Shift + Enter 换行'), {
      clipboardData: { files: [image, text], getData: () => '' },
    });

    expect(handleAttachmentFiles).toHaveBeenCalledWith([image]);
  });

  it('explains that session switching is blocked while an attachment is parsing', () => {
    const warning = vi.spyOn(antdMessage, 'warning');
    const handleSelectConversation = vi.fn();
    render(
      <ViewHarness
        controllerOverrides={{
          attachmentUploading: true,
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

    fireEvent.click(screen.getByRole('button', { name: /^Deploy Guide/ }));
    fireEvent.click(screen.getByRole('button', { name: /新建对话/ }));

    expect(warning).toHaveBeenNthCalledWith(
      1,
      '附件仍在解析，请完成或移除附件后再切换会话',
    );
    expect(warning).toHaveBeenCalledTimes(2);
    expect(handleSelectConversation).not.toHaveBeenCalled();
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

  it('retries a failed response with its preceding user message', () => {
    const handleSend = vi.fn();
    render(
      <ViewHarness
        controllerOverrides={{
          handleSend,
          messages: [
            {
              id: 'user-1',
              role: 'user',
              content: '请总结这份报告',
              createdAt: '2026-11-24T00:00:00.000Z',
            },
            { ...answer, status: 'error', content: '错误：连接失败' },
          ],
        }}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: '重新提问（追加新轮次）' }));

    expect(handleSend).toHaveBeenCalledWith('请总结这份报告');
  });

  it('keeps file selection isolated when switching between task tabs', () => {
    render(<ViewHarness />);

    fireEvent.click(screen.getByRole('button', { name: 'select task a' }));
    fireEvent.click(screen.getByRole('button', { name: 'select workspace file' }));
    expect(screen.getByTestId('workspace-view-state')).toHaveTextContent('task-file');

    fireEvent.click(screen.getByRole('button', { name: 'select task b' }));
    expect(screen.getByTestId('workspace-view-state')).toHaveTextContent('no file');

    fireEvent.click(screen.getByRole('button', { name: 'select task a' }));
    expect(screen.getByTestId('workspace-view-state')).toHaveTextContent('task-file');
  });

  it('renames a conversation through the persisted service and updates its title', async () => {
    const setConversations = vi.fn();
    render(
      <ViewHarness
        controllerOverrides={{
          setConversations,
          conversations: [
            {
              threadId: 'thread-deploy',
              title: 'Deploy Guide',
              messageCount: 2,
              createdAt: '2026-11-24T00:00:00.000Z',
              updatedAt: '2026-11-24T00:00:00.000Z',
            },
          ],
        }}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: '更多操作：Deploy Guide' }));
    fireEvent.click(await screen.findByText('重命名会话'));
    fireEvent.change(screen.getByRole('textbox', { name: '会话名称' }), {
      target: { value: 'Release notes' },
    });
    fireEvent.click(screen.getByRole('button', { name: '保存名称' }));

    await waitFor(() =>
      expect(qaServiceMocks.renameConversation).toHaveBeenCalledWith(
        'thread-deploy',
        'Release notes',
      ),
    );
    expect(setConversations).toHaveBeenCalledOnce();
    const update = setConversations.mock.calls[0][0] as (
      current: Array<{ threadId: string; title: string }>
    ) => Array<{ threadId: string; title: string }>;
    expect(update([{ threadId: 'thread-deploy', title: 'Deploy Guide' }])).toEqual([
      { threadId: 'thread-deploy', title: 'Release notes' },
    ]);
  });

  it('searches historical messages and opens the owning conversation', async () => {
    const handleSelectConversation = vi.fn();
    const conversation = {
      threadId: 'thread-deploy',
      title: 'Deploy Guide',
      messageCount: 2,
      createdAt: '2026-11-24T00:00:00.000Z',
      updatedAt: '2026-11-24T00:00:00.000Z',
    };
    qaServiceMocks.searchConversationMessages.mockResolvedValue({
      data: [
        {
          threadId: conversation.threadId,
          title: conversation.title,
          messageIndex: 0,
          role: 'human',
          createdAt: conversation.createdAt,
          updatedAt: conversation.updatedAt,
          snippet: 'please deploy this change',
        },
      ],
    });
    render(
      <ViewHarness
        controllerOverrides={{
          conversations: [conversation],
          handleSelectConversation,
        }}
      />,
    );

    fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
    const searchInput = await screen.findByPlaceholderText('搜索会话、消息、文件或任务');
    fireEvent.change(searchInput, { target: { value: 'deploy' } });
    const messageResult = await screen.findByRole(
      'button', { name: /消息 · 你/ }, { timeout: 3_000 },
    );
    fireEvent.click(messageResult);

    expect(qaServiceMocks.searchConversationMessages).toHaveBeenCalledWith(
      'deploy',
      50,
      expect.any(AbortSignal),
    );
    expect(handleSelectConversation).toHaveBeenCalledWith(conversation);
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
    const searchInput = await screen.findByPlaceholderText('搜索会话、消息、文件或任务');
    fireEvent.change(searchInput, { target: { value: 'deploy' } });
    fireEvent.click(await screen.findByRole('button', { name: /会话 · Deploy Guide/ }));

    expect(handleSelectConversation).toHaveBeenCalledWith({
      threadId: 'thread-deploy',
      title: 'Deploy Guide',
      messageCount: 2,
      createdAt: '2026-11-24T00:00:00.000Z',
      updatedAt: '2026-11-24T00:00:00.000Z',
    });
  });

  it('searches loaded messages and opens the match with keyboard navigation', async () => {
    const originalScrollIntoView = HTMLElement.prototype.scrollIntoView;
    const scrollIntoView = vi.fn();
    HTMLElement.prototype.scrollIntoView = scrollIntoView;
    render(<ViewHarness />);

    fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
    const searchInput = await screen.findByPlaceholderText('搜索会话、消息、文件或任务');
    fireEvent.change(searchInput, { target: { value: 'const value' } });
    expect(await screen.findByRole('button', { name: /消息 · AI/ })).toBeInTheDocument();
    fireEvent.keyDown(searchInput, { key: 'ArrowDown' });
    fireEvent.keyDown(searchInput, { key: 'ArrowUp' });
    fireEvent.keyDown(searchInput, { key: 'Enter' });

    await waitFor(() => expect(scrollIntoView).toHaveBeenCalledOnce());
    HTMLElement.prototype.scrollIntoView = originalScrollIntoView;
  });

  it('keeps model and plugin settings in a collapsed advanced section', () => {
    render(<ViewHarness />);

    expect(
      screen.getByText(/岗位 · 负责人 · 模型 · 通义千问 · 路由 · 自动/),
    ).toBeInTheDocument();
    expect(screen.getByLabelText('岗位预设')).toBeInTheDocument();
    const summary = screen.getByText('模型与工具设置');
    const details = summary.closest('details');
    expect(details).not.toHaveAttribute('open');

    fireEvent.click(summary);

    expect(details).toHaveAttribute('open');
    expect(screen.getByLabelText('模型')).toBeInTheDocument();
    expect(screen.getByLabelText('插件能力包')).toBeInTheDocument();
  });

  it('does not open global search while typing in the session filter', () => {
    render(<ViewHarness />);
    const sessionFilter = screen.getByRole('textbox', { name: '搜索会话列表' });

    fireEvent.keyDown(sessionFilter, { key: 'k', ctrlKey: true });

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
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

  it('sends with Enter and preserves Shift+Enter for multiline input', () => {
    const handleSend = vi.fn();
    render(<ViewHarness controllerOverrides={{ handleSend }} />);
    const composer = screen.getByPlaceholderText('请输入问题，Shift + Enter 换行');

    fireEvent.keyDown(composer, { key: 'Enter', keyCode: 13, shiftKey: true });
    expect(handleSend).not.toHaveBeenCalled();
    fireEvent.keyDown(composer, { key: 'Enter', keyCode: 13 });
    expect(handleSend).toHaveBeenCalledOnce();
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
