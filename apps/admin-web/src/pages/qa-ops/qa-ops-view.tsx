import {
  CloseOutlined,
  CopyOutlined,
  DeleteOutlined,
  DownloadOutlined,
  EllipsisOutlined,
  FileAddOutlined,
  FileWordOutlined,
  FlagOutlined,
  MenuOutlined,
  PaperClipOutlined,
  PlusOutlined,
  ReloadOutlined,
  SendOutlined,
  ShareAltOutlined,
  SoundOutlined,
  StopOutlined,
} from '@ant-design/icons';
import { history } from '@umijs/max';
import {
  Avatar,
  message as antdMessage,
  Button,
  Dropdown,
  Form,
  Input,
  InputNumber,
  Modal,
  Select,
  Space,
  Switch,
  Tag,
  type InputRef,
} from 'antd';
import React from 'react';
import { ModulePage, qaNav } from '@/components/AdminShell';
import {
  getAgentTasks,
  getProductionWorkflow,
  startProductionWorkflow,
  unwrapData,
  type ProductionWorkflow,
} from '../agent-ops/service';
import { getProductionWorkspaceCodingTask } from '../agent-ops/workspace-service';
import type { QaOpsController } from './qa-ops-controller';
import {
  buildQaConvertRequest,
  clearQaConvertPending,
  workflowDetailPath,
} from './workbench/qa-convert';
import {
  resolveMessageFocusId,
  type HistoricalMessageFocusRequest,
} from './workbench/search-message-focus';
import { TaskProgressPanel } from './workbench/task-progress-panel';
import type {
  WorkbenchTask,
  WorkbenchTaskPanelViewState,
} from './workbench/workbench-tasks';
import { WorkbenchLayout } from './workbench/workbench-layout';
import {
  WorkspacePanel,
  type WorkspaceSearchSelection,
  type WorkspaceViewState,
} from './workbench/workspace-panel';
import type { WorkspaceFile } from './workbench/workspace-data';
import { MAX_CONVERSATION_DRAFT_LENGTH } from './workbench/use-conversation-draft';
import {
  isWorkbenchSearchShortcut,
  isWorkbenchSendShortcut,
} from './workbench/workbench-shortcuts';
import {
  copyTextToClipboard,
  extractMarkdownCodeBlocks,
  formatEventTrace,
  getStreamingStatusText,
  insufficientEvidenceMessage,
  isConversationAttachmentReference,
  isExternalReference,
  referenceExcerpt,
  referenceLabel,
  RETRY_AS_NEW_TURN_LABEL,
  routeLabel,
  TypewriterAnswer,
} from './qa-ops-view-utils';
import {
  type ChatModel,
  type ConversationMessageSearchResult,
  QA_ATTACHMENT_ACCEPT,
  QA_ATTACHMENT_MAX_BYTES,
  QA_ATTACHMENT_MAX_PER_THREAD,
  downloadArtifact,
  renameConversation,
  searchConversationMessages,
  submitConversationBadCase,
} from './service';

function responseStatus(value: unknown) {
  if (!value || typeof value !== 'object') return undefined;
  const record = value as Record<string, unknown>;
  return typeof record.status === 'number' ? record.status : undefined;
}

function isNotFoundResponse(value: unknown) {
  const root = value && typeof value === 'object'
    ? (value as Record<string, unknown>)
    : undefined;
  const response = root?.response && typeof root.response === 'object'
    ? (root.response as Record<string, unknown>)
    : undefined;
  return responseStatus(value) === 404 || responseStatus(response) === 404;
}

function responseError(value: unknown) {
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    if (typeof record.error === 'string' && record.error) return record.error;
  }
  return '任务状态读取失败，请稍后重试';
}

async function getThreadTaskStatuses(threadId: string) {
  const [agentResponse, workflowResponse] = await Promise.all([
    getAgentTasks(threadId),
    getProductionWorkflow(threadId).catch((error: unknown) => {
      if (isNotFoundResponse(error)) return null;
      throw error;
    }),
  ]);

  const agentRoot = agentResponse && typeof agentResponse === 'object'
    ? (agentResponse as Record<string, unknown>)
    : undefined;
  if (agentRoot?.available === false) throw new Error(responseError(agentRoot));
  const agentData = unwrapData<unknown>(agentResponse);
  const agentRows = Array.isArray(agentData)
    ? agentData
    : agentData && typeof agentData === 'object' &&
        Array.isArray((agentData as { tasks?: unknown }).tasks)
      ? (agentData as { tasks: unknown[] }).tasks
      : undefined;
  if (!agentRows) throw new Error('Agent 任务状态读取失败，已取消删除');
  if (agentRows.some((task) => !task || typeof task !== 'object')) {
    throw new Error('Agent 任务归属无法确认，已取消删除');
  }
  const ownedAgentRows = agentRows.map((task) => {
    const row = task as Record<string, unknown>;
    if (row.threadId !== threadId) {
      throw new Error('Agent 任务归属无法确认，已取消删除');
    }
    return {
      id: typeof row.id === 'string' ? row.id : '',
      threadId,
      taskType: typeof row.taskType === 'string' ? row.taskType : undefined,
      status: typeof row.status === 'string' ? row.status.toLowerCase() : 'unknown',
    };
  }) as Array<{
    id: string;
    threadId: string;
    taskType?: string;
    status: string;
  }>;

  const codingRows = ownedAgentRows.filter(
    (task) => task.taskType === 'coding_task',
  );
  if (codingRows.some((task) => !task.id)) {
    throw new Error('工作区任务编号缺失，已取消删除');
  }
  const codingResponses = await Promise.all(
    codingRows.map((task) => getProductionWorkspaceCodingTask(threadId, task.id)),
  );
  const statuses = ownedAgentRows
    .filter((task) => task.taskType !== 'coding_task')
    .map((task) => task.status.toLowerCase());
  for (const response of codingResponses) {
    const root = response && typeof response === 'object'
      ? (response as Record<string, unknown>)
      : undefined;
    if (root?.available === false) throw new Error(responseError(root));
    const task = unwrapData<unknown>(response);
    if (!task || typeof task !== 'object') {
      throw new Error('工作区任务状态读取失败，请稍后重试');
    }
    const row = task as Record<string, unknown>;
    if (row.threadId !== threadId || typeof row.status !== 'string') {
      throw new Error('工作区任务归属无法确认，已取消删除');
    }
    statuses.push(row.status.toLowerCase());
  }

  if (workflowResponse) {
    const workflowRoot = workflowResponse && typeof workflowResponse === 'object'
      ? (workflowResponse as Record<string, unknown>)
      : undefined;
    if (workflowRoot?.available === false) {
      if (workflowRoot.status !== 404) {
        throw new Error(responseError(workflowRoot));
      }
    } else {
      const workflow = unwrapData<unknown>(workflowResponse);
      if (workflow && typeof workflow === 'object') {
        const row = workflow as Record<string, unknown>;
        if (row.threadId !== threadId) {
          throw new Error('Workflow 归属无法确认，已取消删除');
        }
        statuses.push(
          typeof row.status === 'string' ? row.status.toLowerCase() : 'unknown',
        );
      }
    }
  }

  return statuses;
}

const terminalTaskStatuses = new Set([
  'completed',
  'approved',
  'failed',
  'verification_failed',
  'budget_exceeded',
  'rejected',
  'cancelled',
  'canceled',
]);

const NEW_THREAD_KEY = '__new-thread__';
type SearchMode = 'all' | 'files';

const DEFAULT_WORKSPACE_VIEW_STATE: WorkspaceViewState = { activeTab: 'files' };
const DEFAULT_TASK_PANEL_VIEW_STATE: WorkbenchTaskPanelViewState = {
  openTaskKeys: [],
  lastSeenAtByTask: {},
};

function isEditableTarget(target: EventTarget | null) {
  return (
    target instanceof HTMLElement &&
    (target.isContentEditable ||
      ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName) ||
      Boolean(target.closest('[role="textbox"]')))
  );
}

function messageSearchSnippet(content: string, query: string) {
  const index = content.toLocaleLowerCase().indexOf(query.toLocaleLowerCase());
  const start = Math.max(0, index - 48);
  const end = Math.min(content.length, index + query.length + 96);
  return `${start > 0 ? '…' : ''}${content.slice(start, end)}${end < content.length ? '…' : ''}`;
}

