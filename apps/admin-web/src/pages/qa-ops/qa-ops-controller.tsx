import { message as antdMessage, Form } from 'antd';
import React from 'react';
import {
  appendEventTrace,
  buildAguiEventDedupeKey,
  isNearScrollBottom,
  mergeArtifacts,
  mergeMedia,
  restorePrependScrollOffset,
  toAnswerArtifacts,
  toAnswerMedia,
} from './qa-ops-controller-utils';
import type {
  ArtifactFormValues,
  ChatMessage,
  EventTraceItem,
  RunStateView,
  ShareFormValues,
  TtsStatus,
} from './qa-ops-types';
import {
  type AguiEvent,
  type ArtifactKind,
  type ChatMode,
  type ChatModel,
  type ConversationAttachment,
  type ConversationSummary,
  cancelConversationRun,
  createArtifact,
  createArtifactShare,
  createTtsWebSocket,
  deleteConversation,
  deleteConversationAttachment,
  type GeneratedArtifact,
  getConversation,
  getConversationAttachments,
  getConversations,
  getEnabledQaModelOptions,
  getQaModelConfig,
  getQaPlugins,
  getQaRolePresets,
  QA_ATTACHMENT_ACCEPT,
  QA_ATTACHMENT_MAX_BYTES,
  QA_ATTACHMENT_MAX_PER_THREAD,
  type ReferenceChunk,
  streamAguiAnswer,
  uploadConversationAttachment,
} from './service';
import {
  normalizeRolePresetCatalog,
  readStoredRolePresetId,
  resolveActiveRolePreset,
  writeStoredRolePresetId,
  type QaRolePresetCatalog,
} from './qa-ops-role-presets';
import {
  type ConversationDraftScope,
  useConversationDraft,
} from './workbench/use-conversation-draft';

