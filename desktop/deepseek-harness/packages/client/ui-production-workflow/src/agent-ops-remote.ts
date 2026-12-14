import { Context } from '@deepseek-ai/cordis'
import { Remote, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import type {
  CodingTaskRequest,
  CodingTaskReviewRequest,
  CollaborationMessageStreamFrame,
  CollaborationMessageMentionInput,
  JsonValue,
  ProductionArtifactTarget,
  StartProductionWorkflowRequest,
} from './types.ts'
import type { Config } from './agent-ops-config.ts'
import { AgentOpsApiClient } from './agent-ops-api-client.ts'

/** Host-only API bridge. The Admin API token stays in the Harness Host process. */
export class AgentOpsRemoteService extends TypertRemoteService {
  static inject = ['credentials', 'typert', 'profileContext']

  private readonly client: AgentOpsApiClient
  private readonly collaborationClient: AgentOpsApiClient
  private readonly workflowStartTimeoutMs: number

  constructor(ctx: Context, config: Config) {
    super(ctx, 'ragAgentOps')
    const profile = ctx.get('profileContext') as { name?: string; packageManager?: unknown } | undefined
    const developmentAutoLogin = process.env.DSH_DESKTOP_DEV_MODE === '1'
      && profile?.name === 'desktop'
    this.client = new AgentOpsApiClient(ctx, config, fetch, 'admin', developmentAutoLogin)
    this.collaborationClient = new AgentOpsApiClient(ctx, {
      ...config,
      apiBaseUrl: config.collaborationApiBaseUrl ?? 'http://localhost:3000/api/v1',
      accessTokenRef: 'WORKBUDDY_RAG_ACCESS_TOKEN',
      refreshTokenRef: 'WORKBUDDY_RAG_REFRESH_TOKEN',
      developmentUsernameRef: 'WORKBUDDY_RAG_DEV_USERNAME',
      developmentPasswordRef: 'WORKBUDDY_RAG_DEV_PASSWORD',
    }, fetch, 'rag', developmentAutoLogin)
    this.workflowStartTimeoutMs = config.workflowStartTimeoutMs
  }

  @Remote('session')
  session(): Promise<{ configured: boolean }> {
    return this.client.session()
  }

  @Remote('login')
  login(username: string, password: string): Promise<void> {
    return this.client.login(username, password)
  }

  @Remote('logout')
  logout(): Promise<void> {
    return this.client.logout()
  }

  @Remote('collaborationSession')
  collaborationSession(): Promise<{ configured: boolean }> {
    return this.collaborationClient.session()
  }

  @Remote('collaborationLogin')
  collaborationLogin(username: string, password: string): Promise<void> {
    return this.collaborationClient.login(username, password)
  }

  @Remote('collaborationLogout')
  collaborationLogout(): Promise<void> {
    return this.collaborationClient.logout()
  }

  @Remote('collaborationProfile')
  async collaborationProfile(signal: AbortSignal): Promise<{ userId: string }> {
    const profile = await this.collaborationClient.get<{ userId: string }>('auth/profile', signal)
    if (typeof profile.userId !== 'string') throw new Error('E_AGENT_OPS_INVALID_AUTH_RESPONSE')
    return { userId: profile.userId }
  }

  @Remote('collaborationList')
  collaborationList(section: 'groups' | 'projects', cursor: string | null, signal: AbortSignal): Promise<JsonValue> {
    const path = section === 'groups' ? 'groups' : 'projects'
    const query = new URLSearchParams()
    if (cursor) query.set('cursor', cursor)
    return this.collaborationClient.get<JsonValue>(`collaboration/${path}?${query}`, signal)
  }

  @Remote('collaborationSearchResources')
  collaborationSearchResources(section: 'groups' | 'projects', query: string, signal: AbortSignal): Promise<JsonValue> {
    const path = section === 'groups' ? 'groups' : 'projects'
    const search = new URLSearchParams({ q: query, limit: '20' })
    return this.collaborationClient.get<JsonValue>(`collaboration/${path}?${search}`, signal)
  }

  @Remote('collaborationSearchMessages')
  collaborationSearchMessages(query: string, signal: AbortSignal): Promise<JsonValue> {
    const search = new URLSearchParams({ q: query, limit: '10' })
    return this.collaborationClient.get<JsonValue>(`collaboration/search/messages?${search}`, signal)
  }

  @Remote('collaborationSearchTasks')
  collaborationSearchTasks(query: string, cursor: string | null, signal: AbortSignal): Promise<JsonValue> {
    const search = new URLSearchParams({ q: query, limit: '10' })
    if (cursor) search.set('cursor', cursor)
    return this.collaborationClient.get<JsonValue>(`collaboration/search/tasks?${search}`, signal)
  }

  @Remote('collaborationWorkflowList')
  collaborationWorkflowList(signal: AbortSignal): Promise<JsonValue> {
    return this.collaborationClient.get<JsonValue>('workflows/production', signal)
  }

  @Remote('collaborationWorkflowApprovals')
  collaborationWorkflowApprovals(cursor: string | null, signal: AbortSignal): Promise<JsonValue> {
    const query = new URLSearchParams({ limit: '30' })
    if (cursor) query.set('cursor', cursor)
    return this.collaborationClient.get<JsonValue>(`workflows/production/approvals?${query}`, signal)
  }

  @Remote('collaborationCreate')
  collaborationCreate(section: 'groups' | 'projects', name: string, type: string, signal: AbortSignal): Promise<JsonValue> {
    const path = section === 'groups' ? 'groups' : 'projects'
    return this.collaborationClient.post<JsonValue>(`collaboration/${path}`, { name, type }, signal)
  }

  @Remote('collaborationProjectSources')
  collaborationProjectSources(projectId: string, cursor: string | null, signal: AbortSignal): Promise<JsonValue> {
    const search = new URLSearchParams()
    if (cursor) search.set('cursor', cursor)
    return this.collaborationClient.get<JsonValue>(`collaboration/projects/${encodeURIComponent(projectId)}/source-messages?${search}`, signal)
  }

  @Remote('collaborationProjectSource')
  collaborationProjectSource(projectId: string, messageId: string, signal: AbortSignal): Promise<JsonValue> {
    return this.collaborationClient.get<JsonValue>(
      `collaboration/projects/${encodeURIComponent(projectId)}/source-messages/${encodeURIComponent(messageId)}`, signal,
    )
  }

  @Remote('collaborationMessageProject')
  collaborationMessageProject(
    groupId: string,
    messageId: string,
    projectId: string | null,
    name: string,
    type: string,
    signal: AbortSignal,
  ): Promise<JsonValue> {
    const path = `collaboration/groups/${encodeURIComponent(groupId)}/messages/${encodeURIComponent(messageId)}/projects`
    return projectId
      ? this.collaborationClient.put<JsonValue>(`${path}/${encodeURIComponent(projectId)}`, {}, signal)
      : this.collaborationClient.post<JsonValue>(path, { name, type }, signal)
  }

  @Remote('collaborationProjectChoices')
  collaborationProjectChoices(query: string, signal: AbortSignal): Promise<JsonValue> {
    return this.collaborationClient.get<JsonValue>(`collaboration/projects?${new URLSearchParams({ q: query })}`, signal)
  }

  @Remote('collaborationWorkspaceLinks')
  collaborationWorkspaceLinks(
    cursor: string | null,
    projectId: string | null,
    signal?: AbortSignal,
  ): Promise<JsonValue> {
    const query = new URLSearchParams({ limit: '100' })
    if (cursor) query.set('cursor', cursor)
    if (projectId) query.set('projectId', projectId)
    return this.collaborationClient.get<JsonValue>(`collaboration/projects/workspace-links?${query}`, signal)
  }

  @Remote('collaborationLinkWorkspace')
  collaborationLinkWorkspace(projectId: string, workspaceId: string, signal: AbortSignal): Promise<JsonValue> {
    return this.collaborationClient.put<JsonValue>(
      `collaboration/projects/${encodeURIComponent(projectId)}/workspaces/${encodeURIComponent(workspaceId)}`,
      {},
      signal,
    )
  }

  @Remote('collaborationUnlinkWorkspace')
  collaborationUnlinkWorkspace(workspaceId: string, signal: AbortSignal): Promise<JsonValue> {
    return this.collaborationClient.delete<JsonValue>(
      `collaboration/projects/workspace-links/${encodeURIComponent(workspaceId)}`,
      signal,
    )
  }

  @Remote('collaborationMessages')
  collaborationMessages(groupId: string, after: string, signal: AbortSignal): Promise<JsonValue> {
    const query = new URLSearchParams({ after })
    return this.collaborationClient.get<JsonValue>(`collaboration/groups/${encodeURIComponent(groupId)}/messages?${query}`, signal)
  }

  @Remote('collaborationMessagePrefs')
  collaborationMessagePrefs(groupId: string, signal: AbortSignal): Promise<JsonValue> {
    return this.collaborationClient.get<JsonValue>(
      `collaboration/groups/${encodeURIComponent(groupId)}/message-prefs`, signal,
    )
  }

  @Remote('collaborationPatchMessagePrefs')
  collaborationPatchMessagePrefs(
    groupId: string,
    patch: { pinMessageId?: string; unpinMessageId?: string; muted?: boolean; unreadCursor?: string | null },
    signal: AbortSignal,
  ): Promise<JsonValue> {
    return this.collaborationClient.patch<JsonValue>(
      `collaboration/groups/${encodeURIComponent(groupId)}/message-prefs`, patch, signal,
    )
  }

  @Remote({ name: 'collaborationMessageStream', mode: 'stream' })
  async *collaborationMessageStream(
    groupId: string,
    after: string,
    signal: AbortSignal,
  ): AsyncIterable<CollaborationMessageStreamFrame> {
    const path = `collaboration/groups/${encodeURIComponent(groupId)}/messages/stream`
    for await (const event of this.collaborationClient.streamSse(path, { after }, signal)) {
      if (event.type === 'open') {
        yield { type: 'open' }
      } else if (event.type === 'closed') {
        yield { type: 'closed' }
        return
      } else if (event.type === 'messages') {
        yield { type: 'messages', page: JSON.parse(event.data) as JsonValue }
      }
    }
  }

  @Remote('collaborationMessage')
  collaborationMessage(groupId: string, messageId: string, signal: AbortSignal): Promise<JsonValue> {
    const path = `collaboration/groups/${encodeURIComponent(groupId)}/messages/${encodeURIComponent(messageId)}`
    return this.collaborationClient.get<JsonValue>(path, signal)
  }

  @Remote('collaborationAgentResults')
  collaborationAgentResults(groupId: string, messageId: string, signal: AbortSignal): Promise<JsonValue> {
    const path = `collaboration/groups/${encodeURIComponent(groupId)}/messages/${encodeURIComponent(messageId)}/agents`
    return this.collaborationClient.get<JsonValue>(path, signal)
  }

  @Remote('collaborationNotifications')
  collaborationNotifications(cursor: string | null, signal: AbortSignal): Promise<JsonValue> {
    const query = new URLSearchParams({ limit: '12', ...(cursor ? { cursor } : {}) })
    return this.collaborationClient.get<JsonValue>(`collaboration/notifications?${query}`, signal)
  }

  @Remote('collaborationReadNotification')
  collaborationReadNotification(id: string, signal: AbortSignal): Promise<JsonValue> {
    return this.collaborationClient.patch<JsonValue>(`collaboration/notifications/${encodeURIComponent(id)}/read`, {}, signal)
  }

  @Remote('collaborationAttachment')
  collaborationAttachment(groupId: string, operation: 'start' | 'status' | 'part' | 'complete' | 'download',
    id: string | null, index: number | null, body: JsonValue, signal: AbortSignal): Promise<JsonValue> {
    const root = `collaboration/groups/${encodeURIComponent(groupId)}`
    if (operation === 'start') return this.collaborationClient.post<JsonValue>(`${root}/uploads`, body, signal)
    if (!id || !/^[a-f0-9-]{36}$/i.test(id)) throw new Error('Invalid attachment ID')
    if (operation === 'download') return this.collaborationClient.download(`${root}/attachments/${id}`, signal)
    const path = `${root}/uploads/${id}`
    if (operation === 'status') return this.collaborationClient.get<JsonValue>(path, signal)
    if (operation === 'complete') return this.collaborationClient.post<JsonValue>(`${path}/complete`, {}, signal, 120_000)
    if (index !== null && Number.isSafeInteger(index) && index >= 0) {
      return this.collaborationClient.put<JsonValue>(`${path}/parts/${index}`, body, signal)
    }
    throw new Error('Invalid attachment operation')
  }

  @Remote('collaborationSend')
  collaborationSend(
    groupId: string, content: string, idempotencyKey: string,
    mentions: CollaborationMessageMentionInput[], replyToMessageId: string | null,
    projectId: string | null, attachmentRefs: string[], signal: AbortSignal,
  ): Promise<JsonValue> {
    return this.collaborationClient.post<JsonValue>(`collaboration/groups/${encodeURIComponent(groupId)}/messages`, {
      content, idempotencyKey, mentions, attachmentRefs, replyToMessageId: replyToMessageId ?? undefined, projectId: projectId ?? undefined,
    }, signal)
  }

  @Remote('collaborationMembers')
  collaborationMembers(section: 'groups' | 'projects', id: string, signal: AbortSignal): Promise<JsonValue> {
    const path = section === 'groups' ? 'groups' : 'projects'
    return this.collaborationClient.get<JsonValue>(`collaboration/${path}/${encodeURIComponent(id)}/members`, signal)
  }

  @Remote('collaborationDirectory')
  collaborationDirectory(query: string, signal: AbortSignal): Promise<JsonValue> {
    const search = new URLSearchParams({ q: query, limit: '25' })
    return this.collaborationClient.get<JsonValue>(`collaboration/directory?${search}`, signal)
  }

  @Remote('collaborationKnowledgeSearch')
  collaborationKnowledgeSearch(projectId: string, query: string, signal: AbortSignal): Promise<JsonValue> {
    return this.collaborationClient.post<JsonValue>('rag/search', { query, projectId, limit: 8 }, signal)
  }

  @Remote('collaborationProjectDocuments')
  collaborationProjectDocuments(projectId: string, cursor: string | null, signal: AbortSignal): Promise<JsonValue> {
    const search = new URLSearchParams({ limit: '30' })
    if (cursor) search.set('cursor', cursor)
    return this.collaborationClient.get<JsonValue>(
      `collaboration/projects/${encodeURIComponent(projectId)}/documents?${search}`,
      signal,
    )
  }

  @Remote('collaborationKnowledgeSearchProjects')
  collaborationKnowledgeSearchProjects(query: string, cursor: string | null, signal: AbortSignal): Promise<JsonValue> {
    return this.collaborationClient.post<JsonValue>('rag/search/projects', {
      query,
      ...(cursor ? { cursor } : {}),
    }, signal)
  }

  @Remote('collaborationDocument')
  collaborationDocument(projectId: string, docId: string, cursor: string | null, signal: AbortSignal): Promise<JsonValue> {
    const path = `collaboration/projects/${encodeURIComponent(projectId)}/documents/${encodeURIComponent(docId)}/preview`
    const query = cursor === null ? '' : `?cursor=${encodeURIComponent(cursor)}`
    return this.collaborationClient.get<JsonValue>(`${path}${query}`, signal)
  }

  @Remote('collaborationAgentFavorite')
  collaborationAgentFavorite(agentId: string, favorite: boolean, signal: AbortSignal): Promise<JsonValue> {
    return this.collaborationClient.patch<JsonValue>(
      `collaboration/directory/agents/${encodeURIComponent(agentId)}/favorite`,
      { favorite },
      signal,
    )
  }

  @Remote('collaborationSetMember')
  collaborationSetMember(
    section: 'groups' | 'projects', id: string, userId: string, role: 'member' | 'admin' | null, signal: AbortSignal,
  ): Promise<JsonValue> {
    const resource = section === 'groups' ? 'groups' : 'projects'
    const path = `collaboration/${resource}/${encodeURIComponent(id)}/members/${encodeURIComponent(userId)}`
    return role === null ? this.collaborationClient.delete<JsonValue>(path, signal)
      : this.collaborationClient.put<JsonValue>(path, { role }, signal)
  }

  @Remote('collaborationGroupDefault')
  collaborationGroupDefault(groupId: string, signal: AbortSignal): Promise<JsonValue> {
    return this.collaborationClient.get<JsonValue>(`collaboration/groups/${encodeURIComponent(groupId)}/default-project`, signal)
  }

  @Remote('collaborationSetGroupDefault')
  collaborationSetGroupDefault(groupId: string, projectId: string | null, signal: AbortSignal): Promise<JsonValue> {
    return this.collaborationClient.put<JsonValue>(`collaboration/groups/${encodeURIComponent(groupId)}/default-project`, { projectId }, signal)
  }

  @Remote('collaborationGroupProjects')
  collaborationGroupProjects(groupId: string, cursor: string | null, signal: AbortSignal): Promise<JsonValue> {
    const query = new URLSearchParams()
    if (cursor) query.set('cursor', cursor)
    return this.collaborationClient.get<JsonValue>(`collaboration/groups/${encodeURIComponent(groupId)}/projects?${query}`, signal)
  }

  @Remote('collaborationReadProject')
  collaborationReadProject(projectId: string, signal: AbortSignal): Promise<JsonValue> {
    return this.collaborationClient.get<JsonValue>(`collaboration/projects/${encodeURIComponent(projectId)}`, signal)
  }

  @Remote('collaborationProjectGroups')
  collaborationProjectGroups(projectId: string, cursor: string | null, signal: AbortSignal): Promise<JsonValue> {
    const search = new URLSearchParams()
    if (cursor) search.set('cursor', cursor)
    return this.collaborationClient.get<JsonValue>(`collaboration/projects/${encodeURIComponent(projectId)}/groups?${search}`, signal)
  }

  @Remote('collaborationLinkGroup')
  collaborationLinkGroup(projectId: string, groupId: string, signal: AbortSignal): Promise<JsonValue> {
    return this.collaborationClient.put<JsonValue>(
      `collaboration/projects/${encodeURIComponent(projectId)}/groups/${encodeURIComponent(groupId)}`, {}, signal,
    )
  }

  @Remote('collaborationUnlinkGroup')
  collaborationUnlinkGroup(projectId: string, groupId: string, signal: AbortSignal): Promise<JsonValue> {
    return this.collaborationClient.delete<JsonValue>(
      `collaboration/projects/${encodeURIComponent(projectId)}/groups/${encodeURIComponent(groupId)}`, signal,
    )
  }

  @Remote('collaborationProjectResources')
  collaborationProjectResources(projectId: string, cursor: string | null, signal: AbortSignal): Promise<JsonValue> {
    const query = new URLSearchParams()
    if (cursor) query.set('cursor', cursor)
    return this.collaborationClient.get<JsonValue>(
      `collaboration/projects/${encodeURIComponent(projectId)}/resources?${query}`, signal,
    )
  }

  @Remote('collaborationStartWorkflow')
  collaborationStartWorkflow(projectId: string, name: string, brief: string, requestId: string, signal: AbortSignal): Promise<JsonValue> {
    return this.collaborationClient.post<JsonValue>('workflows/production', {
      projectId: name, collaborationProjectId: projectId, brief, requestId,
    }, signal)
  }

  @Remote('collaborationWorkflowApproval')
  collaborationWorkflowApproval(threadId: string, signal: AbortSignal): Promise<JsonValue> {
    return this.collaborationClient.get<JsonValue>(`workflows/production/${encodeURIComponent(threadId)}/approval`, signal)
  }

  @Remote('collaborationWorkflowAction')
  collaborationWorkflowAction(threadId: string, action: 'approved' | 'rejected' | 'cancel', checkpoint: string, feedback: string, signal: AbortSignal): Promise<JsonValue> {
    const operation = action === 'cancel' ? 'cancel' : 'resume'
    const body = action === 'cancel' ? { expectedRunId: checkpoint } : { approval: action, approvalCheckpoint: checkpoint, feedback }
    return this.collaborationClient.post<JsonValue>(`workflows/production/${encodeURIComponent(threadId)}/${operation}`, body, signal)
  }

  @Remote('collaborationLatestWorkflowRun')
  collaborationLatestWorkflowRun(projectId: string, threadId: string, signal: AbortSignal): Promise<JsonValue> {
    return this.collaborationClient.get<JsonValue>(
      `collaboration/projects/${encodeURIComponent(projectId)}/workflows/${encodeURIComponent(threadId)}/latest-run`, signal,
    )
  }

  @Remote('collaborationWorkflowOutputs')
  collaborationWorkflowOutputs(projectId: string, threadId: string, kind: 'task' | 'artifact', cursor: string | null, signal: AbortSignal): Promise<JsonValue> {
    const search = new URLSearchParams()
    if (cursor) search.set('cursor', cursor)
    return this.collaborationClient.get<JsonValue>(
      `collaboration/projects/${encodeURIComponent(projectId)}/workflows/${encodeURIComponent(threadId)}/outputs/${kind}?${search}`, signal,
    )
  }

  @Remote('collaborationArtifactCenter')
  collaborationArtifactCenter(cursor: string | null, signal: AbortSignal): Promise<JsonValue> {
    const search = new URLSearchParams()
    if (cursor) search.set('cursor', cursor)
    return this.collaborationClient.get<JsonValue>(
      `collaboration/projects/artifacts?${search}`, signal,
    )
  }

  @Remote('collaborationSearchArtifacts')
  collaborationSearchArtifacts(query: string, cursor: string | null, signal: AbortSignal): Promise<JsonValue> {
    const search = new URLSearchParams({ q: query, limit: '10' })
    if (cursor) search.set('cursor', cursor)
    return this.collaborationClient.get<JsonValue>(
      `collaboration/projects/artifacts?${search}`, signal,
    )
  }

  @Remote('collaborationVersionProposals')
  collaborationVersionProposals(projectId: string, threadId: string, operation: 'list' | 'detail' | 'propose' | 'decide',
    value: string | null, body: JsonValue, signal: AbortSignal): Promise<JsonValue> {
    const path = `collaboration/projects/${encodeURIComponent(projectId)}/workflows/${encodeURIComponent(threadId)}/version-proposals`
    if (operation === 'list') return this.collaborationClient.get<JsonValue>(value ? `${path}?${new URLSearchParams({ cursor: value })}` : path, signal)
    if (operation === 'propose') return this.collaborationClient.post<JsonValue>(path, body, signal)
    if (!value) throw new Error('Version proposal ID is required')
    const proposal = `${path}/${encodeURIComponent(value)}`
    if (operation === 'detail') return this.collaborationClient.get<JsonValue>(proposal, signal)
    if (operation === 'decide') return this.collaborationClient.post<JsonValue>(`${proposal}/decision`, body, signal)
    throw new Error('Unsupported version proposal operation')
  }

  @Remote('collaborationWorkflowArtifact')
  collaborationWorkflowArtifact(projectId: string, threadId: string, artifactId: string, mode: 'preview' | 'download', signal: AbortSignal): Promise<JsonValue> {
    const path = `collaboration/projects/${encodeURIComponent(projectId)}/workflows/${encodeURIComponent(threadId)}/outputs/artifact/${encodeURIComponent(artifactId)}`
    return mode === 'download'
      ? this.collaborationClient.download(`${path}/download`, signal)
      : this.collaborationClient.get<JsonValue>(path, signal)
  }

  @Remote('collaborationCodingTask')
  collaborationCodingTask(
    projectId: string, threadId: string, operation: 'submit' | 'detail' | 'resume' | 'cancel' | 'review' | 'report' | 'logs' | 'source' | 'delivery' | 'compare',
    taskId: string | null, body: JsonValue, signal: AbortSignal,
  ): Promise<JsonValue> {
    const path = `collaboration/projects/${encodeURIComponent(projectId)}/workflows/${encodeURIComponent(threadId)}/coding-tasks`
    if (operation === 'submit') return this.collaborationClient.post<JsonValue>(path, body, signal)
    if (!taskId) throw new Error('Coding task ID is required')
    const target = `${path}/${encodeURIComponent(taskId)}`
    if (operation === 'detail') return this.collaborationClient.get<JsonValue>(target, signal)
    if (operation === 'compare' && typeof body === 'string')
      return this.collaborationClient.get<JsonValue>(`${target}/changes?${new URLSearchParams({ path: body })}`, signal)
    if (operation === 'review') return this.collaborationClient.post<JsonValue>(`${target}/review`, body, signal)
    if (operation === 'report' || operation === 'logs' || operation === 'source' || operation === 'delivery')
      return this.collaborationClient.download(`${target}/files/${operation}/download`, signal)
    if (operation === 'cancel' || operation === 'resume')
      return this.collaborationClient.post<JsonValue>(`${target}/${operation}`, undefined, signal)
    throw new Error('Unsupported coding task operation')
  }

  @Remote('collaborationSandbox')
  collaborationSandbox(
    projectId: string, threadId: string, operation:
      | 'status' | 'sources' | 'start' | 'resume' | 'commands' | 'commandHistory'
      | 'export' | 'destroy' | 'download'
      | 'devServerStart' | 'devServerStop' | 'previewTicket',
    input: JsonValue, signal: AbortSignal,
  ): Promise<JsonValue> {
    const workflow = `collaboration/projects/${encodeURIComponent(projectId)}/workflows/${encodeURIComponent(threadId)}`
    const path = `${workflow}/sandbox`
    switch (operation) {
      case 'status': return this.collaborationClient.get<JsonValue>(path, signal)
      case 'sources': return this.collaborationClient.get<JsonValue>(
        typeof input === 'string' ? `${path}/sources?${new URLSearchParams({ cursor: input })}` : `${path}/sources`, signal,
      )
      case 'commandHistory': return this.collaborationClient.get<JsonValue>(`${path}/commands/history`, signal)
      case 'start': return this.collaborationClient.post<JsonValue>(path, input, signal)
      case 'resume': return this.collaborationClient.post<JsonValue>(`${path}/resume`, undefined, signal)
      case 'export': return this.collaborationClient.post<JsonValue>(`${path}/export`, undefined, signal)
      case 'devServerStart': return this.collaborationClient.post<JsonValue>(`${path}/dev-server/start`, input, signal)
      case 'devServerStop': return this.collaborationClient.post<JsonValue>(`${path}/dev-server/stop`, undefined, signal)
      case 'previewTicket': return this.collaborationClient.post<JsonValue>(`${path}/preview-ticket`, input, signal)
      case 'commands':
      case 'destroy':
        return this.collaborationClient.post<JsonValue>(`${path}/${operation}`, input, signal)
      case 'download': {
        if (typeof input !== 'string' || !input) throw new Error('Sandbox artifact ID is required')
        return this.collaborationClient.download(`${workflow}/outputs/artifact/${encodeURIComponent(input)}/download`, signal)
      }
      default: throw new Error('Unsupported Sandbox operation')
    }
  }

  @Remote('collaborationWorkflowFollowups')
  collaborationWorkflowFollowups(
    projectId: string, threadId: string, operation: 'list' | 'propose' | 'decide',
    reference: string | null, input: JsonValue, signal: AbortSignal,
  ): Promise<JsonValue> {
    const path = `collaboration/projects/${encodeURIComponent(projectId)}/workflows/${encodeURIComponent(threadId)}/followups`
    if (reference !== null && !/^[a-f0-9]{64}$/.test(reference)) throw new Error('Invalid follow-up reference')
    switch (operation) {
      case 'list': return this.collaborationClient.get<JsonValue>(
        reference ? `${path}?${new URLSearchParams({ cursor: reference })}` : path, signal,
      )
      case 'propose': return this.collaborationClient.post<JsonValue>(path, input, signal)
      case 'decide':
        if (!reference) throw new Error('Follow-up plan ID is required')
        return this.collaborationClient.post<JsonValue>(`${path}/${reference}/decision`, input, signal)
      default: throw new Error('Unsupported follow-up operation')
    }
  }

  /** Project-scoped commerce requests. A sale changes only after a separate approval. */
  @Remote('collaborationEcommerce')
  collaborationEcommerce(
    projectId: string, operation: 'profile' | 'shops' | 'reports' | 'ask' | 'sources' | 'metrics' | 'salesApprovals' | 'saleApproval' | 'proposeSale' | 'decideSale' | 'publishSaleReceipt' | 'publishMetrics',
    input: JsonValue, signal: AbortSignal,
  ): Promise<JsonValue> {
    const path = `collaboration/projects/${encodeURIComponent(projectId)}/ecommerce`
    switch (operation) {
      case 'profile':
      case 'shops': return this.collaborationClient.get<JsonValue>(`${path}/${operation}`, signal)
      case 'reports':
      case 'metrics':
      case 'ask':
      case 'sources': return this.collaborationClient.post<JsonValue>(`${path}/${operation}`, input, signal)
      case 'publishMetrics': return this.collaborationClient.post<JsonValue>(`${path}/metrics/publish`, input, signal)
      case 'salesApprovals': return this.collaborationClient.get<JsonValue>(`${path}/sales/approvals`, signal)
      case 'saleApproval': {
        if (typeof input !== 'string' || !/^[a-f0-9]{64}$/.test(input)) throw new Error('Invalid sales approval')
        return this.collaborationClient.get<JsonValue>(`${path}/sales/approvals/${input}`, signal)
      }
      case 'proposeSale': return this.collaborationClient.post<JsonValue>(`${path}/sales/approvals/from-text`, input, signal)
      case 'publishSaleReceipt': {
        if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Invalid sales receipt')
        const { id, groupId } = input
        if (typeof id !== 'string' || !/^[a-f0-9]{64}$/.test(id) || typeof groupId !== 'string' || !groupId.trim()) {
          throw new Error('Invalid sales receipt')
        }
        return this.collaborationClient.post<JsonValue>(`${path}/sales/approvals/${id}/publish-receipt`, { groupId }, signal)
      }
      case 'decideSale': {
        if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Invalid sales approval')
        const { id, decision, planHash } = input
        if (typeof id !== 'string' || !/^[a-f0-9]{64}$/.test(id)
          || (decision !== 'approve' && decision !== 'reject')
          || typeof planHash !== 'string' || !/^[a-f0-9]{64}$/.test(planHash)) throw new Error('Invalid sales approval')
        return this.collaborationClient.post<JsonValue>(`${path}/sales/approvals/${id}/decision`, { decision, planHash }, signal)
      }
      default: throw new Error('Unsupported e-commerce operation')
    }
  }

  /** Runs an authorized analytics question and reads its recorded results. */
  @Remote('collaborationAnalytics')
  collaborationAnalytics(
    projectId: string,
    operation: 'profile' | 'query' | 'receipt' | 'reportDownload' | 'sqlPreview' | 'sqlExecute' | 'subscriptions' | 'createSubscription' | 'setSubscription',
    input: JsonValue, signal: AbortSignal,
  ): Promise<JsonValue> {
    const path = `collaboration/projects/${encodeURIComponent(projectId)}/analytics`
    switch (operation) {
      case 'profile': return this.collaborationClient.get<JsonValue>(`${path}/profile`, signal)
      case 'subscriptions': return this.collaborationClient.get<JsonValue>(`${path}/subscriptions`, signal)
      case 'createSubscription': {
        if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Invalid analytics subscription')
        const { requestId, name, sourceId, metricId, freshnessMetricId, timezone, hour, minute, weekday,
          windowDays, maxDelayHours, threshold, groupId } = input
        return this.collaborationClient.post<JsonValue>(`${path}/subscriptions`, {
          requestId, name, sourceId, metricId, freshnessMetricId, timezone, hour, minute, weekday,
          windowDays, maxDelayHours, threshold, groupId,
        }, signal)
      }
      case 'setSubscription': {
        if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Invalid analytics subscription')
        const { id, enabled } = input
        if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(id) || typeof enabled !== 'boolean') {
          throw new Error('Invalid analytics subscription')
        }
        return this.collaborationClient.patch<JsonValue>(`${path}/subscriptions/${id}`, { enabled }, signal)
      }
      case 'query': {
        if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Invalid analytics query')
        const { question, sourceId, metric, dimensions, grain, from, to, maxRows } = input
        return this.collaborationClient.post<JsonValue>(`${path}/queries`, {
          question, sourceId, metric, dimensions, grain, from, to, maxRows,
        }, signal, 40_000)
      }
      case 'sqlPreview':
      case 'sqlExecute': {
        if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Invalid analytics SQL request')
        const { sourceId, sql, maxRows, ticket } = input
        if (typeof sourceId !== 'string' || !sourceId.trim() || sourceId.length > 64 || typeof sql !== 'string' || !sql.trim() ||
            Buffer.byteLength(sql.trim()) > 16_384 ||
            typeof maxRows !== 'number' || !Number.isInteger(maxRows) || maxRows < 1 || maxRows > 100) {
          throw new Error('Invalid analytics SQL request')
        }
        if (operation === 'sqlPreview') {
          return this.collaborationClient.post<JsonValue>(`${path}/sql/preview`, { sourceId, sql, maxRows }, signal, 40_000)
        }
        if (typeof ticket !== 'string' || !ticket) throw new Error('An analytics SQL preview ticket is required')
        return this.collaborationClient.post<JsonValue>(`${path}/sql/execute`, { sourceId, sql, maxRows, ticket }, signal, 40_000)
      }
      case 'receipt': {
        if (typeof input !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(input)) throw new Error('Invalid analytics run ID')
        return this.collaborationClient.get<JsonValue>(`${path}/queries/${input}`, signal)
      }
      case 'reportDownload': {
        if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Invalid analytics report')
        const { runId, format, resultIndex } = input
        if (typeof runId !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(runId) || (format !== 'md' && format !== 'csv' && format !== 'xlsx')) {
          throw new Error('Invalid analytics report')
        }
        const query = new URLSearchParams({ format })
        if (format === 'csv') {
          if (typeof resultIndex !== 'number' || !Number.isInteger(resultIndex) || resultIndex < 0 || resultIndex > 3) {
            throw new Error('Invalid analytics result index')
          }
          query.set('result', String(resultIndex))
        }
        return this.collaborationClient.download(`${path}/queries/${runId}/report/download?${query}`, signal)
      }
      default: throw new Error('Unsupported analytics operation')
    }
  }

  @Remote('collaborationOperations')
  collaborationOperations(
    projectId: string,
    operation: 'profile' | 'run' | 'receipt' | 'evidence' | 'shareEvidence' | 'sharedAlert' | 'task'
      | 'runbooks' | 'runbookPlans' | 'createRunbookPlan' | 'decideRunbookPlan'
      | 'runbookRecovery' | 'recordRunbookRecovery' | 'exactRecoveryReport'
      | 'incidents' | 'takeOverIncident',
    input: JsonValue, signal: AbortSignal,
  ): Promise<JsonValue> {
    const path = `collaboration/projects/${encodeURIComponent(projectId)}/operations`
    switch (operation) {
      case 'profile':
        return this.collaborationClient.get<JsonValue>(`${path}/profile`, signal)
      case 'run': {
        if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Invalid diagnostics request')
        const { sourceId, from, to, traceId, metric, logLevel } = input
        return this.collaborationClient.post<JsonValue>(`${path}/diagnostics`, { sourceId, from, to, traceId, metric, logLevel }, signal, 30_000)
      }
      case 'task':
      case 'receipt':
        if (typeof input !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(input)) throw new Error('Invalid diagnostic run ID')
        return this.collaborationClient.get<JsonValue>(`${path}/${operation === 'task' ? 'tasks' : 'diagnostics'}/${input}`, signal)
      case 'evidence':
      case 'shareEvidence': {
        if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Invalid evidence reference')
        const { runId, evidenceId, groupId } = input
        if (typeof runId !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(runId)
          || typeof evidenceId !== 'string' || !/^[a-f0-9]{64}$/.test(evidenceId)) throw new Error('Invalid evidence reference')
        const endpoint = `${path}/diagnostics/${runId}/evidence/${evidenceId}`
        if (operation === 'evidence') return this.collaborationClient.get<JsonValue>(endpoint, signal)
        if (typeof groupId !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(groupId)) throw new Error('Invalid workgroup ID')
        return this.collaborationClient.post<JsonValue>(`${endpoint}/share`, { groupId }, signal)
      }
      case 'sharedAlert': {
        if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Invalid shared alert')
        const { shareId, groupId } = input
        if (typeof shareId !== 'string' || !/^[a-f0-9]{64}$/.test(shareId)
          || typeof groupId !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(groupId)) throw new Error('Invalid shared alert')
        return this.collaborationClient.get<JsonValue>(`${path}/shared-alerts/${shareId}?${new URLSearchParams({ groupId })}`, signal)
      }
      case 'runbooks':
        return this.collaborationClient.get<JsonValue>(`${path}/runbooks`, signal)
      case 'runbookPlans':
        return this.collaborationClient.get<JsonValue>(`${path}/runbooks/plans`, signal)
      case 'createRunbookPlan': {
        if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Invalid Runbook plan request')
        const { requestId, runbookId, value, diagnosticRunId } = input
        return this.collaborationClient.post<JsonValue>(`${path}/runbooks/plans`, { requestId, runbookId, value, diagnosticRunId }, signal, 30_000)
      }
      case 'decideRunbookPlan': {
        if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Invalid Runbook decision')
        const { id, decision, planHash, reason } = input
        if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(id) || typeof planHash !== 'string' || !/^[a-f0-9]{64}$/.test(planHash)
          || (decision !== 'approve' && decision !== 'reject')) throw new Error('Invalid Runbook decision')
        return this.collaborationClient.patch<JsonValue>(`${path}/runbooks/plans/${id}/decision`, { decision, planHash, reason }, signal, 30_000)
      }
      case 'runbookRecovery':
      case 'recordRunbookRecovery': {
        if (typeof input !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(input)) throw new Error('Invalid Runbook plan ID')
        const endpoint = `${path}/runbooks/plans/${input}/recovery`
        if (operation === 'runbookRecovery') return this.collaborationClient.get<JsonValue>(endpoint, signal)
        return this.collaborationClient.post<JsonValue>(endpoint, {}, signal, 30_000)
      }
      case 'exactRecoveryReport': {
        if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Invalid recovery report reference')
        const { planId, reportId } = input
        if (typeof planId !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(planId)
          || typeof reportId !== 'string' || !/^[a-f0-9]{64}$/.test(reportId)) throw new Error('Invalid recovery report reference')
        return this.collaborationClient.get<JsonValue>(`${path}/runbooks/plans/${planId}/recovery/${reportId}`, signal)
      }
      case 'incidents':
        return this.collaborationClient.get<JsonValue>(`${path}/incidents`, signal)
      case 'takeOverIncident':
        if (typeof input !== 'string' || !/^[a-f0-9]{64}$/.test(input)) throw new Error('Invalid operations incident ID')
        return this.collaborationClient.post<JsonValue>(`${path}/incidents/${input}/takeover`, {}, signal)
      default: throw new Error('Unsupported operations action')
    }
  }

  @Remote('collaborationResourceLocation')
  collaborationResourceLocation(projectId: string, type: string, resourceId: string, signal: AbortSignal): Promise<JsonValue> {
    return this.collaborationClient.get<JsonValue>(
      `collaboration/projects/${encodeURIComponent(projectId)}/resources/${encodeURIComponent(type)}/${encodeURIComponent(resourceId)}/location`, signal,
    )
  }

  @Remote('collaborationResourceCandidates')
  collaborationResourceCandidates(
    projectId: string, type: 'thread' | 'task' | 'run' | 'workflow' | 'artifact' | 'approval' | 'verification' | 'data_source', q: string,
    cursor: string | null, signal: AbortSignal,
  ): Promise<JsonValue> {
    const query = new URLSearchParams({ type, q, limit: '25' })
    if (cursor) query.set('cursor', cursor)
    return this.collaborationClient.get<JsonValue>(
      `collaboration/projects/${encodeURIComponent(projectId)}/resource-candidates?${query}`, signal,
    )
  }

  @Remote('collaborationSetResource')
  collaborationSetResource(
    projectId: string, type: 'thread' | 'task' | 'run' | 'workflow' | 'artifact' | 'approval' | 'verification' | 'data_source', id: string, unlink: boolean, signal: AbortSignal,
  ): Promise<JsonValue> {
    if (!['thread', 'task', 'run', 'workflow', 'artifact', 'approval', 'verification', 'data_source'].includes(type)) throw new Error('E_COLLABORATION_RESOURCE_TYPE')
    const path = `collaboration/projects/${encodeURIComponent(projectId)}/resources/${encodeURIComponent(type)}/${encodeURIComponent(id)}`
    return unlink ? this.collaborationClient.delete<JsonValue>(path, signal)
      : this.collaborationClient.put<JsonValue>(path, {}, signal)
  }

  @Remote('workflows')
  workflows(signal: AbortSignal): Promise<JsonValue> {
    return this.client.get<JsonValue>('admin/agent-ops/workflows', signal)
  }

  /** Starts a workflow from the desktop task center. */
  @Remote('startWorkflow')
  startWorkflow(request: StartProductionWorkflowRequest, signal: AbortSignal): Promise<JsonValue> {
    return this.client.post<JsonValue>(
      'admin/agent-ops/workflows',
      { ...request, requestId: request.requestId ?? globalThis.crypto.randomUUID() },
      signal,
      this.workflowStartTimeoutMs,
    )
  }

  @Remote('workflow')
  workflow(threadId: string, signal: AbortSignal): Promise<JsonValue> {
    return this.client.get<JsonValue>(`admin/agent-ops/workflows/${encodeURIComponent(threadId)}`, signal)
  }

  @Remote('artifacts')
  artifacts(threadId: string, signal: AbortSignal): Promise<JsonValue> {
    return this.client.get<JsonValue>(`admin/agent-ops/workflows/${encodeURIComponent(threadId)}/artifacts`, signal)
  }

  /** Generates a persisted project ZIP for a Coding or QA task. */
  @Remote('generateArtifact')
  generateArtifact(threadId: string, target: ProductionArtifactTarget, signal: AbortSignal): Promise<JsonValue> {
    return this.client.post<JsonValue>(
      `admin/agent-ops/workflows/${encodeURIComponent(threadId)}/artifacts/generate`,
      { targets: [target] },
      signal,
    )
  }

  @Remote('tasks')
  tasks(
    threadId: string | undefined,
    cursor: string | undefined,
    searchTerm: string | undefined,
    signal: AbortSignal,
  ): Promise<JsonValue> {
    const params = new URLSearchParams()
    if (threadId) params.set('threadId', threadId)
    if (cursor) params.set('cursor', cursor)
    if (searchTerm) params.set('q', searchTerm)
    const search = params.toString()
    const query = search.length > 0 ? `?${search}` : ''
    return this.client.get<JsonValue>(`admin/agent-ops/tasks${query}`, signal)
  }

  @Remote('runtimeEvents')
  runtimeEvents(threadId: string, runId: string | undefined, signal: AbortSignal): Promise<JsonValue> {
    const query = new URLSearchParams({ threadId })
    if (runId) query.set('runId', runId)
    return this.client.get<JsonValue>(`admin/agent-ops/runtime-events?${query}`, signal)
  }

  @Remote('submitCodingTask')
  submitCodingTask(request: CodingTaskRequest, signal: AbortSignal): Promise<JsonValue> {
    const { threadId, ...body } = request
    return this.client.post<JsonValue>(
      `admin/agent-ops/workflows/${encodeURIComponent(threadId)}/workspace/coding-tasks`,
      { ...body, requestId: body.requestId ?? globalThis.crypto.randomUUID() },
      signal,
    )
  }

  @Remote('codingTask')
  codingTask(threadId: string, taskId: string, signal: AbortSignal): Promise<JsonValue> {
    return this.client.get<JsonValue>(
      `admin/agent-ops/workflows/${encodeURIComponent(threadId)}/workspace/coding-tasks/${encodeURIComponent(taskId)}`,
      signal,
    )
  }

  @Remote('cancelCodingTask')
  cancelCodingTask(threadId: string, taskId: string, reason: string | undefined, signal: AbortSignal): Promise<JsonValue> {
    return this.client.post<JsonValue>(
      `admin/agent-ops/workflows/${encodeURIComponent(threadId)}/workspace/coding-tasks/${encodeURIComponent(taskId)}/cancel`,
      { reason }, signal,
    )
  }

  @Remote('resumeCodingTask')
  resumeCodingTask(threadId: string, taskId: string, signal: AbortSignal): Promise<JsonValue> {
    return this.client.post<JsonValue>(
      `admin/agent-ops/workflows/${encodeURIComponent(threadId)}/workspace/coding-tasks/${encodeURIComponent(taskId)}/resume`,
      {}, signal,
    )
  }

  @Remote('reviewCodingTask')
  reviewCodingTask(request: CodingTaskReviewRequest, signal: AbortSignal): Promise<JsonValue> {
    const { threadId, taskId, ...body } = request
    return this.client.post<JsonValue>(
      `admin/agent-ops/workflows/${encodeURIComponent(threadId)}/workspace/coding-tasks/${encodeURIComponent(taskId)}/review`,
      { ...body, reviewId: body.reviewId ?? globalThis.crypto.randomUUID() },
      signal,
    )
  }
}