export function QaOpsView(props: QaOpsController) {
  const {
    PAGE_SIZE,
    activeTitle,
    artifactForm,
    artifactKindLabel,
    artifactModalOpen,
    artifactSubmitting,
    attachmentInputRef,
    attachmentUploading,
    attachments,
    availableQaPlugins,
    badCaseForm,
    badCaseMessage,
    badCaseSubmitting,
    chatBodyRef,
    convPage,
    conversations,
    formatTime,
    getTtsButtonText,
    handleAttachmentFiles,
    handleAttachmentSelection,
    handleChatScroll,
    handleDeleteConversation,
    handleCreateArtifact,
    handleCreateShare,
    handleNewConversation: startNewConversation,
    handlePlayTts,
    handleRemoveAttachment,
    handleSelectConversation: loadConversation,
    handleSend,
    hasUnreadChat,
    handleStopGeneration,
    handleRetryAttachment,
    handleWorkspaceArtifactsChange,
    input,
    loading,
    messages,
    model,
    modelOptions,
    openArtifactModal,
    pluginKeys,
    roleCatalog,
    rolePresetId,
    selectedArtifact,
    setActiveTitle,
    setArtifactModalOpen,
    setBadCaseMessage,
    setBadCaseSubmitting,
    setConvPage,
    setInput,
    setModel,
    setConversations,
    setPluginKeys,
    setRolePresetId,
    setSelectedArtifact,
    setShareModalOpen,
    shareForm,
    shareModalOpen,
    scrollChatToLatest,
    scopeKey,
    sidebarLoading,
    threadId,
    threadIdRef,
    ttsStatusByMessageId,
    activeRolePreset,
    workspaceRefreshKey,
  } = props;
  const [workflowLookup, setWorkflowLookup] = React.useState<{
    threadId: string;
    found: boolean;
    failed?: boolean;
  }>();
  const activeWorkflowLookup =
    workflowLookup?.threadId === threadId ? workflowLookup : undefined;
  const [searchOpen, setSearchOpen] = React.useState(false);
  const [searchQuery, setSearchQuery] = React.useState('');
  const [searchMode, setSearchMode] = React.useState<SearchMode>('all');
  const [selectedSearchResult, setSelectedSearchResult] = React.useState(0);
  const [historicalMessageResults, setHistoricalMessageResults] = React.useState<
    ConversationMessageSearchResult[]
  >([]);
  const [messageSearchLoading, setMessageSearchLoading] = React.useState(false);
  const [messageSearchError, setMessageSearchError] = React.useState<string>();
  const pendingMessageFocusRef = React.useRef<
    HistoricalMessageFocusRequest | undefined
  >(undefined);
  const [renameTarget, setRenameTarget] = React.useState<
    (typeof conversations)[number] | undefined
  >();
  const [renameTitle, setRenameTitle] = React.useState('');
  const [renameSubmitting, setRenameSubmitting] = React.useState(false);
  const [conversationQuery, setConversationQuery] = React.useState('');
  const [conversationSort, setConversationSort] = React.useState<
    'recent' | 'messages'
  >('recent');
  const [workspaceFiles, setWorkspaceFiles] = React.useState<WorkspaceFile[]>([]);
  const [workbenchTasksByThread, setWorkbenchTasksByThread] = React.useState<
    Record<string, WorkbenchTask[]>
  >({});
  const [workspaceViewStateByContext, setWorkspaceViewStateByContext] =
    React.useState<Record<string, WorkspaceViewState>>({});
  const [taskViewStateByThread, setTaskViewStateByThread] = React.useState<
    Record<string, WorkbenchTaskPanelViewState>
  >({});
  const [searchSelection, setSearchSelection] =
    React.useState<WorkspaceSearchSelection>();
  const scopedSearchSelection =
    searchSelection?.threadId === threadId ? searchSelection : undefined;
  const [moduleNavKey, setModuleNavKey] = React.useState('new');
  const conversationSearchRef = React.useRef<InputRef | null>(null);
  const conversationPanelRef = React.useRef<HTMLElement>(null);
  const searchRequestId = React.useRef(0);
  const historicalSearchRequestId = React.useRef(0);
  const activeThreadKey = threadId ?? NEW_THREAD_KEY;
  const workbenchTasks = workbenchTasksByThread[activeThreadKey] ?? [];

  React.useEffect(() => {
    setWorkspaceFiles([]);
    setSearchSelection(undefined);
  }, [threadId]);

  React.useEffect(() => {
    if (!threadId) return;
    const controller = new AbortController();
    const reportFailure = () => {
      if (controller.signal.aborted) return;
      setWorkflowLookup((current) => ({
        threadId,
        found: current?.threadId === threadId && current.found,
        failed: true,
      }));
    };
    void getProductionWorkflow(threadId, controller.signal)
      .then((result) => {
        if (controller.signal.aborted) return;
        if (isNotFoundResponse(result)) {
          setWorkflowLookup({ threadId, found: false });
          return;
        }
        if (result && typeof result === 'object' && 'available' in result &&
            result.available === false) {
          reportFailure();
          return;
        }
        const workflow = unwrapData<{ threadId?: string } | null>(result);
        if (workflow == null || workflow.threadId === threadId) {
          setWorkflowLookup({ threadId, found: workflow != null });
        } else {
          reportFailure();
        }
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        if (isNotFoundResponse(error)) {
          setWorkflowLookup({ threadId, found: false });
        } else {
          reportFailure();
        }
      });
    return () => controller.abort();
  }, [threadId, workspaceRefreshKey]);

  React.useEffect(() => {
    const handleShortcut = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && searchOpen) {
        event.preventDefault();
        setSearchOpen(false);
        return;
      }
      if (
        isWorkbenchSendShortcut(event) &&
        event.target instanceof Element &&
        event.target.closest('.chat-input textarea')
      ) {
        event.preventDefault();
        handleSend();
        return;
      }
      if (isEditableTarget(event.target)) return;
      if (isWorkbenchSearchShortcut(event)) {
        event.preventDefault();
        setSearchMode('all');
        setSearchQuery('');
        setSelectedSearchResult(0);
        setSearchOpen(true);
      }
    };

    window.addEventListener('keydown', handleShortcut);
    return () => window.removeEventListener('keydown', handleShortcut);
  }, [handleSend, searchOpen]);

  React.useEffect(() => {
    const query = searchQuery.trim();
    if (!searchOpen || searchMode !== 'all' || query.length < 2) {
      setHistoricalMessageResults([]);
      setMessageSearchLoading(false);
      setMessageSearchError(undefined);
      return;
    }

    const requestId = ++historicalSearchRequestId.current;
    const controller = new AbortController();
    setMessageSearchLoading(true);
    setMessageSearchError(undefined);
    const timer = window.setTimeout(() => {
      void searchConversationMessages(query, 50, controller.signal)
        .then((result) => {
          if (requestId !== historicalSearchRequestId.current) return;
          setHistoricalMessageResults(result.data ?? []);
        })
        .catch((error: unknown) => {
          if (requestId !== historicalSearchRequestId.current || controller.signal.aborted) {
            return;
          }
          setMessageSearchError(
            error instanceof Error ? error.message : '消息搜索失败，请重试',
          );
          setHistoricalMessageResults([]);
        })
        .finally(() => {
          if (requestId === historicalSearchRequestId.current) {
            setMessageSearchLoading(false);
          }
        });
    }, 250);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [searchMode, searchOpen, searchQuery]);

  const handleWorkspaceFilesChange = React.useCallback(
    (receivedThreadId: string, files: WorkspaceFile[]) => {
      if (threadIdRef.current === receivedThreadId) setWorkspaceFiles(files);
    },
    [threadIdRef],
  );

  const handleWorkbenchTasksChange = React.useCallback(
    (receivedThreadId: string, tasks: WorkbenchTask[]) => {
      if (threadIdRef.current !== receivedThreadId) return;
      setWorkbenchTasksByThread((current) => ({
        ...current,
        [receivedThreadId]: tasks,
      }));
    },
    [threadIdRef],
  );

  const taskViewState =
    taskViewStateByThread[activeThreadKey] ?? DEFAULT_TASK_PANEL_VIEW_STATE;
  const activeWorkspaceStateKey = `${activeThreadKey}::${taskViewState.activeTaskKey ?? 'thread'}`;
  const currentWorkspaceViewState =
    workspaceViewStateByContext[activeWorkspaceStateKey] ??
    DEFAULT_WORKSPACE_VIEW_STATE;
  const activeTask = workbenchTasks.find(
    (task) => `${task.source}:${task.id}` === taskViewState.activeTaskKey,
  );
  const handleWorkspaceViewStateChange = React.useCallback(
    (state: WorkspaceViewState) => {
      setWorkspaceViewStateByContext((current) => ({
        ...current,
        [activeWorkspaceStateKey]: state,
      }));
    },
    [activeWorkspaceStateKey],
  );
  const handleTaskViewStateChange = React.useCallback(
    (state: WorkbenchTaskPanelViewState) => {
      setTaskViewStateByThread((current) => ({
        ...current,
        [activeThreadKey]: state,
      }));
    },
    [activeThreadKey],
  );
  const handleSearchSelectionConsumed = React.useCallback(
    (requestId: number) => {
      setSearchSelection((current) =>
        current?.requestId === requestId ? undefined : current,
      );
    },
    [],
  );

  const normalizedSearchQuery = searchQuery.trim().toLocaleLowerCase();
  const matchesSearch = (value: string) =>
    value.toLocaleLowerCase().includes(normalizedSearchQuery);
  const conversationResults = searchMode === 'all' && normalizedSearchQuery
    ? conversations.filter((conversation) =>
        matchesSearch(`${conversation.title} ${conversation.threadId}`),
      )
    : [];
  const messageRows = messages.map((message, index) => ({ message, index }));
  const messageResults = searchMode === 'all' && normalizedSearchQuery
    ? messageRows.filter(
        ({ message }) => message.content && matchesSearch(message.content),
      )
    : [];
  const fileResults = normalizedSearchQuery
    ? workspaceFiles.filter((file) =>
        matchesSearch(`${file.title} ${file.filename} ${file.source}`),
      )
    : [];
  const taskResults = searchMode === 'all' && normalizedSearchQuery
    ? workbenchTasks.filter((task) =>
        matchesSearch(
          `${task.title} ${task.description ?? ''} ${task.summary ?? ''} ${task.rawStatus}`,
        ),
      )
    : [];

  React.useEffect(() => {
    setSelectedSearchResult(0);
  }, [normalizedSearchQuery, searchMode]);

  const visibleConversations = React.useMemo(() => {
    const query = conversationQuery.trim().toLocaleLowerCase();
    const filtered = conversations.filter((conversation) =>
      `${conversation.title} ${conversation.threadId}`
        .toLocaleLowerCase()
        .includes(query),
    );
    return filtered.sort((left, right) =>
      conversationSort === 'messages'
        ? right.messageCount - left.messageCount
        : new Date(right.updatedAt).getTime() -
          new Date(left.updatedAt).getTime(),
    );
  }, [conversationQuery, conversationSort, conversations]);

  React.useEffect(() => {
    setConvPage(1);
  }, [conversationQuery, setConvPage]);

  const handleOpenConversation = (
    conversation: Pick<(typeof conversations)[number], 'threadId' | 'title'>,
  ) => {
    if (attachmentUploading) {
      antdMessage.warning('附件仍在解析，请完成或移除附件后再切换会话');
      return;
    }
    void loadConversation(conversation);
  };

  const handleOpenNewConversation = () => {
    if (attachmentUploading) {
      antdMessage.warning('附件仍在解析，请完成或移除附件后再切换会话');
      return;
    }
    startNewConversation();
  };

  const openSearch = (mode: SearchMode = 'all') => {
    setSearchMode(mode);
    setSearchQuery('');
    setSelectedSearchResult(0);
    setSearchOpen(true);
  };

  const selectSearchFile = (file: WorkspaceFile) => {
    handleTaskViewStateChange({ ...taskViewState, activeTaskKey: undefined });
    searchRequestId.current += 1;
    setSearchSelection({
      requestId: searchRequestId.current,
      threadId: file.threadId,
      tab: 'preview',
      fileKey: file.key,
    });
    setSearchOpen(false);
  };

  const selectSearchTask = (task: WorkbenchTask) => {
    searchRequestId.current += 1;
    setSearchSelection({
      requestId: searchRequestId.current,
      threadId: task.threadId,
      tab: 'execution',
      taskKey: `${task.source}:${task.id}`,
    });
    setSearchOpen(false);
  };

  const selectSearchConversation = (conversation: (typeof conversations)[number]) => {
    handleOpenConversation(conversation);
    setSearchOpen(false);
  };

  const scrollToMessage = React.useCallback((messageId: string) => {
    window.requestAnimationFrame(() => {
      document
        .getElementById(`qa-message-${encodeURIComponent(messageId)}`)
        ?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    });
  }, []);

  React.useEffect(() => {
    const pending = pendingMessageFocusRef.current;
    if (!pending || threadId !== pending.threadId) return;
    const focusId = resolveMessageFocusId(messages, pending);
    if (focusId) {
      pendingMessageFocusRef.current = undefined;
      scrollToMessage(focusId);
      return;
    }
    if (!loading) {
      pendingMessageFocusRef.current = undefined;
      antdMessage.info('该消息已不在当前会话中');
    }
  }, [loading, messages, scrollToMessage, threadId]);

  const selectSearchMessage = (
    targetThreadId: string | undefined,
    messageId: string,
    targetTitle?: string,
    focus?: Omit<HistoricalMessageFocusRequest, 'threadId'>,
  ) => {
    if (targetThreadId && targetThreadId !== threadIdRef.current) {
      if (attachmentUploading) {
        antdMessage.error('附件仍在解析，请完成或移除附件后再切换会话');
        return;
      }
      if (messageId || focus?.messageIndex !== undefined) {
        pendingMessageFocusRef.current = {
          threadId: targetThreadId,
          messageId: messageId || focus?.messageId,
          messageIndex: focus?.messageIndex,
          role: focus?.role,
        };
      }
      const conversation = conversations.find(
        (item) => item.threadId === targetThreadId,
      );
      handleOpenConversation(
        conversation ?? {
          threadId: targetThreadId,
          title: targetTitle ?? targetThreadId,
        },
      );
    } else if (messageId) {
      const focusId =
        resolveMessageFocusId(messages, {
          messageId,
          messageIndex: focus?.messageIndex,
          role: focus?.role,
        }) ?? messageId;
      scrollToMessage(focusId);
    }
    setSearchOpen(false);
  };

  const deepLinkAppliedRef = React.useRef(false);
  const [projectScopeNotice, setProjectScopeNotice] = React.useState<string>();
  React.useEffect(() => {
    if (deepLinkAppliedRef.current || sidebarLoading) return;
    const params = new URLSearchParams(window.location.search);
    const deepThread = params.get('threadId')?.trim();
    const deepMessage = params.get('messageId')?.trim();
    const projectScope = params.get('projectScope')?.trim();
    const projectId = params.get('projectId')?.trim();
    if (!deepThread && !projectScope) return;
    deepLinkAppliedRef.current = true;
    if (projectScope) {
      setProjectScopeNotice(
        `当前对话入口已限定项目 scope：${projectScope}${
          projectId && projectId !== projectScope ? `（产研 projectId=${projectId}）` : ''
        }`,
      );
    }
    if (deepThread) selectSearchMessage(deepThread, deepMessage ?? '');
  }, [sidebarLoading, conversations.length]);

  const [convertMessage, setConvertMessage] = React.useState<{
    id: string;
    content: string;
  }>();
  const [convertSubmitting, setConvertSubmitting] = React.useState(false);
  const [convertForm] = Form.useForm<{
    projectId: string;
    collaborationProjectId?: string;
  }>();

  const handleConfirmConvertToWorkflow = async () => {
    if (!convertMessage || !threadId) return;
    const values = await convertForm.validateFields();
    const request = buildQaConvertRequest({
      threadId,
      messageId: convertMessage.id,
      brief: convertMessage.content,
      projectId: values.projectId,
      collaborationProjectId: values.collaborationProjectId,
    });
    setConvertSubmitting(true);
    try {
      const result = await startProductionWorkflow({
        requestId: request.requestId,
        projectId: request.projectId,
        brief: request.brief,
        collaborationProjectId: request.collaborationProjectId,
        sourceConversationThreadId: request.threadId,
        sourceMessageId: request.messageId,
      });
      const workflow = unwrapData<ProductionWorkflow>(result);
      clearQaConvertPending();
      setConvertMessage(undefined);
      convertForm.resetFields();
      antdMessage.success('已从消息发起产研工作流');
      history.push(workflowDetailPath(workflow.threadId));
    } catch {
      antdMessage.warning(
        '启动结果尚未确认；可再次提交，系统会沿用同一请求 ID',
      );
      throw new Error('convert-pending');
    } finally {
      setConvertSubmitting(false);
    }
  };

  const remoteMessageResults = historicalMessageResults.filter(
    (result) => result.threadId !== threadId || !messageRows.some(
      ({ message, index }) =>
        index === result.messageIndex &&
        message.role === (result.role === 'human' ? 'user' : 'assistant'),
    ),
  );
  const searchResults = [
    ...conversationResults.slice(0, 8).map((conversation) => ({
      key: `conversation:${conversation.threadId}`,
      label: `会话 · ${conversation.title}`,
      detail: `${conversation.messageCount} 条消息 · ${formatTime(conversation.updatedAt)}`,
      onSelect: () => selectSearchConversation(conversation),
    })),
    ...messageResults.slice(0, 8).map(({ message }) => ({
      key: `message:${threadId ?? 'new'}:${message.id}`,
      label: `消息 · ${message.role === 'user' ? '你' : 'AI'}`,
      detail: `${activeTitle || '当前会话'} · ${message.createdAt} · ${messageSearchSnippet(message.content, normalizedSearchQuery)}`,
      onSelect: () => selectSearchMessage(threadId, message.id),
    })),
    ...remoteMessageResults.slice(0, 20).map((result) => ({
      key: `message:${result.threadId}:${result.role}:${result.messageIndex}`,
      label: `消息 · ${result.role === 'human' ? '你' : 'AI'}`,
      detail: `${result.title} · ${formatTime(result.updatedAt)} · ${messageSearchSnippet(result.snippet, normalizedSearchQuery)}`,
      onSelect: () =>
        selectSearchMessage(
          result.threadId,
          '',
          result.title,
          {
            messageIndex: result.messageIndex,
            role: result.role === 'human' ? 'human' : 'ai',
          },
        ),
    })),
    ...fileResults.slice(0, 8).map((file) => ({
      key: `file:${file.key}`,
      label: `${file.source === 'attachment' ? '文件' : '产物'} · ${file.title}`,
      detail: `${activeTitle || '当前会话'} · ${file.filename} · ${file.source} · ${formatTime(file.updatedAt ?? file.createdAt)}`,
      onSelect: () => selectSearchFile(file),
    })),
    ...taskResults.slice(0, 8).map((task) => ({
      key: `task:${task.source}:${task.id}`,
      label: `任务 · ${task.title}`,
      detail: `${threadId ?? ''} · ${task.updatedAt ? formatTime(task.updatedAt) : ''} · ${task.summary ?? task.description ?? task.rawStatus}`,
      onSelect: () => selectSearchTask(task),
    })),
  ];

  const handleSearchResultKeyDown = (
    event: React.KeyboardEvent<HTMLInputElement>,
  ) => {
    if (event.key === 'ArrowDown' && searchResults.length > 0) {
      event.preventDefault();
      setSelectedSearchResult((current) =>
        Math.min(current + 1, searchResults.length - 1),
      );
    } else if (event.key === 'ArrowUp' && searchResults.length > 0) {
      event.preventDefault();
      setSelectedSearchResult((current) => Math.max(current - 1, 0));
    } else if (event.key === 'Enter' && searchResults[selectedSearchResult]) {
      event.preventDefault();
      searchResults[selectedSearchResult].onSelect();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      setSearchOpen(false);
    }
  };

  const copyText = (content: string, label: string) => {
    void copyTextToClipboard(content)
      .then(() => antdMessage.success(`${label}已复制`))
      .catch((error) =>
        antdMessage.error(
          error instanceof Error ? error.message : `${label}复制失败`,
        ),
      );
  };

  const handleRetryMessage = (messageIndex: number) => {
    const previousUserMessage = messages
      .slice(0, messageIndex)
      .reverse()
      .find((message) => message.role === 'user' && message.content.trim());
    if (previousUserMessage) handleSend(previousUserMessage.content);
  };

  const handleFileDragOver = (event: React.DragEvent<HTMLElement>) => {
    if (Array.from(event.dataTransfer.types).includes('Files')) {
      event.preventDefault();
    }
  };

  const handleFileDrop = (event: React.DragEvent<HTMLElement>) => {
    const files = Array.from(event.dataTransfer.files);
    if (!files.length) return;
    event.preventDefault();
    void handleAttachmentFiles(files);
  };

  const handleModuleNav = (key: string) => {
    setModuleNavKey(key);
    if (key === 'new') {
      handleOpenNewConversation();
      return;
    }
    if (key === 'history') {
      conversationPanelRef.current?.scrollIntoView({ block: 'nearest' });
      conversationSearchRef.current?.focus();
      return;
    }
    if (key === 'records') {
      openSearch('all');
    }
  };

  const confirmDeleteConversation = (targetThreadId: string) => {
    Modal.confirm({
      title: '删除会话',
      content: (
        <div>
          <p>将删除整个会话，不是清空消息。删除后聊天记录和会话附件将无法从此工作台访问。</p>
          <p>
            删除前会读取该会话的 Agent、Workflow 和 Coding Task。仍在排队、执行或等待处理的任务会阻止删除。
          </p>
          <p>
            任务检查基于本次 API 返回，不能与删除操作原子锁定；检查完成后新创建的任务不在覆盖范围内。
          </p>
        </div>
      ),
      okText: '删除会话',
      okButtonProps: { danger: true },
      cancelText: '取消',
      onOk: async () => {
        let statuses: string[];
        try {
          statuses = await getThreadTaskStatuses(targetThreadId);
        } catch (error) {
          antdMessage.error(
            error instanceof Error ? error.message : '任务状态读取失败，已取消删除',
          );
          return;
        }
        const activeCount = statuses.filter(
          (status) => !terminalTaskStatuses.has(status),
        ).length;
        if (activeCount > 0) {
          antdMessage.error(
            `该会话有 ${activeCount} 个尚未终态的任务，请先完成或取消任务`,
          );
          return;
        }
        if (await handleDeleteConversation(targetThreadId)) {
          antdMessage.success('会话已删除');
        }
      },
    });
  };

  const openRenameConversation = (conversation: (typeof conversations)[number]) => {
    setRenameTarget(conversation);
    setRenameTitle(conversation.title);
  };

  const handleRenameConversation = async () => {
    if (!renameTarget) return;
    const title = renameTitle.trim();
    if (!title) {
      antdMessage.error('会话名称不能为空');
      return;
    }
    setRenameSubmitting(true);
    try {
      const result = await renameConversation(renameTarget.threadId, title);
      if (
        result.data?.threadId !== renameTarget.threadId ||
        result.data.title !== title
      ) {
        throw new Error('会话名称更新失败');
      }
      setConversations((current) =>
        current.map((conversation) =>
          conversation.threadId === renameTarget.threadId
            ? { ...conversation, title }
            : conversation,
        ),
      );
      if (threadId === renameTarget.threadId) setActiveTitle(title);
      setRenameTarget(undefined);
      antdMessage.success('会话名称已更新');
    } catch (error) {
      antdMessage.error(
        error instanceof Error ? error.message : '会话名称更新失败',
      );
    } finally {
      setRenameSubmitting(false);
    }
  };

  return (
    <ModulePage
      activeKey={moduleNavKey}
      navItems={qaNav}
      onNavChange={handleModuleNav}
      title="AI问答"
    >
      <WorkbenchLayout
        revealWorkspaceRequestId={scopedSearchSelection?.requestId}
        header={
          <div className="chat-head">
            <h2>{activeTitle || 'AI 智能问答'}</h2>
            <Space>
              <Button
                aria-label="搜索工作台"
                onClick={() => openSearch()}
                type="text"
              >
                搜索工作台（Ctrl/⌘ + K）
              </Button>
              <Button
                aria-label="删除会话"
                icon={<DeleteOutlined />}
                disabled={!threadId}
                onClick={() => threadId && confirmDeleteConversation(threadId)}
              >
                删除会话
              </Button>
            </Space>
            {projectScopeNotice ? (
              <p aria-live="polite" className="qa-project-scope-notice" role="status">
                {projectScopeNotice}
                <Button
                  aria-label="清除项目 scope 提示"
                  onClick={() => setProjectScopeNotice(undefined)}
                  size="small"
                  type="link"
                >
                  知道了
                </Button>
              </p>
            ) : null}
          </div>
        }
        navigation={
          <aside className="rag-panel qa-list" ref={conversationPanelRef}>
          <div className="panel-head">
            <h3>会话列表</h3>
            <Dropdown
              menu={{
                items: [
                  {
                    key: 'sortNewest',
                      label: conversationSort === 'recent' ? '✓ 最近使用' : '最近使用',
                  },
                  {
                    key: 'sortCount',
                      label: conversationSort === 'messages' ? '✓ 消息数' : '消息数',
                  },
                ],
                onClick: ({ key }) => {
                    setConversationSort(key === 'sortCount' ? 'messages' : 'recent');
                },
              }}
              placement="bottomRight"
            >
              <Button
                aria-label="会话排序"
                icon={<MenuOutlined />}
                title="会话排序"
                type="text"
              />
            </Dropdown>
          </div>
          <Input
            allowClear
            aria-label="搜索会话列表"
            onChange={(event) => setConversationQuery(event.target.value)}
            placeholder="搜索会话"
            ref={conversationSearchRef}
            value={conversationQuery}
          />
          <Button
            block
            ghost
            icon={<PlusOutlined />}
            onClick={handleOpenNewConversation}
            size="large"
            type="primary"
          >
            新建对话
          </Button>
          <div className="conversation-list">
            {sidebarLoading ? (
              <div className="empty-conversations">加载中...</div>
            ) : visibleConversations.length === 0 ? (
              <div className="empty-conversations">
                {conversationQuery.trim() ? '没有匹配的会话' : '暂无对话'}
              </div>
            ) : (
              visibleConversations.slice(0, convPage * PAGE_SIZE).map((item) => (
                <div
                  className={`conv-item${item.threadId === threadId ? ' active' : ''}`}
                  key={item.threadId}
                >
                  <button
                    aria-pressed={item.threadId === threadId}
                    className="conv-select-btn"
                    onClick={() => handleOpenConversation(item)}
                    type="button"
                  >
                    <strong>{item.title}</strong>
                    <span>{formatTime(item.updatedAt)}</span>
                    <p>{item.messageCount} 条消息</p>
                  </button>
                  <Dropdown
                    menu={{
                      items: [
                        {
                          key: 'rename',
                          label: '重命名会话',
                        },
                        {
                          key: 'delete',
                          label: '删除会话',
                          danger: true,
                          icon: <DeleteOutlined />,
                        },
                      ],
                      onClick: async ({ key, domEvent }) => {
                        domEvent.stopPropagation();
                        if (key === 'rename') {
                          openRenameConversation(item);
                        } else if (key === 'delete') {
                          confirmDeleteConversation(item.threadId);
                        }
                      },
                    }}
                    placement="bottomRight"
                    trigger={['click']}
                  >
                    <Button
                      aria-label={`更多操作：${item.title}`}
                      className="conv-more-btn"
                      icon={<EllipsisOutlined />}
                      title={`更多操作：${item.title}`}
                      type="text"
                    />
                  </Dropdown>
                </div>
              ))
            )}
            {visibleConversations.length > convPage * PAGE_SIZE && (
              <Button
                block
                type="link"
                onClick={() => setConvPage((p) => p + 1)}
              >
                查看更多会话（{visibleConversations.length - convPage * PAGE_SIZE}）⌄
              </Button>
            )}
          </div>
          </aside>
        }
        chat={
          <section
            aria-label="聊天工作区"
            className="rag-panel qa-chat"
            onDragOver={handleFileDragOver}
            onDrop={handleFileDrop}
          >
          <div
            className="chat-body"
            onScroll={handleChatScroll}
            ref={chatBodyRef}
          >
            {messages.map((message, messageIndex) =>
              message.role === 'user' ? (
                <div
                  className="message user"
                  id={`qa-message-${encodeURIComponent(message.id)}`}
                  key={message.id}
                >
                  <div>
                    <p>{message.content}</p>
                    <span>{message.createdAt}</span>
                    {threadId && message.content.trim().length >= 10 && (
                      <Button
                        aria-label={`从消息发起产研工作流：${message.id}`}
                        onClick={() => {
                          convertForm.setFieldsValue({ projectId: '' });
                          setConvertMessage({
                            id: message.id,
                            content: message.content.trim(),
                          });
                        }}
                        size="small"
                        type="link"
                      >
                        发起产研
                      </Button>
                    )}
                  </div>
                  <Avatar style={{ background: '#f0f2f5', color: '#8c8c8c' }}>
                    <svg
                      viewBox="0 0 24 24"
                      width="18"
                      height="18"
                      fill="currentColor"
                    >
                      <title>用户</title>
                      <path d="M12 12c2.21 0 4-1.79 4-4s-1.79-4-4-4-4 1.79-4 4 1.79 4 4 4zm0 2c-2.67 0-8 1.34-8 4v2h16v-2c0-2.66-5.33-4-8-4z" />
                    </svg>
                  </Avatar>
                </div>
              ) : (
                <div
                  className="message assistant"
                  id={`qa-message-${encodeURIComponent(message.id)}`}
                  key={message.id}
                >
                  <Avatar>AI</Avatar>
                  <div className="answer-card">
                    {message.content ? (
                      <TypewriterAnswer
                        animate={message.animate === true}
                        content={message.content}
                        status={
                          message.status === 'streaming' ? 'streaming' : 'done'
                        }
                      />
                    ) : (
                      message.status === 'streaming' && (
                        <p className="answer-loading">
                          {getStreamingStatusText(message.runState?.phase)}
                        </p>
                      )
                    )}
                    {message.status === 'error' && (
                      <Button
                        disabled={loading || attachmentUploading}
                        onClick={() => handleRetryMessage(messageIndex)}
                        size="small"
                        title={RETRY_AS_NEW_TURN_LABEL}
                      >
                        {RETRY_AS_NEW_TURN_LABEL}
                      </Button>
                    )}
                    {message.status === 'done' && message.content && (
                      <Space className="answer-copy-actions" wrap>
                        <Button
                          icon={<CopyOutlined />}
                          onClick={() => copyText(message.content, '回答')}
                          size="small"
                          type="text"
                        >
                          复制回答
                        </Button>
                        {extractMarkdownCodeBlocks(message.content).map(
                          (block, codeIndex) => (
                            <Button
                              icon={<CopyOutlined />}
                              key={`${message.id}-${block.id}`}
                              onClick={() =>
                                copyText(block.code, `代码块 ${codeIndex + 1}`)
                              }
                              size="small"
                              type="text"
                            >
                              复制代码块 {codeIndex + 1}
                            </Button>
                          ),
                        )}
                      </Space>
                    )}
                    {message.status === 'done' && message.content && (
                      <Space>
                        <Button
                          className="answer-voice-btn"
                          icon={<SoundOutlined />}
                          loading={
                            ttsStatusByMessageId[message.id] === 'connecting' ||
                            ttsStatusByMessageId[message.id] === 'synthesizing'
                          }
                          onClick={() =>
                            handlePlayTts(message.id, message.content)
                          }
                          size="small"
                          type="text"
                        >
                          {getTtsButtonText(ttsStatusByMessageId[message.id])}
                        </Button>
                        <Button
                          icon={<FlagOutlined />}
                          onClick={() => {
                            setBadCaseMessage(message);
                            badCaseForm.resetFields();
                            badCaseForm.setFieldValue(
                              'correctedAnswer',
                              message.content,
                            );
                          }}
                          size="small"
                          type="text"
                        >
                          提交 Bad Case
                        </Button>
                      </Space>
                    )}
                    {message.media && message.media.length > 0 && (
                      <div className="answer-media-grid">
                        {message.media.map((item) => (
                          <figure key={item.id}>
                            <img
                              alt={item.alt ?? item.title ?? '回答图片'}
                              loading="lazy"
                              src={item.url}
                            />
                            {(item.title || item.alt) && (
                              <figcaption>{item.title ?? item.alt}</figcaption>
                            )}
                          </figure>
                        ))}
                      </div>
                    )}
                    {message.artifacts && message.artifacts.length > 0 && (
                      <div className="answer-artifacts">
                        {message.artifacts.map((artifact) => (
                          <article key={artifact.id}>
                            <FileAddOutlined />
                            <div>
                              <strong>{artifact.title}</strong>
                              <span>{artifact.filename}</span>
                            </div>
                            <Tag
                              color={
                                artifact.status === 'ready'
                                  ? 'success'
                                  : artifact.status === 'failed'
                                    ? 'error'
                                    : 'processing'
                              }
                            >
                              {
                                {
                                  queued: '排队中',
                                  generating: '生成中',
                                  ready: '可下载',
                                  failed: '失败',
                                }[artifact.status]
                              }
                            </Tag>
                            <Button
                              disabled={artifact.status !== 'ready'}
                              icon={<DownloadOutlined />}
                              onClick={() =>
                                void downloadArtifact(
                                  artifact.id,
                                  artifact.filename,
                                ).catch((error) =>
                                  antdMessage.error(error.message),
                                )
                              }
                              size="small"
                              title="下载"
                            />
                            <Button
                              disabled={artifact.status !== 'ready'}
                              icon={<ShareAltOutlined />}
                              onClick={() => {
                                setSelectedArtifact(artifact);
                                shareForm.setFieldsValue({
                                  visibility: 'external',
                                  expiresInHours: 72,
                                });
                                setShareModalOpen(true);
                              }}
                              size="small"
                              title="分享"
                            />
                          </article>
                        ))}
                      </div>
                    )}
                    {message.route && (
                      <div className="answer-meta">
                        <span>
                          处理方式：{routeLabel[message.route] ?? message.route}
                        </span>
                        {message.retrievalSufficient !== undefined && (
                          <span>
                            证据：
                            {message.retrievalSufficient
                              ? '已确认'
                              : '资料不足'}
                          </span>
                        )}
                        {message.retrievalSufficient !== false &&
                          message.confidence !== undefined && (
                            <span>
                              回答评分：{message.confidence.toFixed(2)}
                            </span>
                          )}
                        {message.retryCount !== undefined &&
                          message.retryCount > 0 && (
                            <span>重试：{message.retryCount}</span>
                          )}
                        {message.model && (
                          <span>
                            模型：
                            {message.model === 'qwen'
                              ? '通义千问'
                              : message.model === 'zhipu'
                                ? '智谱 GLM'
                                : 'DeepSeek'}
                          </span>
                        )}
                      </div>
                    )}
                    {message.status === 'done' &&
                      message.retrievalSufficient === false && (
                        <div className="answer-insufficient">
                          <strong>
                            {insufficientEvidenceMessage(message.route)}
                          </strong>
                          <span>
                            可补充版本、项目、时间范围或具体业务场景后重新提问。
                          </span>
                          <Button
                            onClick={() => {
                              const sourceQuery = messages
                                .slice(0, messageIndex)
                                .reverse()
                                .find((item) => item.role === 'user')?.content;
                              setInput(`${sourceQuery ?? ''}\n\n补充信息：`);
                            }}
                            size="small"
                          >
                            补充问题信息
                          </Button>
                        </div>
                      )}
                    {(message.retrievalReason ||
                      (message.events && message.events.length > 0)) && (
                      <details className="answer-debug-details">
                        <summary>查看检索与运行详情</summary>
                        {message.runState && (
                          <div className="run-state-timeline">
                            {[
                              'routing',
                              'retrieval',
                              'evidence',
                              'generation',
                              'citation',
                              'completed',
                            ].map((phase) => (
                              <span
                                key={phase}
                                className={
                                  message.runState?.phase === phase
                                    ? 'active'
                                    : ''
                                }
                              >
                                {phase === 'routing'
                                  ? '路由'
                                  : phase === 'retrieval'
                                    ? '检索'
                                    : phase === 'evidence'
                                      ? '证据'
                                      : phase === 'generation'
                                        ? '生成'
                                        : phase === 'citation'
                                          ? '引用'
                                          : '完成'}
                              </span>
                            ))}
                          </div>
                        )}
                        {message.retrievalReason && (
                          <p className="retrieval-reason">
                            {message.retrievalReason}
                          </p>
                        )}
                        {message.events && message.events.length > 0 && (
                          <p className="event-trace">
                            {formatEventTrace(message.events)}
                          </p>
                        )}
                      </details>
                    )}
                    {message.references && message.references.length > 0 && (
                      <div className="reference-box">
                        <strong>引用文档（{message.references.length}）</strong>
                        <div>
                          {message.references.map((item) => (
                            <article key={`${item.id}-${item.chunkIndex}`}>
                              <FileWordOutlined className="file-icon word" />
                              <div>
                                {isConversationAttachmentReference(item) ? (
                                  <strong>{referenceLabel(item)}</strong>
                                ) : (
                                  <a
                                    href={
                                      isExternalReference(item)
                                        ? item.docId
                                        : undefined
                                    }
                                    target={
                                      isExternalReference(item)
                                        ? '_blank'
                                        : undefined
                                    }
                                    rel={
                                      isExternalReference(item)
                                        ? 'noreferrer'
                                        : undefined
                                    }
                                    onClick={(event) => {
                                      if (!isExternalReference(item)) {
                                        event.preventDefault();
                                        history.push(
                                          `/documents/${encodeURIComponent(item.docId)}`,
                                        );
                                      }
                                    }}
                                  >
                                    {referenceLabel(item)}
                                  </a>
                                )}
                                <span>
                                  {isConversationAttachmentReference(item)
                                    ? `当前会话附件 · ${item.citationLabel ?? `片段 ${item.chunkIndex}`}`
                                    : `${isExternalReference(item) ? '外部网页' : '本地知识库'} · chunk #${item.chunkIndex} · score ${(item.totalScore ?? 0).toFixed(2)}`}
                                </span>
                                {referenceExcerpt(item) ? (
                                  <p className="reference-excerpt">
                                    {referenceExcerpt(item)}
                                  </p>
                                ) : null}
                              </div>
                            </article>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              ),
            )}
          </div>
          {hasUnreadChat && (
            <div>
              <Button size="small" type="link" onClick={scrollChatToLatest}>
                有新消息，回到最新
              </Button>
            </div>
          )}
          {messages.length === 0 && (
            <div className="qa-empty-state">
              <strong>有什么可以帮您？</strong>
              <p>直接提问，我会结合知识库资料回答并标注来源。</p>
            </div>
          )}
          <div className="chat-input">
            <input
              ref={attachmentInputRef}
              accept={QA_ATTACHMENT_ACCEPT}
              aria-label="上传对话附件"
              hidden
              multiple
              onChange={(event) => void handleAttachmentSelection(event)}
              type="file"
            />
            <Input.TextArea
              autoSize={{ minRows: 2, maxRows: 3 }}
              maxLength={MAX_CONVERSATION_DRAFT_LENGTH}
              onChange={(event) => setInput(event.target.value)}
              onPaste={(event) => {
                const images = Array.from(event.clipboardData.files).filter(
                  (file) => /^image\/(png|jpeg|gif|webp|bmp)$/i.test(file.type),
                );
                if (!images.length) return;
                if (!event.clipboardData.getData('text/plain')) {
                  event.preventDefault();
                }
                void handleAttachmentFiles(images);
              }}
              onPressEnter={(event) => {
                const nativeEvent = event.nativeEvent;
                if (
                  event.shiftKey ||
                  event.ctrlKey ||
                  event.metaKey ||
                  nativeEvent.isComposing ||
                  nativeEvent.keyCode === 229
                ) {
                  return;
                }
                event.preventDefault();
                handleSend();
              }}
              placeholder="请输入问题，Shift + Enter 换行"
              value={input}
            />
            <span className="qa-attachment-note">
              支持 PDF、DOCX、MD、TXT 和图片；单个不超过{' '}
              {QA_ATTACHMENT_MAX_BYTES / (1024 * 1024)} MB，每会话最多{' '}
              {QA_ATTACHMENT_MAX_PER_THREAD} 个。服务端仅暂存解析文本/识别结果，不保存原文件。
            </span>
            {attachments.length > 0 && (
              <div className="qa-attachment-list" aria-live="polite">
                {attachments.map((attachment) => (
                  <div
                    className={`qa-attachment-item ${attachment.status ?? 'ready'}`}
                    key={attachment.id}
                    title={attachment.errorMessage ?? attachment.filename}
                  >
                    <FileWordOutlined />
                    <span className="qa-attachment-name">
                      {attachment.filename}
                    </span>
                    <span className="qa-attachment-status">
                      {attachment.status === 'uploading'
                        ? '解析中…'
                        : attachment.status === 'error'
                          ? '解析失败'
                        : `${Math.ceil(attachment.size / 1024)} KB${attachment.truncated ? ' · 内容已截断' : ''}`}
                    </span>
                    <Button
                      aria-label={`移除 ${attachment.filename}`}
                      disabled={attachment.status === 'uploading'}
                      icon={<CloseOutlined />}
                      onClick={() =>
                        Modal.confirm({
                          title: '移除附件',
                          content: `确定从当前会话移除“${attachment.filename}”吗？`,
                          okText: '移除',
                          okButtonProps: { danger: true },
                          cancelText: '取消',
                          onOk: () => handleRemoveAttachment(attachment),
                        })
                      }
                      size="small"
                      type="text"
                    />
                    {attachment.status === 'error' && (
                      <Button
                        aria-label={`重试 ${attachment.filename}`}
                        disabled={attachmentUploading}
                        icon={<ReloadOutlined />}
                        onClick={() => void handleRetryAttachment(attachment)}
                        size="small"
                        type="text"
                      />
                    )}
                  </div>
                ))}
              </div>
            )}
            <div className="chat-input-actions">
              <span className="qa-model-summary">
                岗位 · {activeRolePreset?.shortName ?? activeRolePreset?.name ?? '默认'}
                {' · '}
                模型 · {modelOptions.find((item) => item.key === model)?.label ?? model}
                {' · '}
                路由 · 自动
              </span>
              <label className="qa-role-preset-control">
                岗位
                <select
                  aria-label="岗位预设"
                  disabled={!(roleCatalog?.roles.length)}
                  onChange={(event) => {
                    const next = event.target.value;
                    if (!next || next === rolePresetId) return;
                    if (!messages.length) {
                      setRolePresetId(next);
                      return;
                    }
                    Modal.confirm({
                      title: '切换岗位预设',
                      content:
                        '切换后仅影响后续提问的角色上下文，不会改写已有消息。确认切换？',
                      okText: '切换',
                      cancelText: '取消',
                      onOk: () => setRolePresetId(next),
                    });
                  }}
                  value={activeRolePreset?.id ?? rolePresetId}
                >
                  {(roleCatalog?.roles.length
                    ? roleCatalog.roles
                    : [{ id: rolePresetId, name: '默认岗位' }]
                  ).map((role) => (
                    <option key={role.id} value={role.id}>
                      {role.name}
                    </option>
                  ))}
                </select>
              </label>
              <details className="qa-advanced-settings">
                <summary>模型与工具设置</summary>
                <div>
                  <label>
                    模型
                    <select
                      aria-label="模型"
                      onChange={(event) => {
                        const next = event.target.value as ChatModel;
                        if (next === model) return;
                        if (!messages.length) {
                          setModel(next);
                          return;
                        }
                        Modal.confirm({
                          title: '切换模型',
                          content:
                            '切换后仅影响后续提问；当前会话历史不会重跑。确认切换？',
                          okText: '切换',
                          cancelText: '取消',
                          onOk: () => setModel(next),
                        });
                      }}
                      value={model}
                    >
                      {modelOptions.map((item) => (
                        <option key={item.key} value={item.key}>
                          {item.label}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label htmlFor="qa-plugin-capabilities">
                    插件能力包
                    <Select
                      aria-label="插件能力包"
                      className="chat-plugin-control"
                      id="qa-plugin-capabilities"
                      mode="multiple"
                      allowClear
                      maxTagCount="responsive"
                      placeholder={
                        availableQaPlugins.length
                          ? '选择插件能力包（可多选）'
                          : '当前链路暂无可用插件'
                      }
                      value={pluginKeys}
                      disabled={!availableQaPlugins.length}
                      options={availableQaPlugins.map((plugin) => ({
                        label: plugin.displayName ?? plugin.key,
                        value: plugin.key,
                        title: plugin.key,
                      }))}
                      onChange={(values) => setPluginKeys(values)}
                    />
                  </label>
                  <p className="qa-config-effective-hint">
                    显式岗位与模型会随请求下发；模式固定为 auto，实际路径见回答路由标签。
                  </p>
                </div>
              </details>
              <span>{input.length} / 2000</span>
              <Button
                disabled={
                  loading || attachmentUploading || attachments.length >= 5
                }
                icon={<PaperClipOutlined />}
                onClick={() => attachmentInputRef.current?.click()}
              >
                附件
              </Button>
              <Button
                disabled={
                  loading ||
                  (!input.trim() &&
                    !messages.length &&
                    !attachments.some((item) => item.status === 'ready'))
                }
                icon={<FileAddOutlined />}
                onClick={() => openArtifactModal()}
              >
                生成文件
              </Button>
              {loading ? (
                <Button
                  danger
                  icon={<StopOutlined />}
                  onClick={handleStopGeneration}
                >
                  停止
                </Button>
              ) : (
                <Button
                  disabled={
                    (!input.trim() &&
                      !attachments.some((item) => item.status === 'ready')) ||
                    attachmentUploading
                  }
                  icon={<SendOutlined />}
                  onClick={() => handleSend()}
                  type="primary"
                >
                  发送
                </Button>
              )}
            </div>
          </div>
        </section>
        }
        workspace={
          <WorkspacePanel
            attachments={attachments}
            cacheScope={scopeKey}
            executionPanel={
              <TaskProgressPanel
                onTasksChange={handleWorkbenchTasksChange}
                onSearchSelectionConsumed={handleSearchSelectionConsumed}
                onViewStateChange={handleTaskViewStateChange}
                searchRequestId={scopedSearchSelection?.requestId}
                selectedTaskKey={scopedSearchSelection?.taskKey}
                threadId={threadId}
                viewState={taskViewState}
              />
            }
            activeTask={activeTask}
            activeTaskKey={taskViewState.activeTaskKey}
            isWorkflow={activeWorkflowLookup?.found}
            workflowLookupFailed={activeWorkflowLookup?.failed}
            mountExecutionPanel={searchOpen || scopedSearchSelection?.tab === 'execution'}
            onArtifactsChange={handleWorkspaceArtifactsChange}
            onFilesChange={handleWorkspaceFilesChange}
            onSearchSelectionConsumed={handleSearchSelectionConsumed}
            onShareArtifact={(artifact) => {
              setSelectedArtifact(artifact);
              shareForm.setFieldsValue({
                visibility: 'external',
                expiresInHours: 72,
              });
              setShareModalOpen(true);
            }}
            onViewStateChange={handleWorkspaceViewStateChange}
            refreshKey={workspaceRefreshKey}
            searchSelection={scopedSearchSelection}
            threadId={threadId}
            viewState={currentWorkspaceViewState}
          />
        }
      />
      <Modal
        confirmLoading={renameSubmitting}
        okText="保存名称"
        onCancel={() => setRenameTarget(undefined)}
        onOk={handleRenameConversation}
        open={Boolean(renameTarget)}
        title="重命名会话"
      >
        <Input
          aria-label="会话名称"
          autoFocus
          maxLength={100}
          onChange={(event) => setRenameTitle(event.target.value)}
          onPressEnter={() => void handleRenameConversation()}
          value={renameTitle}
        />
      </Modal>
      <Modal
        footer={null}
        onCancel={() => setSearchOpen(false)}
        open={searchOpen}
        title="搜索当前工作台"
        width={640}
      >
        <Input
          autoFocus
          onKeyDown={handleSearchResultKeyDown}
          onChange={(event) => setSearchQuery(event.target.value)}
          placeholder="搜索会话、消息、文件或任务"
          value={searchQuery}
        />
        <Space aria-label="搜索范围" role="group" size="small" style={{ marginTop: 8 }}>
          <Button
            aria-pressed={searchMode === 'all'}
            onClick={() => setSearchMode('all')}
            size="small"
            type={searchMode === 'all' ? 'primary' : 'default'}
          >
            全部
          </Button>
          <Button
            aria-pressed={searchMode === 'files'}
            onClick={() => setSearchMode('files')}
            size="small"
            type={searchMode === 'files' ? 'primary' : 'default'}
          >
            文件
          </Button>
        </Space>
        <section
          aria-label="工作台搜索结果"
          className="qa-global-search-results"
          style={{ maxHeight: 420, overflowY: 'auto', paddingTop: 12 }}
        >
          {!normalizedSearchQuery ? (
            <p>
              范围：已加载会话列表、当前会话消息、当前会话文件/任务；跨会话消息需 ≥2 字走授权检索。文件与任务暂无跨会话索引。↑ ↓ 选择，Enter 打开，Esc 关闭。
            </p>
          ) : searchResults.length === 0 && messageSearchLoading ? (
            <p aria-live="polite">正在搜索已授权会话的历史消息…</p>
          ) : searchResults.length === 0 && messageSearchError ? (
            <p role="alert">历史消息搜索失败：{messageSearchError}</p>
          ) : searchResults.length === 0 && normalizedSearchQuery.length < 2 ? (
            <p>历史消息搜索至少需要 2 个字符；会话、当前会话文件和任务仍可按当前关键词筛选。</p>
          ) : searchResults.length === 0 ? (
            <p>没有找到匹配项。文件/任务仅覆盖当前会话；跨会话请用消息检索。</p>
          ) : (
            <Space
              orientation="vertical"
              size="small"
              style={{ alignItems: 'stretch', width: '100%' }}
            >
              {searchResults.map((result, index) => (
                <Button
                  block
                  className={
                    index === selectedSearchResult
                      ? 'qa-global-search-result active'
                      : 'qa-global-search-result'
                  }
                  key={result.key}
                  onClick={result.onSelect}
                  onMouseEnter={() => setSelectedSearchResult(index)}
                  title={result.detail}
                  type="text"
                >
                  <span>{result.label}</span>
                  {result.detail && <small>{result.detail}</small>}
                </Button>
              ))}
            </Space>
          )}
          {searchResults.length > 0 && messageSearchLoading && (
            <p aria-live="polite">正在搜索其他会话中的历史消息…</p>
          )}
          {searchResults.length > 0 && messageSearchError && (
            <p role="alert">历史消息搜索失败：{messageSearchError}</p>
          )}
        </section>
      </Modal>
      <Modal
        open={Boolean(badCaseMessage)}
        title="提交 Bad Case"
        okText="提交审核"
        confirmLoading={badCaseSubmitting}
        onCancel={() => setBadCaseMessage(null)}
        onOk={async () => {
          if (!threadId || !badCaseMessage) return;
          const values = await badCaseForm.validateFields();
          setBadCaseSubmitting(true);
          try {
            await submitConversationBadCase(threadId, {
              ...values,
              messageId: badCaseMessage.id,
              runId: badCaseMessage.runId,
              queryLogId: badCaseMessage.queryLogId,
            });
            antdMessage.success('Bad Case 已提交，等待审核');
            setBadCaseMessage(null);
          } catch (error) {
            antdMessage.error(
              error instanceof Error ? error.message : '提交失败',
            );
          } finally {
            setBadCaseSubmitting(false);
          }
        }}
      >
        <Form form={badCaseForm} layout="vertical">
          <Form.Item
            label="错误类型"
            name="errorType"
            rules={[{ required: true }]}
          >
            <Select
              options={[
                { value: 'retrieval_miss', label: '召回遗漏' },
                { value: 'ranking_error', label: '排序错误' },
                { value: 'citation_error', label: '引用错误' },
                { value: 'hallucination', label: '幻觉／编造' },
                { value: 'outdated_content', label: '内容过期' },
                { value: 'incomplete_answer', label: '回答不完整' },
                { value: 'other', label: '其他' },
              ]}
            />
          </Form.Item>
          <Form.Item label="问题描述" name="comment">
            <Input.TextArea rows={3} placeholder="说明回答哪里不对" />
          </Form.Item>
          <Form.Item
            label="纠正答案"
            name="correctedAnswer"
            rules={[{ required: true, whitespace: true }]}
          >
            <Input.TextArea rows={6} />
          </Form.Item>
          <Form.Item
            label="允许进入回归集"
            name="includeInRegression"
            initialValue={false}
            valuePropName="checked"
          >
            <Switch checkedChildren="是" unCheckedChildren="否" />
          </Form.Item>
        </Form>
      </Modal>
      <Modal
        cancelText="取消"
        confirmLoading={convertSubmitting}
        okText="确认发起"
        onCancel={() => {
          setConvertMessage(undefined);
          convertForm.resetFields();
        }}
        onOk={async () => {
          try {
            await handleConfirmConvertToWorkflow();
          } catch (error) {
            if (error instanceof Error && error.message === 'convert-pending') {
              return;
            }
            throw error;
          }
        }}
        open={Boolean(convertMessage)}
        title="从消息发起产研工作流"
      >
        <p>
          将使用该用户消息作为 brief，并记录来源 messageId；确认后创建真实产研
          run 并跳转到详情页。
        </p>
        <Form form={convertForm} layout="vertical">
          <Form.Item
            label="产研 projectId"
            name="projectId"
            rules={[{ required: true, whitespace: true, message: '请填写 projectId' }]}
          >
            <Input placeholder="与产研工作台启动表单一致的 projectId" />
          </Form.Item>
          <Form.Item label="协作项目 ID（可选）" name="collaborationProjectId">
            <Input placeholder="collaborationProjectId" />
          </Form.Item>
          <Form.Item label="brief 预览">
            <Input.TextArea
              readOnly
              rows={6}
              value={convertMessage?.content ?? ''}
            />
          </Form.Item>
        </Form>
      </Modal>
      <Modal
        open={artifactModalOpen}
        zIndex={1100}
        title="生成可传播文件"
        okText="开始生成"
        cancelText="取消"
        confirmLoading={artifactSubmitting}
        onCancel={() => setArtifactModalOpen(false)}
        onOk={() => void handleCreateArtifact()}
      >
        <Form form={artifactForm} layout="vertical" preserve={false}>
          <Form.Item
            name="title"
            label="文件标题"
            rules={[{ required: true, message: '请输入文件标题' }]}
          >
            <Input maxLength={80} />
          </Form.Item>
          <Form.Item name="kind" label="文件类型" rules={[{ required: true }]}>
            <Select
              options={Object.entries(artifactKindLabel).map(
                ([value, label]) => ({ value, label }),
              )}
            />
          </Form.Item>
          <Form.Item
            name="sourceText"
            label="文件内容"
            rules={[{ required: true, message: '请输入或保留问答内容' }]}
          >
            <Input.TextArea
              autoSize={{ minRows: 8, maxRows: 16 }}
              maxLength={200000}
            />
          </Form.Item>
          <Form.Item name="prompt" label="图片补充描述">
            <Input.TextArea
              autoSize={{ minRows: 2, maxRows: 4 }}
              maxLength={4000}
            />
          </Form.Item>
        </Form>
      </Modal>
      <Modal
        open={shareModalOpen}
        title={`分享：${selectedArtifact?.title ?? ''}`}
        okText="创建并复制链接"
        cancelText="取消"
        confirmLoading={artifactSubmitting}
        onCancel={() => setShareModalOpen(false)}
        onOk={() => void handleCreateShare()}
      >
        <Form form={shareForm} layout="vertical" preserve={false}>
          <Form.Item
            name="visibility"
            label="分享范围"
            rules={[{ required: true }]}
          >
            <Select
              options={[
                { value: 'external', label: '外部分享，无需登录' },
                { value: 'internal', label: '内部分享，需要登录' },
              ]}
            />
          </Form.Item>
          <Form.Item name="expiresInHours" label="有效时长（小时）">
            <InputNumber min={1} max={8760} style={{ width: '100%' }} />
          </Form.Item>
          <Form.Item name="maxDownloads" label="最多下载次数">
            <InputNumber
              min={1}
              max={100000}
              placeholder="不填则不限次数"
              style={{ width: '100%' }}
            />
          </Form.Item>
        </Form>
      </Modal>
    </ModulePage>
  );
}