export function useQaOpsController(draftScope?: ConversationDraftScope) {
  const { input, setInput, switchDraft, adoptThread, removeDraft, clearSentInput, scopeKey } =
    useConversationDraft(draftScope);
  // 单一问答链路：后台固定传 auto，由服务端按意图和证据自动路由。
  const mode: ChatMode = 'auto';
  const [qaPlugins, setQaPlugins] = React.useState<
    Array<{
      key: string;
      displayName?: string;
      status: string;
      modes?: string[];
    }>
  >([]);
  const [pluginKeys, setPluginKeys] = React.useState<string[]>([]);
  const availableQaPlugins = React.useMemo(
    () =>
      qaPlugins.filter(
        (plugin) =>
          plugin.status === 'enabled' && (plugin.modes ?? []).includes(mode),
      ),
    [qaPlugins],
  );
  const modelConfig = React.useMemo(() => getQaModelConfig(), []);
  const modelOptions = React.useMemo(
    () => getEnabledQaModelOptions(modelConfig),
    [modelConfig],
  );
  const [model, setModel] = React.useState<ChatModel>(modelConfig.defaultModel);
  const [roleCatalog, setRoleCatalog] =
    React.useState<QaRolePresetCatalog | null>(null);
  const [rolePresetId, setRolePresetIdState] = React.useState(
    readStoredRolePresetId,
  );
  const activeRolePreset = React.useMemo(
    () => resolveActiveRolePreset(roleCatalog, rolePresetId),
    [roleCatalog, rolePresetId],
  );
  const setRolePresetId = React.useCallback((nextId: string) => {
    const trimmed = nextId.trim();
    if (!trimmed) return;
    setRolePresetIdState(trimmed);
    writeStoredRolePresetId(trimmed);
  }, []);
  const [messages, setMessages] = React.useState<ChatMessage[]>([]);
  const [activeTitle, setActiveTitle] = React.useState('');
  const [loading, setLoading] = React.useState(false);
  const [threadId, setThreadId] = React.useState<string | undefined>(undefined);
  const threadIdRef = React.useRef<string | undefined>(undefined);
  const [attachments, setAttachments] = React.useState<
    ConversationAttachment[]
  >([]);
  const [attachmentUploading, setAttachmentUploading] = React.useState(false);
  const attachmentInputRef = React.useRef<HTMLInputElement>(null);
  const [conversations, setConversations] = React.useState<
    ConversationSummary[]
  >([]);
  const [sidebarLoading, setSidebarLoading] = React.useState(false);
  const [convPage, setConvPage] = React.useState(1);
  const PAGE_SIZE = 10;
  const abortRef = React.useRef<AbortController | null>(null);
  const conversationGenerationRef = React.useRef(0);
  const chatRequestIdRef = React.useRef(0);
  const activeSendRef = React.useRef<number | null>(null);
  const cancelRequestedRef = React.useRef<number | null>(null);
  const attachmentFilesRef = React.useRef(new Map<string, File>());
  const shouldFollowChatRef = React.useRef(true);
  const [hasUnreadChat, setHasUnreadChat] = React.useState(false);
  const visibleMessageTailRef = React.useRef<{
    id: string;
    content: string;
  } | undefined>(undefined);
  const chatLayoutRef = React.useRef<{
    firstMessageId?: string;
    messageCount: number;
    scrollTop: number;
    scrollHeight: number;
  }>({ messageCount: 0, scrollTop: 0, scrollHeight: 0 });
  const chatScrollPositionsRef = React.useRef(new Map<string, number>());
  const audioRef = React.useRef<HTMLAudioElement | null>(null);
  const ttsRef = React.useRef<WebSocket | null>(null);
  const [ttsStatusByMessageId, setTtsStatusByMessageId] = React.useState<
    Record<string, TtsStatus>
  >({});
  const chatBodyRef = React.useRef<HTMLDivElement>(null);

  const rememberChatScroll = (targetThreadId: string | undefined, scrollTop?: number) => {
    if (!targetThreadId || scrollTop === undefined) return;
    const positions = chatScrollPositionsRef.current;
    positions.delete(targetThreadId);
    positions.set(targetThreadId, scrollTop);
    while (positions.size > 50) {
      const oldestThreadId = positions.keys().next().value;
      if (oldestThreadId === undefined) break;
      positions.delete(oldestThreadId);
    }
  };
  const [artifactForm] = Form.useForm<ArtifactFormValues>();
  const [shareForm] = Form.useForm<ShareFormValues>();
  const [artifactModalOpen, setArtifactModalOpen] = React.useState(false);
  const [shareModalOpen, setShareModalOpen] = React.useState(false);
  const [workspaceRefreshKey, setWorkspaceRefreshKey] = React.useState(0);
  const [artifactSubmitting, setArtifactSubmitting] = React.useState(false);
  const [selectedArtifact, setSelectedArtifact] =
    React.useState<GeneratedArtifact | null>(null);
  const [badCaseMessage, setBadCaseMessage] =
    React.useState<ChatMessage | null>(null);
  const [badCaseForm] = Form.useForm();
  const [badCaseSubmitting, setBadCaseSubmitting] = React.useState(false);

  const openArtifactModal = (kind: ArtifactKind = 'word') => {
    const lastAnswer = [...messages]
      .reverse()
      .find((item) => item.role === 'assistant' && item.content)?.content;
    const recentConversation = messages
      .slice(-10)
      .map(
        (item) => `${item.role === 'user' ? '用户' : '助手'}：${item.content}`,
      )
      .filter((item) => item.trim())
      .join('\n\n');
    const attachmentSource = attachments
      .filter((item) => item.status === 'ready')
      .map((item) => `[附件：${item.filename}]\n${item.content}`)
      .join('\n\n');
    artifactForm.setFieldsValue({
      title: activeTitle || 'AI 问答产物',
      kind,
      sourceText: [recentConversation, attachmentSource, lastAnswer || input]
        .filter(Boolean)
        .join('\n\n'),
      prompt: kind === 'image' ? input : undefined,
    });
    setArtifactModalOpen(true);
  };

  const handleCreateArtifact = async () => {
    const values = await artifactForm.validateFields();
    setArtifactSubmitting(true);
    try {
      await createArtifact({ ...values, threadId });
      antdMessage.success('已提交生成任务');
      setArtifactModalOpen(false);
      setWorkspaceRefreshKey((current) => current + 1);
    } finally {
      setArtifactSubmitting(false);
    }
  };

  const handleCreateShare = async () => {
    if (!selectedArtifact) return;
    const values = await shareForm.validateFields();
    setArtifactSubmitting(true);
    try {
      const result = await createArtifactShare(selectedArtifact.id, values);
      const token = result.data?.token;
      if (!token) throw new Error(result.error || '分享链接创建失败');
      const url = `${window.location.origin}/shared/artifacts/${encodeURIComponent(token)}`;
      await navigator.clipboard.writeText(url);
      antdMessage.success('分享链接已复制');
      setShareModalOpen(false);
    } finally {
      setArtifactSubmitting(false);
    }
  };

  const artifactKindLabel: Record<ArtifactKind, string> = {
    markdown: 'Markdown',
    word: 'Word',
    excel: 'Excel',
    architecture: '架构图',
    image: '图片',
  };

  const handleWorkspaceArtifactsChange = React.useCallback(
    (updatedThreadId: string, latestArtifacts: GeneratedArtifact[]) => {
      if (!updatedThreadId || threadIdRef.current !== updatedThreadId) return;
      const byId = new Map(latestArtifacts.map((artifact) => [artifact.id, artifact]));
      setMessages((current) => {
        let changed = false;
        const next = current.map((message) => {
          if (!message.artifacts?.length) return message;
          let messageChanged = false;
          const nextArtifacts = message.artifacts.map((artifact) => {
            const latest = byId.get(artifact.id);
            if (
              !latest ||
              (latest.status === artifact.status &&
                latest.updatedAt === artifact.updatedAt &&
                latest.errorMessage === artifact.errorMessage &&
                latest.size === artifact.size &&
                latest.filename === artifact.filename &&
                latest.title === artifact.title)
            ) {
              return artifact;
            }
            messageChanged = true;
            changed = true;
            return latest;
          });
          return messageChanged ? { ...message, artifacts: nextArtifacts } : message;
        });
        return changed ? next : current;
      });
    },
    [],
  );

  React.useLayoutEffect(() => {
    const element = chatBodyRef.current;
    if (!element) return;

    const previous = chatLayoutRef.current;
    const previousTail = visibleMessageTailRef.current;
    const tail = messages.at(-1);
    visibleMessageTailRef.current = tail;
    const prependedHistory =
      Boolean(previous.firstMessageId) &&
      messages[0]?.id !== previous.firstMessageId &&
      messages.some((item) => item.id === previous.firstMessageId);

    if (prependedHistory) {
      element.scrollTop = restorePrependScrollOffset({
        previousScrollTop: previous.scrollTop,
        previousScrollHeight: previous.scrollHeight,
        nextScrollHeight: element.scrollHeight,
      });
    } else if (shouldFollowChatRef.current) {
      element.scrollTop = element.scrollHeight;
    } else if (
      previousTail && tail &&
      (tail.id !== previousTail.id || tail.content !== previousTail.content)
    ) {
      setHasUnreadChat(true);
    }

    chatLayoutRef.current = {
      firstMessageId: messages[0]?.id,
      messageCount: messages.length,
      scrollTop: element.scrollTop,
      scrollHeight: element.scrollHeight,
    };
  }, [messages]);

  const handleChatScroll = () => {
    const element = chatBodyRef.current;
    if (!element) return;
    rememberChatScroll(threadIdRef.current, element.scrollTop);
    shouldFollowChatRef.current = isNearScrollBottom(element);
    if (shouldFollowChatRef.current) setHasUnreadChat(false);
    chatLayoutRef.current = {
      firstMessageId: messages[0]?.id,
      messageCount: messages.length,
      scrollTop: element.scrollTop,
      scrollHeight: element.scrollHeight,
    };
  };

  const scrollChatToLatest = () => {
    const element = chatBodyRef.current;
    if (!element) return;
    shouldFollowChatRef.current = true;
    element.scrollTop = element.scrollHeight;
    handleChatScroll();
    setHasUnreadChat(false);
  };

  React.useEffect(() => {
    setHasUnreadChat(false);
  }, [threadId]);

  React.useEffect(() => {
    const element = chatBodyRef.current;
    if (!element) return;
    const followImage = (event: Event) => {
      if (event.target instanceof HTMLImageElement && shouldFollowChatRef.current) {
        element.scrollTop = element.scrollHeight;
      }
    };
    element.addEventListener('load', followImage, true);
    return () => element.removeEventListener('load', followImage, true);
  }, []);

  // 同步 threadId 到 ref，避免闭包过期
  React.useEffect(() => {
    threadIdRef.current = threadId;
  }, [threadId]);

  // 加载会话列表
  const loadConversations = React.useCallback(async () => {
    setSidebarLoading(true);
    try {
      const res = await getConversations();
      setConversations(res.data ?? []);
      setConvPage(1);
    } catch (error) {
      antdMessage.error(
        error instanceof Error ? error.message : '会话列表加载失败，请重试',
      );
    } finally {
      setSidebarLoading(false);
    }
  }, []);

  React.useEffect(() => {
    loadConversations();
  }, [loadConversations]);

  React.useEffect(() => {
    void getQaPlugins()
      .then((result) => {
        const payload: unknown = result?.data;
        const plugins = Array.isArray(payload)
          ? payload
          : payload &&
              typeof payload === 'object' &&
              'data' in payload &&
              Array.isArray(payload.data)
            ? payload.data
            : [];
        setQaPlugins(plugins);
      })
      .catch(() => setQaPlugins([]));
  }, []);

  React.useEffect(() => {
    void getQaRolePresets()
      .then((result) => {
        const catalog = normalizeRolePresetCatalog(result?.data);
        setRoleCatalog(catalog);
        setRolePresetIdState((current) => {
          const active = resolveActiveRolePreset(catalog, current);
          if (active && active.id !== current) {
            writeStoredRolePresetId(active.id);
            return active.id;
          }
          return current;
        });
      })
      .catch(() =>
        setRoleCatalog({
          defaultRolePresetId: 'business-owner',
          roles: [],
        }),
      );
  }, []);

  React.useEffect(() => {
    const availableKeys = new Set(
      availableQaPlugins.map((plugin) => plugin.key),
    );
    setPluginKeys((current) => current.filter((key) => availableKeys.has(key)));
  }, [availableQaPlugins]);

  React.useEffect(() => {
    return () => {
      conversationGenerationRef.current += 1;
      chatRequestIdRef.current += 1;
      abortRef.current?.abort();
      attachmentFilesRef.current.clear();
      ttsRef.current?.close();
      if (audioRef.current) {
        URL.revokeObjectURL(audioRef.current.src);
      }
    };
  }, []);

  const updateMessage = (
    messageId: string,
    updater: (message: ChatMessage) => ChatMessage,
  ) => {
    setMessages((prev) =>
      prev.map((message) =>
        message.id === messageId ? updater(message) : message,
      ),
    );
  };

  const handleNewConversation = () => {
    if (attachmentUploading) return;
    rememberChatScroll(threadIdRef.current, chatBodyRef.current?.scrollTop);
    conversationGenerationRef.current += 1;
    chatRequestIdRef.current += 1;
    cancelRequestedRef.current = null;
    abortRef.current?.abort();
    abortRef.current = null;
    attachmentFilesRef.current.clear();
    ttsRef.current?.close();
    setTtsStatusByMessageId({});
    setMessages([]);
    shouldFollowChatRef.current = true;
    setHasUnreadChat(false);
    chatLayoutRef.current = { messageCount: 0, scrollTop: 0, scrollHeight: 0 };
    setThreadId(undefined);
    threadIdRef.current = undefined;
    switchDraft();
    setAttachments([]);
    setActiveTitle('');
    setLoading(false);
  };

  const handleDeleteConversation = async (targetThreadId: string) => {
    if (!targetThreadId) return false;
    if (targetThreadId === threadIdRef.current && attachmentUploading) {
      antdMessage.error('附件仍在解析，请完成或移除附件后再删除会话');
      return false;
    }
    if (targetThreadId === threadIdRef.current && loading) {
      antdMessage.error('请先停止当前生成，再删除会话');
      return false;
    }

    try {
      const result = await deleteConversation(targetThreadId);
      if (!result.success) throw new Error('删除会话失败，请重试');
      chatScrollPositionsRef.current.delete(targetThreadId);
      removeDraft(targetThreadId);

      setConversations((current) =>
        current.filter((item) => item.threadId !== targetThreadId),
      );
      if (threadIdRef.current === targetThreadId) {
        conversationGenerationRef.current += 1;
        chatRequestIdRef.current += 1;
        cancelRequestedRef.current = null;
        abortRef.current?.abort();
        abortRef.current = null;
        attachmentFilesRef.current.clear();
        ttsRef.current?.close();
        setTtsStatusByMessageId({});
        setMessages([]);
        shouldFollowChatRef.current = true;
        chatLayoutRef.current = {
          messageCount: 0,
          scrollTop: 0,
          scrollHeight: 0,
        };
        setThreadId(undefined);
        threadIdRef.current = undefined;
        switchDraft();
        setAttachments([]);
        setActiveTitle('');
        setLoading(false);
      }
      return true;
    } catch (error) {
      antdMessage.error(
        error instanceof Error ? error.message : '删除会话失败，请重试',
      );
      return false;
    }
  };

  const handleSelectConversation = async (
    item: Pick<ConversationSummary, 'threadId' | 'title'>,
  ) => {
    if (attachmentUploading) return;
    rememberChatScroll(threadIdRef.current, chatBodyRef.current?.scrollTop);
    const targetScrollTop = chatScrollPositionsRef.current.get(item.threadId);
    conversationGenerationRef.current += 1;
    const requestGeneration = conversationGenerationRef.current;
    chatRequestIdRef.current += 1;
    cancelRequestedRef.current = null;
    abortRef.current?.abort();
    abortRef.current = null;
    attachmentFilesRef.current.clear();
    ttsRef.current?.close();
    setTtsStatusByMessageId({});
    setMessages([]);
    shouldFollowChatRef.current = targetScrollTop === undefined;
    chatLayoutRef.current = { messageCount: 0, scrollTop: 0, scrollHeight: 0 };
    setThreadId(item.threadId);
    threadIdRef.current = item.threadId;
    switchDraft(item.threadId);
    setAttachments([]);
    setActiveTitle(item.title);
    setLoading(true);
    try {
      const res = await getConversation(item.threadId);
      if (requestGeneration !== conversationGenerationRef.current) return;
      const detail = res.data;
      if (!detail || detail.threadId !== item.threadId) return;

      setThreadId(detail.threadId);
      threadIdRef.current = detail.threadId;
      setActiveTitle(detail.title);
      try {
        const attachmentResult = await getConversationAttachments(
          detail.threadId,
        );
        if (requestGeneration !== conversationGenerationRef.current) return;
        setAttachments(
          (attachmentResult.data ?? []).map((attachment) => ({
            ...attachment,
            status: 'ready',
          })),
        );
      } catch {
        if (requestGeneration !== conversationGenerationRef.current) return;
        setAttachments([]);
      }

      // 将后端的消息列表转为前端 ChatMessage 格式
      const chatMessages: ChatMessage[] = detail.messages.map((m, i) => {
        const metadata = isRecord(m.metadata) ? m.metadata : {};
        const storedEvents = Array.isArray(metadata.events)
          ? metadata.events.filter(
              (event): event is string => typeof event === 'string',
            )
          : [];
        const events = storedEvents.reduce<EventTraceItem[]>(
          (items, event) => appendEventTrace(items, event),
          [],
        );
        return {
          id: typeof m.id === 'string' && m.id.trim() ? m.id : `${m.role}-${i}`,
          role: m.role === 'human' ? 'user' : 'assistant',
          content: m.content,
          createdAt: m.createdAt
            ? new Date(m.createdAt).toLocaleTimeString('zh-CN', {
                hour: '2-digit',
                minute: '2-digit',
              })
            : '',
          status: 'done' as const,
          route:
            typeof metadata.route === 'string' ? metadata.route : undefined,
          model: isChatModel(metadata.model) ? metadata.model : undefined,
          confidence:
            typeof metadata.confidence === 'number'
              ? metadata.confidence
              : undefined,
          retryCount:
            typeof metadata.retryCount === 'number'
              ? metadata.retryCount
              : undefined,
          retrievalSufficient:
            typeof metadata.retrievalSufficient === 'boolean'
              ? metadata.retrievalSufficient
              : undefined,
          retrievalReason:
            typeof metadata.retrievalReason === 'string'
              ? metadata.retrievalReason
              : undefined,
          references: Array.isArray(metadata.references)
            ? (metadata.references as ReferenceChunk[])
            : undefined,
          runState: isRecord(metadata.runState)
            ? (metadata.runState as RunStateView)
            : undefined,
          events,
        };
      });
      if (requestGeneration !== conversationGenerationRef.current) return;
      setMessages(chatMessages);
      if (targetScrollTop !== undefined) {
        window.requestAnimationFrame(() => {
          const element = chatBodyRef.current;
          if (
            !element ||
            requestGeneration !== conversationGenerationRef.current ||
            threadIdRef.current !== item.threadId
          ) {
            return;
          }
          element.scrollTop = Math.min(targetScrollTop, element.scrollHeight);
          shouldFollowChatRef.current = isNearScrollBottom(element);
          chatLayoutRef.current = {
            firstMessageId: chatMessages[0]?.id,
            messageCount: chatMessages.length,
            scrollTop: element.scrollTop,
            scrollHeight: element.scrollHeight,
          };
        });
      }
    } catch {
      // 加载失败
    } finally {
      if (requestGeneration === conversationGenerationRef.current) {
        setLoading(false);
      }
    }
  };

  const setTtsStatus = (messageId: string, status?: TtsStatus) => {
    setTtsStatusByMessageId((prev) => {
      const next = { ...prev };
      if (status) {
        next[messageId] = status;
      } else {
        delete next[messageId];
      }
      return next;
    });
  };

  const getTtsButtonText = (status?: TtsStatus) => {
    if (status === 'connecting') return '连接中';
    if (status === 'synthesizing') return '合成中';
    if (status === 'playing') return '播放中';
    if (status === 'error') return '重试';
    return '播放';
  };

  const handlePlayTts = async (messageId: string, text: string) => {
    const content = text.trim();
    if (!content) return;

    ttsRef.current?.close();
    setTtsStatusByMessageId({});
    setTtsStatus(messageId, 'connecting');
    const chunks: BlobPart[] = [];
    let ws: WebSocket;
    try {
      ws = await createTtsWebSocket(content.slice(0, 800));
    } catch {
      setTtsStatus(messageId, 'error');
      return;
    }
    ttsRef.current = ws;
    ws.onopen = () => {
      setTtsStatus(messageId, 'synthesizing');
    };
    ws.onmessage = (event) => {
      if (typeof event.data !== 'string') return;
      try {
        const payload = JSON.parse(event.data);
        if (payload.type === 'audio' && typeof payload.data === 'string') {
          const binary = atob(payload.data);
          const bytes = new Uint8Array(binary.length);
          for (let i = 0; i < binary.length; i += 1) {
            bytes[i] = binary.charCodeAt(i);
          }
          chunks.push(bytes);
        }
        if (payload.type === 'end') {
          if (chunks.length === 0) {
            setTtsStatus(messageId, 'error');
            return;
          }
          const blob = new Blob(chunks, { type: 'audio/wav' });
          if (audioRef.current) URL.revokeObjectURL(audioRef.current.src);
          const audio = new Audio(URL.createObjectURL(blob));
          audioRef.current = audio;
          audio.onplay = () => setTtsStatus(messageId, 'playing');
          audio.onended = () => setTtsStatus(messageId);
          audio.onerror = () => setTtsStatus(messageId, 'error');
          void audio.play().catch(() => setTtsStatus(messageId, 'error'));
        }
      } catch {
        // Ignore non-json websocket frames.
      }
    };
    ws.onerror = () => {
      setTtsStatus(messageId, 'error');
    };
    ws.onclose = () => {
      if (ttsRef.current === ws) {
        ttsRef.current = null;
      }
    };
  };

  const handleSend = (queryOverride?: string) => {
    const hasReadyAttachment = attachments.some(
      (item) => item.status === 'ready',
    );
    const query =
      queryOverride?.trim() ||
      input.trim() ||
      (hasReadyAttachment ? '请基于当前会话附件回答。' : '');
    if (!query || loading || attachmentUploading ||
        activeSendRef.current === chatRequestIdRef.current) return;

    chatRequestIdRef.current += 1;
    const requestId = chatRequestIdRef.current;
    activeSendRef.current = requestId;
    const requestGeneration = conversationGenerationRef.current;
    let terminalEvent = false;
    cancelRequestedRef.current = null;
    abortRef.current?.abort();
    abortRef.current = null;
    shouldFollowChatRef.current = true;
    setHasUnreadChat(false);
    if (!activeTitle) {
      setActiveTitle(query);
    }
    setLoading(true);

    const now = new Date().toLocaleTimeString('zh-CN', {
      hour: '2-digit',
      minute: '2-digit',
    });
    let assistantId = `assistant-local-${requestId}`;
    const seenStreamEvents = new Set<string>();
    setMessages((prev) => [
      ...prev,
      {
        id: `user-local-${requestId}`,
        role: 'user',
        content: query,
        createdAt: now,
      },
      {
        id: assistantId,
        role: 'assistant',
        content: '',
        createdAt: now,
        status: 'streaming',
        events: [],
        animate: true,
      },
    ]);

    const remapAssistantMessageId = (nextId: string) => {
      if (!nextId || nextId === assistantId) return;
      const previousId = assistantId;
      assistantId = nextId;
      setMessages((prev) =>
        prev.map((message) =>
          message.id === previousId ? { ...message, id: nextId } : message,
        ),
      );
    };

    const onStreamError = (error: Error) => {
      if (
        requestGeneration !== conversationGenerationRef.current ||
        requestId !== chatRequestIdRef.current ||
        cancelRequestedRef.current === requestId ||
        terminalEvent
      ) {
        return;
      }
      terminalEvent = true;
      updateMessage(assistantId, (message) => ({
        ...message,
        content: message.content || `错误：${error.message}`,
        status: 'error',
        streamingDraft: undefined,
      }));
      setLoading(false);
    };
    const onStreamClose = () => {
      if (
        requestGeneration !== conversationGenerationRef.current ||
        requestId !== chatRequestIdRef.current
      ) {
        return;
      }
      if (abortRef.current) abortRef.current = null;
      activeSendRef.current = null;
      setLoading(false);
      if (cancelRequestedRef.current !== requestId) {
        if (!terminalEvent) {
          terminalEvent = true;
          updateMessage(assistantId, (message) => ({
            ...message,
            content: '连接已断开，可以重新发送问题。',
            streamingDraft: undefined,
            status: 'error',
          }));
        }
        // 流结束后刷新会话列表。
        void loadConversations();
      }
    };

    streamAguiAnswer(
      query,
      mode,
      model,
      (event) => {
        if (
          requestGeneration !== conversationGenerationRef.current ||
          requestId !== chatRequestIdRef.current ||
          cancelRequestedRef.current === requestId ||
          terminalEvent
        ) {
          return;
        }
        const dedupeKey = buildAguiEventDedupeKey(event);
        if (dedupeKey) {
          if (seenStreamEvents.has(dedupeKey)) return;
          seenStreamEvents.add(dedupeKey);
        }
        const serverMessageId =
          typeof event.data?.messageId === 'string'
            ? event.data.messageId.trim()
            : '';
        if (
          serverMessageId &&
          (event.type === 'TEXT_MESSAGE_START' ||
            event.type === 'TEXT_MESSAGE_CONTENT' ||
            event.type === 'TEXT_MESSAGE_END')
        ) {
          remapAssistantMessageId(serverMessageId);
        }
        applyAguiEvent(event, assistantId);
        if (event.type === 'RUN_FINISHED' || event.type === 'RUN_ERROR') {
          terminalEvent = true;
          if (event.type === 'RUN_FINISHED' && queryOverride === undefined) {
            clearSentInput(input);
          }
        }
      },
      onStreamError,
      onStreamClose,
      threadId,
      activeRolePreset?.id ?? rolePresetId,
      pluginKeys,
      attachments
        .filter((item) => item.status === 'ready')
        .map((item) => item.id),
    ).then((controller) => {
      if (
        requestGeneration !== conversationGenerationRef.current ||
        requestId !== chatRequestIdRef.current
      ) {
        controller.abort();
        return;
      }
      if (cancelRequestedRef.current === requestId || activeSendRef.current !== requestId) {
        controller.abort();
        return;
      }
      abortRef.current = controller;
    }).catch((error: unknown) => {
      onStreamError(error instanceof Error ? error : new Error('流式连接未建立'));
      onStreamClose();
    });
  };

  const handleStopGeneration = () => {
    const assistantMessage = [...messages]
      .reverse()
      .find((item) => item.role === 'assistant' && item.status === 'streaming');
    if (!assistantMessage) return;
    cancelRequestedRef.current = chatRequestIdRef.current;
    activeSendRef.current = null;
    // Stop client transport first; AG-UI unsubscribe also cancels the active run.
    abortRef.current?.abort();
    abortRef.current = null;
    const activeThreadId = threadIdRef.current;
    // Explicit backend cancel covers late/reconnect cases after the stream is gone.
    if (activeThreadId) {
      void cancelConversationRun(activeThreadId).catch(() => undefined);
    }
    setMessages((current) =>
      current.map((item) =>
        item.id === assistantMessage.id
          ? {
              ...item,
              content: item.content || '已停止接收，并已请求取消服务端运行。',
              streamingDraft: undefined,
              status: 'cancelled',
            }
          : item,
      ),
    );
    setLoading(false);
  };

  const handleAttachmentFiles = async (files: File[]) => {
    if (!files.length) return;
    if (attachmentUploading) return;
    const acceptedFiles = files.filter((file) => {
      const filename = file.name.toLowerCase();
      if (!QA_ATTACHMENT_ACCEPT.split(',').some((extension) =>
        filename.endsWith(extension))) {
        antdMessage.error(`${file.name} 格式不受支持`);
        return false;
      }
      if (file.size > QA_ATTACHMENT_MAX_BYTES) {
        antdMessage.error(`${file.name} 超过 10 MB，请选择较小的文件`);
        return false;
      }
      return true;
    });
    if (!acceptedFiles.length) return;
    if (attachments.length + acceptedFiles.length > QA_ATTACHMENT_MAX_PER_THREAD) {
      antdMessage.error(`一个会话最多上传 ${QA_ATTACHMENT_MAX_PER_THREAD} 个附件`);
      return;
    }

    let activeThreadId = threadIdRef.current;
    if (!activeThreadId) {
      activeThreadId = window.crypto.randomUUID();
      threadIdRef.current = activeThreadId;
      setThreadId(activeThreadId);
      adoptThread(activeThreadId);
    }

    const requestGeneration = conversationGenerationRef.current;
    setAttachmentUploading(true);
    try {
      for (const file of acceptedFiles) {
        if (requestGeneration !== conversationGenerationRef.current) return;
        const localId = `uploading-${window.crypto.randomUUID()}`;
        attachmentFilesRef.current.set(localId, file);
        setAttachments((current) => [
          ...current,
          {
            id: localId,
            filename: file.name,
            mimeType: file.type,
            size: file.size,
            content: '',
            contentSource: 'parsed-content',
            truncated: false,
            createdAt: new Date().toISOString(),
            status: 'uploading',
          },
        ]);
        try {
          const result = await uploadConversationAttachment(file, activeThreadId);
          if (requestGeneration !== conversationGenerationRef.current) return;
          attachmentFilesRef.current.delete(localId);
          setAttachments((current) =>
            current.map((item) =>
              item.id === localId ? { ...result.data, status: 'ready' } : item,
            ),
          );
          if (result.data.truncated) {
            antdMessage.warning(`${file.name} 内容较长，超出部分未加入会话`);
          }
        } catch (error) {
          if (requestGeneration !== conversationGenerationRef.current) return;
          const errorMessage =
            error instanceof Error ? error.message : `${file.name} 解析失败`;
          setAttachments((current) =>
            current.map((item) =>
              item.id === localId
                ? { ...item, status: 'error', errorMessage }
                : item,
            ),
          );
          antdMessage.error(`${file.name}：${errorMessage}`);
        }
      }
    } finally {
      if (requestGeneration === conversationGenerationRef.current) {
        setAttachmentUploading(false);
      }
    }
  };

  const handleAttachmentSelection = async (
    event: React.ChangeEvent<HTMLInputElement>,
  ) => {
    const files = Array.from(event.target.files ?? []);
    event.target.value = '';
    await handleAttachmentFiles(files);
  };

  const handleRetryAttachment = async (attachment: ConversationAttachment) => {
    if (attachment.status !== 'error' || attachmentUploading) return;
    const file = attachmentFilesRef.current.get(attachment.id);
    const activeThreadId = threadIdRef.current;
    if (!file || !activeThreadId) return;

    const requestGeneration = conversationGenerationRef.current;
    setAttachmentUploading(true);
    setAttachments((current) =>
      current.map((item) =>
        item.id === attachment.id
          ? { ...item, status: 'uploading', errorMessage: undefined }
          : item,
      ),
    );
    try {
      const result = await uploadConversationAttachment(file, activeThreadId);
      if (requestGeneration !== conversationGenerationRef.current) return;
      attachmentFilesRef.current.delete(attachment.id);
      setAttachments((current) =>
        current.map((item) =>
          item.id === attachment.id ? { ...result.data, status: 'ready' } : item,
        ),
      );
      if (result.data.truncated) {
        antdMessage.warning(`${file.name} 内容较长，超出部分未加入会话`);
      }
    } catch (error) {
      if (requestGeneration !== conversationGenerationRef.current) return;
      const errorMessage =
        error instanceof Error ? error.message : `${file.name} 解析失败`;
      setAttachments((current) =>
        current.map((item) =>
          item.id === attachment.id
            ? { ...item, status: 'error', errorMessage }
            : item,
        ),
      );
      antdMessage.error(`${file.name}：${errorMessage}`);
    } finally {
      if (requestGeneration === conversationGenerationRef.current) {
        setAttachmentUploading(false);
      }
    }
  };

  const handleRemoveAttachment = async (attachment: ConversationAttachment) => {
    if (attachment.status === 'uploading') return;
    if (attachment.status === 'ready' && threadIdRef.current) {
      try {
        await deleteConversationAttachment(attachment.id, threadIdRef.current);
      } catch (error) {
        antdMessage.error(
          error instanceof Error ? error.message : '移除附件失败',
        );
        return;
      }
    }
    attachmentFilesRef.current.delete(attachment.id);
    setAttachments((current) =>
      current.filter((item) => item.id !== attachment.id),
    );
  };

  const applyAguiEvent = (event: AguiEvent, messageId: string) => {
    updateMessage(messageId, (message) => ({
      ...message,
      events: appendEventTrace(message.events, event.type),
    }));

    if (event.type === 'RUN_STARTED') {
      // 保存后端返回的 threadId
      const eventThreadId =
        typeof event.data?.threadId === 'string'
          ? event.data.threadId
          : undefined;
      if (eventThreadId) {
        if (!threadIdRef.current) adoptThread(eventThreadId);
        threadIdRef.current = eventThreadId;
        setThreadId(eventThreadId);
      }

      const inputData = event.data?.input;
      if (isRecord(inputData) && typeof inputData.mode === 'string') {
        const route = inputData.mode;
        updateMessage(messageId, (message) => ({
          ...message,
          route,
        }));
      }
      const inputModel = isRecord(inputData) ? inputData.model : undefined;
      if (isChatModel(inputModel)) {
        updateMessage(messageId, (message) => ({
          ...message,
          model: inputModel,
        }));
      }
      if (isRecord(event.data?.runState)) {
        updateMessage(messageId, (message) => ({
          ...message,
          runState: event.data?.runState as RunStateView,
        }));
      }
      return;
    }

    if (event.type === 'TEXT_MESSAGE_CONTENT') {
      const delta =
        typeof event.data?.delta === 'string' ? event.data.delta : '';
      if (delta.length === 0) return;
      // 关键：流式 token 是未通过最终引用门禁的草稿，只累计在隐藏字段。
      // 页面在 RUN_FINISHED 之前不展示它，避免用户先看到草稿再被替换。
      updateMessage(messageId, (message) => ({
        ...message,
        streamingDraft: (message.streamingDraft ?? '') + delta,
      }));
      return;
    }

    if (event.type === 'STATE_DELTA') {
      applyStateDelta(event, messageId);
      return;
    }

    if (event.type === 'CUSTOM') {
      applyCustomEvent(event, messageId);
      return;
    }

    if (event.type === 'RUN_FINISHED') {
      const output = event.data?.output;
      if (isRecord(output)) {
        // 结束事件可能只携带元数据或空 answer；不能覆盖已经通过
        // TEXT_MESSAGE_CONTENT 流式拼接出来的正文。
        const outputAnswer =
          typeof output.answer === 'string' && output.answer.trim()
            ? output.answer
            : undefined;
        updateMessage(messageId, (message) => ({
          ...message,
          content: outputAnswer ?? message.streamingDraft ?? message.content,
          streamingDraft: undefined,
          references: Array.isArray(output.references)
            ? (output.references as ReferenceChunk[])
            : message.references,
          media: mergeMedia(message.media, [
            ...toAnswerMedia(output.images),
            ...toAnswerMedia(output.media),
            ...toAnswerMedia(output.attachments),
          ]),
          artifacts: mergeArtifacts(
            message.artifacts,
            toAnswerArtifacts(output.artifacts),
          ),
          route:
            typeof output.route === 'string' ? output.route : message.route,
          confidence:
            typeof output.confidence === 'number'
              ? output.confidence
              : message.confidence,
          retryCount:
            typeof output.retryCount === 'number'
              ? output.retryCount
              : message.retryCount,
          model: isChatModel(output.model) ? output.model : message.model,
          retrievalSufficient:
            typeof output.retrievalSufficient === 'boolean'
              ? output.retrievalSufficient
              : message.retrievalSufficient,
          retrievalReason:
            typeof output.retrievalReason === 'string'
              ? output.retrievalReason
              : message.retrievalReason,
          runState: isRecord(output.runState)
            ? (output.runState as RunStateView)
            : message.runState,
          runId:
            typeof event.runId === 'string' && event.runId.trim()
              ? event.runId.trim()
              : message.runId,
          queryLogId:
            typeof output.queryLogId === 'string' && output.queryLogId.trim()
              ? output.queryLogId.trim()
              : message.queryLogId,
          status: 'done',
        }));
      } else {
        updateMessage(messageId, (message) => ({
          ...message,
          content: message.streamingDraft ?? message.content,
          streamingDraft: undefined,
          runId:
            typeof event.runId === 'string' && event.runId.trim()
              ? event.runId.trim()
              : message.runId,
          status: 'done',
        }));
      }
      return;
    }

    if (event.type === 'RUN_ERROR') {
      updateMessage(messageId, (message) => ({
        ...message,
        content: `错误：${String(event.data?.message ?? '流式问答失败')}`,
        streamingDraft: undefined,
        status: 'error',
      }));
    }
  };

  const applyStateDelta = (event: AguiEvent, messageId: string) => {
    const delta = event.data?.delta;
    if (!Array.isArray(delta)) return;

    for (const patch of delta) {
      if (!isRecord(patch)) continue;
      const value = patch.value;
      if (patch.path === '/routing' && isRecord(value)) {
        updateMessage(messageId, (message) => ({
          ...message,
          route: typeof value.route === 'string' ? value.route : message.route,
        }));
      }
      if (patch.path === '/sufficiency' && isRecord(value)) {
        updateMessage(messageId, (message) => ({
          ...message,
          retrievalSufficient:
            typeof value.sufficient === 'boolean'
              ? value.sufficient
              : message.retrievalSufficient,
          retrievalReason:
            typeof value.reason === 'string'
              ? value.reason
              : message.retrievalReason,
        }));
      }
    }
  };

  const applyCustomEvent = (event: AguiEvent, messageId: string) => {
    const name = event.data?.name;
    const value = event.data?.value;
    if (name === 'rag.citation') {
      updateMessage(messageId, (message) => ({
        ...message,
        references: Array.isArray(value)
          ? (value as ReferenceChunk[])
          : message.references,
      }));
    }
    if (name === 'rag.reflection' && isRecord(value)) {
      updateMessage(messageId, (message) => ({
        ...message,
        confidence:
          typeof value.confidence === 'number'
            ? value.confidence
            : message.confidence,
        retryCount:
          typeof value.retryCount === 'number'
            ? value.retryCount
            : message.retryCount,
      }));
    }
    if (name === 'rag.answer_replace' && typeof value === 'string') {
      updateMessage(messageId, (message) => ({
        ...message,
        streamingDraft: value,
      }));
    }
    if (name === 'rag.media' || name === 'rag.image' || name === 'rag.images') {
      const media = toAnswerMedia(value);
      if (media.length > 0) {
        updateMessage(messageId, (message) => ({
          ...message,
          media: mergeMedia(message.media, media),
        }));
      }
    }
  };

  const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null;

  const isChatModel = (value: unknown): value is ChatModel =>
    value === 'qwen' || value === 'deepseek' || value === 'zhipu';

  const formatTime = (iso: string) => {
    try {
      return new Date(iso).toLocaleDateString('zh-CN', {
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      });
    } catch {
      return '';
    }
  };

  return {
    PAGE_SIZE,
    activeTitle,
    artifactForm,
    artifactKindLabel,
    artifactModalOpen,
    artifactSubmitting,
    attachmentInputRef,
    attachmentUploading,
    attachments,
    activeRolePreset,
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
    handleNewConversation,
    handlePlayTts,
    handleRemoveAttachment,
    handleRetryAttachment,
    handleSelectConversation,
    handleSend,
    handleStopGeneration,
    handleWorkspaceArtifactsChange,
    hasUnreadChat,
    input,
    loading,
    scrollChatToLatest,
    scopeKey,
    messages,
    mode,
    model,
    modelOptions,
    openArtifactModal,
    pluginKeys,
    roleCatalog,
    rolePresetId,
    selectedArtifact,
    setActiveTitle,
    setArtifactModalOpen,
    setAttachments,
    setBadCaseMessage,
    setBadCaseSubmitting,
    setConvPage,
    setConversations,
    setInput,
    setMessages,
    setModel,
    setPluginKeys,
    setRolePresetId,
    setSelectedArtifact,
    setShareModalOpen,
    setThreadId,
    shareForm,
    shareModalOpen,
    sidebarLoading,
    threadId,
    threadIdRef,
    ttsStatusByMessageId,
    workspaceRefreshKey,
  };
}

export type QaOpsController = ReturnType<typeof useQaOpsController>;
