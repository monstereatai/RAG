import { ReloadOutlined } from '@ant-design/icons';
import {
  Alert,
  Button,
  Input,
  Modal,
  message,
  Popconfirm,
  Select,
  Space,
  Switch,
  Table,
  Tag,
  Typography,
} from 'antd';
import React from 'react';
import { agentOpsNav, ModulePage } from '@/components/AdminShell';
import {
  createEnterpriseAgent,
  type EnterpriseAgentListItem,
  type EnterpriseAgentProjectBinding,
  type EnterpriseAgentVersion,
  listEnterpriseAgentProjectBindings,
  listEnterpriseAgents,
  listEnterpriseAgentVersions,
  publishEnterpriseAgent,
  rollbackEnterpriseAgentVersion,
  setEnterpriseAgentEnabled,
  setEnterpriseAgentProjectBinding,
} from './service';
import AgentUserAccessModal from './AgentUserAccessModal';

interface VersionDraft {
  promptRef: string;
  modelRef: string;
  runtimeRef: string;
  skillRefs: string;
  knowledgeBaseRefs: string;
  toolRefs: string;
  approvalPolicyRef: string;
  budgetPolicyRef: string;
  evalSuiteRef: string;
}

interface EnterpriseAgentCreateDraft {
  agentId: string;
  roleFamily: string;
  jobTitle: string;
  displayName: string;
  aliases: string;
  visibility: 'tenant' | 'private';
}

const EMPTY_CREATE_DRAFT: EnterpriseAgentCreateDraft = {
  agentId: '',
  roleFamily: 'generic',
  jobTitle: '',
  displayName: '',
  aliases: '',
  visibility: 'tenant',
};

function draftFrom(version: EnterpriseAgentVersion | null): VersionDraft {
  return {
    promptRef: version?.promptRef ?? '',
    modelRef: version?.modelRef ?? '',
    runtimeRef: version?.runtimeRef ?? '',
    skillRefs: (version?.skillRefs ?? []).join('\n'),
    knowledgeBaseRefs: (version?.knowledgeBaseRefs ?? []).join('\n'),
    toolRefs: (version?.toolRefs ?? []).join('\n'),
    approvalPolicyRef: version?.approvalPolicyRef ?? '',
    budgetPolicyRef: version?.budgetPolicyRef ?? '',
    evalSuiteRef: version?.evalSuiteRef ?? '',
  };
}

function parseReferences(value: string): string[] {
  return value
    .split(/[\n,，]/)
    .map((reference) => reference.trim())
    .filter(Boolean);
}

const VERSION_FIELDS = [
  ['promptRef', 'Prompt'],
  ['modelRef', '模型'],
  ['runtimeRef', 'Runtime'],
  ['skillRefs', 'Skills'],
  ['knowledgeBaseRefs', '知识库'],
  ['toolRefs', 'Tools'],
  ['approvalPolicyRef', '审批策略'],
  ['budgetPolicyRef', '预算策略'],
  ['evalSuiteRef', '评测集'],
] as const;

function versionDiffRows(
  older: EnterpriseAgentVersion,
  newer: EnterpriseAgentVersion,
) {
  return VERSION_FIELDS.flatMap(([field, label]) => {
    const before = older[field];
    const after = newer[field];
    const beforeValue = Array.isArray(before)
      ? before.join('\n')
      : (before ?? '');
    const afterValue = Array.isArray(after) ? after.join('\n') : (after ?? '');
    return beforeValue === afterValue
      ? []
      : [
          {
            field,
            label,
            before: beforeValue || '—',
            after: afterValue || '—',
          },
        ];
  });
}

const DigitalEmployeesPage: React.FC = () => {
  const [loading, setLoading] = React.useState(false);
  const [query, setQuery] = React.useState('');
  const [tenantId, setTenantId] = React.useState('legacy');
  const [tenantInput, setTenantInput] = React.useState('legacy');
  const [storage, setStorage] = React.useState('unknown');
  const [persistence, setPersistence] = React.useState('unknown');
  const [items, setItems] = React.useState<EnterpriseAgentListItem[]>([]);
  const [createAgentOpen, setCreateAgentOpen] = React.useState(false);
  const [createAgentDraft, setCreateAgentDraft] =
    React.useState(EMPTY_CREATE_DRAFT);
  const [creatingAgent, setCreatingAgent] = React.useState(false);
  const [editorAgent, setEditorAgent] =
    React.useState<EnterpriseAgentListItem | null>(null);
  const [draft, setDraft] = React.useState<VersionDraft>(() => draftFrom(null));
  const [publishing, setPublishing] = React.useState(false);
  const [historyAgent, setHistoryAgent] =
    React.useState<EnterpriseAgentListItem | null>(null);
  const [history, setHistory] = React.useState<EnterpriseAgentVersion[]>([]);
  const [historyLoading, setHistoryLoading] = React.useState(false);
  const [projectBindingAgent, setProjectBindingAgent] =
    React.useState<EnterpriseAgentListItem | null>(null);
  const [accessAgent, setAccessAgent] =
    React.useState<EnterpriseAgentListItem | null>(null);
  const [projectBindings, setProjectBindings] = React.useState<
    EnterpriseAgentProjectBinding[]
  >([]);
  const [projectBindingsLoading, setProjectBindingsLoading] =
    React.useState(false);
  const [mutatingProjectId, setMutatingProjectId] = React.useState<
    string | null
  >(null);
  const [rollingBackVersion, setRollingBackVersion] = React.useState<
    number | null
  >(null);
  const [mutatingAgentId, setMutatingAgentId] = React.useState<string | null>(
    null,
  );
  const loadGeneration = React.useRef(0);
  const historyGeneration = React.useRef(0);
  const projectBindingGeneration = React.useRef(0);
  const lastRequestedTenant = React.useRef('legacy');

  const load = React.useCallback(
    async (q?: string, scopeTenant = tenantId) => {
      const generation = ++loadGeneration.current;
      if (lastRequestedTenant.current !== scopeTenant) {
        lastRequestedTenant.current = scopeTenant;
        setItems([]);
      }
      setLoading(true);
      try {
        const result = await listEnterpriseAgents({
          q: q?.trim() || undefined,
          tenantId: scopeTenant,
        });
        if (generation !== loadGeneration.current) return;
        setItems(result.items ?? []);
        setStorage(result.storage ?? 'unknown');
        setPersistence(result.persistence ?? 'unknown');
      } catch (error) {
        if (generation === loadGeneration.current) {
          message.error(
            error instanceof Error ? error.message : '数字员工列表加载失败',
          );
        }
      } finally {
        if (generation === loadGeneration.current) setLoading(false);
      }
    },
    [tenantId],
  );

  const loadHistory = React.useCallback(
    async (agentId: string, scopeTenant: string) => {
      const generation = ++historyGeneration.current;
      setHistoryLoading(true);
      try {
        const result = await listEnterpriseAgentVersions(agentId, {
          tenantId: scopeTenant,
          limit: 100,
        });
        if (generation === historyGeneration.current)
          setHistory(result.items ?? []);
      } catch (error) {
        if (generation === historyGeneration.current) {
          message.error(
            error instanceof Error ? error.message : '版本历史加载失败',
          );
        }
      } finally {
        if (generation === historyGeneration.current) setHistoryLoading(false);
      }
    },
    [],
  );

  const loadProjectBindings = React.useCallback(
    async (agentId: string, scopeTenant: string) => {
      const generation = ++projectBindingGeneration.current;
      setProjectBindingsLoading(true);
      try {
        const result = await listEnterpriseAgentProjectBindings(
          agentId,
          scopeTenant,
        );
        if (generation === projectBindingGeneration.current)
          setProjectBindings(result.items ?? []);
      } catch (error) {
        if (generation === projectBindingGeneration.current) {
          message.error(
            error instanceof Error ? error.message : '项目绑定加载失败',
          );
        }
      } finally {
        if (generation === projectBindingGeneration.current)
          setProjectBindingsLoading(false);
      }
    },
    [],
  );

  React.useEffect(() => {
    void load(undefined, tenantId);
    return () => {
      loadGeneration.current += 1;
    };
  }, [load, tenantId]);

  React.useEffect(() => {
    projectBindingGeneration.current += 1;
    setProjectBindingAgent(null);
    setProjectBindings([]);
    setCreateAgentOpen(false);
    setCreateAgentDraft(EMPTY_CREATE_DRAFT);
  }, [tenantId]);

  React.useEffect(
    () => () => {
      projectBindingGeneration.current += 1;
      historyGeneration.current += 1;
    },
    [],
  );

  const handleToggle = async (
    row: EnterpriseAgentListItem,
    enabled: boolean,
  ) => {
    if (mutatingAgentId !== null) return;
    setMutatingAgentId(row.definition.agentId);
    try {
      await setEnterpriseAgentEnabled(
        row.definition.agentId,
        enabled,
        tenantId,
      );
      message.success(enabled ? '已启用' : '已禁用，新调度将被拒绝');
      await load(query, tenantId);
    } catch (error) {
      message.error(error instanceof Error ? error.message : '启停失败');
    } finally {
      setMutatingAgentId(null);
    }
  };

  const handleCreateAgent = async () => {
    if (creatingAgent) return;
    setCreatingAgent(true);
    try {
      await createEnterpriseAgent(
        {
          agentId: createAgentDraft.agentId.trim(),
          roleFamily: createAgentDraft.roleFamily,
          jobTitle: createAgentDraft.jobTitle.trim(),
          displayName: createAgentDraft.displayName.trim(),
          aliases: parseReferences(createAgentDraft.aliases),
          visibility: createAgentDraft.visibility,
        },
        tenantId,
      );
      message.success(
        '已创建并停用数字员工；配置并绑定后可启用，运行仍依赖 DSH Runtime 映射',
      );
      setCreateAgentOpen(false);
      setCreateAgentDraft(EMPTY_CREATE_DRAFT);
      await load(query, tenantId);
    } catch (error) {
      message.error(
        error instanceof Error ? error.message : '创建数字员工失败',
      );
    } finally {
      setCreatingAgent(false);
    }
  };

  const openEditor = (row: EnterpriseAgentListItem) => {
    setEditorAgent(row);
    setDraft(draftFrom(row.version));
  };

  const handlePublish = async () => {
    if (!editorAgent || publishing) return;
    setPublishing(true);
    try {
      await publishEnterpriseAgent(
        editorAgent.definition.agentId,
        {
          promptRef: draft.promptRef.trim() || undefined,
          modelRef: draft.modelRef.trim() || undefined,
          runtimeRef: draft.runtimeRef.trim() || undefined,
          skillRefs: parseReferences(draft.skillRefs),
          knowledgeBaseRefs: parseReferences(draft.knowledgeBaseRefs),
          toolRefs: parseReferences(draft.toolRefs),
          approvalPolicyRef: draft.approvalPolicyRef.trim() || undefined,
          budgetPolicyRef: draft.budgetPolicyRef.trim() || undefined,
          evalSuiteRef: draft.evalSuiteRef.trim() || undefined,
        },
        tenantId,
      );
      message.success('已发布新的不可变配置版本');
      setEditorAgent(null);
      await load(query, tenantId);
    } catch (error) {
      message.error(error instanceof Error ? error.message : '发布失败');
    } finally {
      setPublishing(false);
    }
  };

  const openHistory = (row: EnterpriseAgentListItem) => {
    setHistoryAgent(row);
    setHistory([]);
    void loadHistory(row.definition.agentId, tenantId);
  };

  const openProjectBindings = (row: EnterpriseAgentListItem) => {
    setProjectBindingAgent(row);
    setProjectBindings([]);
    void loadProjectBindings(row.definition.agentId, tenantId);
  };

  const handleProjectBindingToggle = async (
    binding: EnterpriseAgentProjectBinding,
    enabled: boolean,
  ) => {
    if (!projectBindingAgent || mutatingProjectId !== null) return;
    const agentId = projectBindingAgent.definition.agentId;
    setMutatingProjectId(binding.projectId);
    try {
      await setEnterpriseAgentProjectBinding(
        agentId,
        binding.projectId,
        enabled,
        tenantId,
      );
      message.success(
        enabled ? '已绑定企业项目' : '已解除项目绑定，新调度将不再允许',
      );
      await Promise.all([
        loadProjectBindings(agentId, tenantId),
        load(query, tenantId),
      ]);
    } catch (error) {
      message.error(
        error instanceof Error ? error.message : '项目绑定更新失败',
      );
    } finally {
      setMutatingProjectId(null);
    }
  };

  const handleRollback = async (version: number) => {
    if (!historyAgent || rollingBackVersion !== null) return;
    setRollingBackVersion(version);
    try {
      const agentId = historyAgent.definition.agentId;
      const result = await rollbackEnterpriseAgentVersion(
        agentId,
        version,
        tenantId,
      );
      message.success(`已将 v${version} 配置作为新版本发布，历史版本保持不变`);
      setHistoryAgent((current) =>
        current
          ? {
              ...current,
              definition: result.definition,
              version: result.version,
            }
          : current,
      );
      await Promise.all([
        load(query, tenantId),
        loadHistory(agentId, tenantId),
      ]);
    } catch (error) {
      message.error(error instanceof Error ? error.message : '版本回滚失败');
    } finally {
      setRollingBackVersion(null);
    }
  };

  const updateDraft = (key: keyof VersionDraft) => (value: string) => {
    setDraft((current) => ({ ...current, [key]: value }));
  };

  const renderVersionDiff = (version: EnterpriseAgentVersion) => {
    const currentVersion = historyAgent?.definition.currentVersion;
    const adjacentVersion =
      version.version === currentVersion
        ? version.version - 1
        : version.version + 1;
    const adjacent = history.find((item) => item.version === adjacentVersion);
    if (!adjacent) {
      return (
        <Typography.Text type="secondary">
          暂无可比较的相邻版本。
        </Typography.Text>
      );
    }
    const older = version.version < adjacent.version ? version : adjacent;
    const newer = version.version > adjacent.version ? version : adjacent;
    const changes = versionDiffRows(older, newer);
    if (changes.length === 0) {
      return (
        <Typography.Text type="secondary">
          两个版本的配置引用相同。
        </Typography.Text>
      );
    }
    return (
      <Table
        size="small"
        pagination={false}
        rowKey="field"
        dataSource={changes}
        columns={[
          { title: '配置项', dataIndex: 'label' },
          { title: `v${older.version}`, dataIndex: 'before' },
          { title: `v${newer.version}`, dataIndex: 'after' },
        ]}
      />
    );
  };

  return (
    <ModulePage
      activeKey="digital-employees"
      navItems={agentOpsNav}
      title="数字员工"
    >
      <Alert
        showIcon
        style={{ marginBottom: 16 }}
        type="warning"
        title={`注册表：${storage} · ${persistence}`}
        description="配置版本已由 RAG 企业注册表持久化并记录审计。此页面编辑的是配置引用；企业 Agent 到 DSH Preset / Runtime 的能力映射仍需完成后才会影响运行时执行。"
      />
      <Space wrap style={{ marginBottom: 16 }}>
        <Input.Search
          allowClear
          placeholder="搜索 agentId / 岗位 / 别名"
          onSearch={(value) => {
            setQuery(value);
            void load(value, tenantId);
          }}
          style={{ width: 280 }}
        />
        <Input.Search
          aria-label="企业租户 ID"
          value={tenantInput}
          onChange={(event) => setTenantInput(event.target.value)}
          onSearch={(value) => {
            const nextTenant = value.trim() || 'legacy';
            setTenantId(nextTenant);
            setTenantInput(nextTenant);
            void load(query, nextTenant);
          }}
          placeholder="tenantId"
          style={{ width: 220 }}
        />
        <Button
          icon={<ReloadOutlined />}
          onClick={() => void load(query, tenantId)}
        >
          刷新
        </Button>
        <Button type="primary" onClick={() => setCreateAgentOpen(true)}>
          新建数字员工
        </Button>
        <Tag>{storage}</Tag>
      </Space>
      <Modal
        destroyOnHidden
        open={createAgentOpen}
        title="新建数字员工"
        okText="创建并停用"
        confirmLoading={creatingAgent}
        onCancel={() => setCreateAgentOpen(false)}
        onOk={() => void handleCreateAgent()}
        width={640}
      >
        <Alert
          showIcon
          type="info"
          style={{ marginBottom: 16 }}
          title="新建后默认停用并生成空白 v1。先发布配置并设置项目绑定，再由管理员启用；配置仍需接入 DSH Preset/Runtime 才会执行。"
        />
        <Space orientation="vertical" style={{ width: '100%' }} size="middle">
          <label htmlFor="enterprise-agent-create-id">
            Agent ID
            <Input
              autoFocus
              aria-label="Agent ID"
              id="enterprise-agent-create-id"
              placeholder="custom.research-assistant"
              value={createAgentDraft.agentId}
              onChange={(event) =>
                setCreateAgentDraft((current) => ({
                  ...current,
                  agentId: event.target.value,
                }))
              }
            />
          </label>
          <label htmlFor="enterprise-agent-create-name">
            名称
            <Input
              aria-label="数字员工名称"
              id="enterprise-agent-create-name"
              value={createAgentDraft.displayName}
              onChange={(event) =>
                setCreateAgentDraft((current) => ({
                  ...current,
                  displayName: event.target.value,
                }))
              }
            />
          </label>
          <label htmlFor="enterprise-agent-create-title">
            岗位
            <Input
              aria-label="岗位名称"
              id="enterprise-agent-create-title"
              value={createAgentDraft.jobTitle}
              onChange={(event) =>
                setCreateAgentDraft((current) => ({
                  ...current,
                  jobTitle: event.target.value,
                }))
              }
            />
          </label>
          <label htmlFor="enterprise-agent-create-role-family">
            角色族
            <Select
              aria-label="角色族"
              id="enterprise-agent-create-role-family"
              value={createAgentDraft.roleFamily}
              onChange={(roleFamily) =>
                setCreateAgentDraft((current) => ({ ...current, roleFamily }))
              }
              options={[
                { value: 'generic', label: '通用' },
                { value: 'prod_dev', label: '产研开发' },
                { value: 'ecommerce', label: '电商' },
                { value: 'data', label: '数据分析' },
                { value: 'ops', label: '运维' },
              ]}
            />
          </label>
          <label htmlFor="enterprise-agent-create-visibility">
            可见范围
            <Select
              aria-label="可见范围"
              id="enterprise-agent-create-visibility"
              value={createAgentDraft.visibility}
              onChange={(visibility: 'tenant' | 'private') =>
                setCreateAgentDraft((current) => ({ ...current, visibility }))
              }
              options={[
                { value: 'tenant', label: '整个租户' },
                { value: 'private', label: '指定成员' },
              ]}
            />
          </label>
          {createAgentDraft.visibility === 'private' && (
            <Typography.Text type="secondary">
              创建后默认没有成员授权；请在数字员工列表中打开「成员授权」并明确授予活跃租户成员。
            </Typography.Text>
          )}
          <label htmlFor="enterprise-agent-create-aliases">
            搜索别名（每行一个）
            <Input.TextArea
              aria-label="搜索别名"
              id="enterprise-agent-create-aliases"
              rows={2}
              value={createAgentDraft.aliases}
              onChange={(event) =>
                setCreateAgentDraft((current) => ({
                  ...current,
                  aliases: event.target.value,
                }))
              }
            />
          </label>
        </Space>
      </Modal>
      <Table
        loading={loading}
        rowKey={(row) => `${row.definition.tenantId}:${row.definition.agentId}`}
        dataSource={items}
        pagination={false}
        columns={[
          {
            title: '数字员工',
            render: (_, row) => (
              <Space orientation="vertical" size={0}>
                <Typography.Text strong>
                  {row.definition.displayName}
                </Typography.Text>
                <Typography.Text type="secondary">
                  {row.definition.agentId}
                </Typography.Text>
              </Space>
            ),
          },
          { title: '岗位', dataIndex: ['definition', 'jobTitle'] },
          {
            title: '角色族',
            dataIndex: ['definition', 'roleFamily'],
            render: (value: string) => <Tag>{value}</Tag>,
          },
          {
            title: '版本',
            render: (_, row) =>
              `v${row.definition.currentVersion}${row.version?.published ? ' · 已发布' : ''}`,
          },
          {
            title: '模型 / 工具',
            render: (_, row) => (
              <Typography.Text type="secondary">
                {row.version?.modelRef ?? '—'} ·{' '}
                {(row.version?.toolRefs ?? []).join(', ') || '无工具'}
              </Typography.Text>
            ),
          },
          { title: '可见性', dataIndex: ['definition', 'visibility'] },
          {
            title: '状态',
            render: (_, row) => (
              <Space orientation="vertical" size={0}>
                <Tag
                  color={
                    row.status?.lifecycle === 'disabled'
                      ? 'default'
                      : row.status?.load === 'busy'
                        ? 'processing'
                        : row.status?.load === 'idle'
                          ? 'success'
                          : 'warning'
                  }
                >
                  {row.status?.lifecycle ??
                    (row.definition.enabled ? 'enabled' : 'disabled')}
                  {' / '}
                  {row.status?.load ?? 'unknown'}
                </Tag>
                <Typography.Text type="secondary">
                  {row.status?.summary ?? '状态未知：无心跳且无任务信号'}
                </Typography.Text>
              </Space>
            ),
          },
          {
            title: '启用',
            render: (_, row) => (
              <Switch
                checked={row.definition.enabled}
                loading={mutatingAgentId === row.definition.agentId}
                disabled={
                  mutatingAgentId !== null &&
                  mutatingAgentId !== row.definition.agentId
                }
                onChange={(checked) => void handleToggle(row, checked)}
              />
            ),
          },
          {
            title: '操作',
            render: (_, row) => (
              <Space>
                <Button size="small" onClick={() => openEditor(row)}>
                  配置并发布
                </Button>
                <Button size="small" onClick={() => openProjectBindings(row)}>
                  项目绑定
                </Button>
                {row.definition.visibility === 'private' && (
                  <Button size="small" onClick={() => setAccessAgent(row)}>
                    成员授权
                  </Button>
                )}
                <Button size="small" onClick={() => openHistory(row)}>
                  版本历史
                </Button>
              </Space>
            ),
          },
        ]}
      />

      {accessAgent && (
        <AgentUserAccessModal
          agentId={accessAgent.definition.agentId}
          displayName={accessAgent.definition.displayName}
          tenantId={accessAgent.definition.tenantId}
          onClose={() => setAccessAgent(null)}
        />
      )}

      <Modal
        destroyOnHidden
        open={projectBindingAgent !== null}
        title={`项目绑定：${projectBindingAgent?.definition.displayName ?? ''}`}
        footer={null}
        onCancel={() => {
          projectBindingGeneration.current += 1;
          setProjectBindingAgent(null);
          setProjectBindings([]);
        }}
        width={760}
      >
        <Typography.Text type="secondary">
          仅活跃项目可以启用
          Agent；项目归档后仍可解除已有绑定。变更会记录操作者审计，新调度会立即按最新绑定校验。
        </Typography.Text>
        <Table
          style={{ marginTop: 16 }}
          size="small"
          rowKey="projectId"
          loading={projectBindingsLoading}
          dataSource={projectBindings}
          pagination={{ pageSize: 8 }}
          columns={[
            {
              title: '项目',
              render: (_, binding) => (
                <Space orientation="vertical" size={0}>
                  <Typography.Text>{binding.projectName}</Typography.Text>
                  <Typography.Text type="secondary">
                    {binding.projectId}
                  </Typography.Text>
                </Space>
              ),
            },
            { title: '类型', dataIndex: 'projectType' },
            {
              title: '状态',
              dataIndex: 'projectStatus',
              render: (status: string) => (
                <Tag color={status === 'active' ? 'green' : 'default'}>
                  {status === 'active' ? '活跃' : '已归档'}
                </Tag>
              ),
            },
            {
              title: 'Agent 可用',
              render: (_, binding) => (
                <Switch
                  checked={binding.enabled}
                  loading={mutatingProjectId === binding.projectId}
                  disabled={
                    (mutatingProjectId !== null &&
                      mutatingProjectId !== binding.projectId) ||
                    (binding.projectStatus !== 'active' && !binding.enabled)
                  }
                  onChange={(enabled) =>
                    void handleProjectBindingToggle(binding, enabled)
                  }
                />
              ),
            },
          ]}
        />
      </Modal>

      <Modal
        destroyOnHidden
        open={editorAgent !== null}
        title={`编辑并发布：${editorAgent?.definition.displayName ?? ''}`}
        okText="发布新版本"
        confirmLoading={publishing}
        onCancel={() => setEditorAgent(null)}
        onOk={() => void handlePublish()}
        width={720}
      >
        <Alert
          showIcon
          type="info"
          style={{ marginBottom: 16 }}
          title="只填写配置引用 ID，不要填写密钥或提示词正文。空的单值引用会沿用当前版本；引用列表可以清空。每次发布都会新增不可变版本。"
        />
        <Space orientation="vertical" style={{ width: '100%' }} size="middle">
          <label htmlFor="enterprise-agent-prompt-ref">
            Prompt 引用
            <Input
              aria-label="Prompt 引用"
              id="enterprise-agent-prompt-ref"
              value={draft.promptRef}
              onChange={(event) => updateDraft('promptRef')(event.target.value)}
            />
          </label>
          <label htmlFor="enterprise-agent-model-ref">
            模型引用
            <Input
              aria-label="模型引用"
              id="enterprise-agent-model-ref"
              value={draft.modelRef}
              onChange={(event) => updateDraft('modelRef')(event.target.value)}
            />
          </label>
          <label htmlFor="enterprise-agent-runtime-ref">
            Runtime 引用
            <Input
              aria-label="Runtime 引用"
              id="enterprise-agent-runtime-ref"
              value={draft.runtimeRef}
              onChange={(event) =>
                updateDraft('runtimeRef')(event.target.value)
              }
            />
          </label>
          <label htmlFor="enterprise-agent-skill-refs">
            Skill 引用（每行一个）
            <Input.TextArea
              aria-label="Skill 引用"
              id="enterprise-agent-skill-refs"
              rows={3}
              value={draft.skillRefs}
              onChange={(event) => updateDraft('skillRefs')(event.target.value)}
            />
          </label>
          <label htmlFor="enterprise-agent-knowledge-base-refs">
            知识库引用（每行一个）
            <Input.TextArea
              aria-label="知识库引用"
              id="enterprise-agent-knowledge-base-refs"
              rows={3}
              value={draft.knowledgeBaseRefs}
              onChange={(event) =>
                updateDraft('knowledgeBaseRefs')(event.target.value)
              }
            />
          </label>
          <label htmlFor="enterprise-agent-tool-refs">
            Tool 引用（每行一个）
            <Input.TextArea
              aria-label="Tool 引用"
              id="enterprise-agent-tool-refs"
              rows={3}
              value={draft.toolRefs}
              onChange={(event) => updateDraft('toolRefs')(event.target.value)}
            />
          </label>
          <label htmlFor="enterprise-agent-approval-policy-ref">
            审批策略引用
            <Input
              aria-label="审批策略引用"
              id="enterprise-agent-approval-policy-ref"
              value={draft.approvalPolicyRef}
              onChange={(event) =>
                updateDraft('approvalPolicyRef')(event.target.value)
              }
            />
          </label>
          <label htmlFor="enterprise-agent-budget-policy-ref">
            预算策略引用
            <Input
              aria-label="预算策略引用"
              id="enterprise-agent-budget-policy-ref"
              value={draft.budgetPolicyRef}
              onChange={(event) =>
                updateDraft('budgetPolicyRef')(event.target.value)
              }
            />
          </label>
          <label htmlFor="enterprise-agent-eval-suite-ref">
            评测集引用
            <Input
              aria-label="评测集引用"
              id="enterprise-agent-eval-suite-ref"
              value={draft.evalSuiteRef}
              onChange={(event) =>
                updateDraft('evalSuiteRef')(event.target.value)
              }
            />
          </label>
        </Space>
      </Modal>

      <Modal
        destroyOnHidden
        open={historyAgent !== null}
        title={`版本历史：${historyAgent?.definition.displayName ?? ''}`}
        footer={null}
        onCancel={() => setHistoryAgent(null)}
        width={960}
      >
        <Typography.Text type="secondary">
          展开版本行可查看与相邻版本的配置差异；回滚会生成新版本。
        </Typography.Text>
        <Table
          size="small"
          loading={historyLoading}
          rowKey={(version) => version.version}
          dataSource={history}
          pagination={{ pageSize: 10 }}
          scroll={{ x: 760 }}
          columns={[
            {
              title: '版本',
              dataIndex: 'version',
              render: (version: number) => (
                <Tag
                  color={
                    version === historyAgent?.definition.currentVersion
                      ? 'blue'
                      : 'default'
                  }
                >
                  v{version}
                  {version === historyAgent?.definition.currentVersion
                    ? ' · 当前'
                    : ''}
                </Tag>
              ),
            },
            {
              title: '发布时间',
              dataIndex: 'frozenAt',
              render: (value: string) => new Date(value).toLocaleString(),
            },
            {
              title: '模型',
              dataIndex: 'modelRef',
              render: (value?: string) => value || '—',
            },
            {
              title: 'Runtime',
              dataIndex: 'runtimeRef',
              render: (value?: string) => value || '—',
            },
            {
              title: '发布人',
              dataIndex: 'createdBy',
              render: (value?: string) => value || '—',
            },
            {
              title: 'Tools',
              dataIndex: 'toolRefs',
              render: (value: string[]) => value.join(', ') || '—',
            },
            {
              title: '操作',
              render: (_, version) => {
                const isCurrent =
                  version.version === historyAgent?.definition.currentVersion;
                return isCurrent ? null : (
                  <Popconfirm
                    title={`将 v${version.version} 配置发布为新版本？`}
                    description="旧版本和运行中任务的记录不会被覆盖。"
                    okText="发布回滚版本"
                    cancelText="取消"
                    onConfirm={() => void handleRollback(version.version)}
                  >
                    <Button
                      size="small"
                      loading={rollingBackVersion === version.version}
                      disabled={rollingBackVersion !== null}
                    >
                      回滚到此配置
                    </Button>
                  </Popconfirm>
                );
              },
            },
          ]}
          expandable={{
            expandedRowRender: renderVersionDiff,
            rowExpandable: (version) => {
              const adjacentVersion =
                version.version === historyAgent?.definition.currentVersion
                  ? version.version - 1
                  : version.version + 1;
              return history.some((item) => item.version === adjacentVersion);
            },
          }}
        />
      </Modal>
    </ModulePage>
  );
};

export default DigitalEmployeesPage;
