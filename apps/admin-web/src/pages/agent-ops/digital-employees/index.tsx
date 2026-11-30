import { ReloadOutlined } from '@ant-design/icons';
import { ModulePage, agentOpsNav } from '@/components/AdminShell';
import {
  Alert,
  Button,
  Input,
  Space,
  Switch,
  Table,
  Tag,
  Typography,
  message,
} from 'antd';
import React from 'react';
import {
  listEnterpriseAgents,
  publishEnterpriseAgent,
  setEnterpriseAgentEnabled,
  type EnterpriseAgentListItem,
} from './service';

const DigitalEmployeesPage: React.FC = () => {
  const [loading, setLoading] = React.useState(false);
  const [query, setQuery] = React.useState('');
  const [storage, setStorage] = React.useState('process-memory');
  const [items, setItems] = React.useState<EnterpriseAgentListItem[]>([]);

  const load = React.useCallback(async (q?: string) => {
    setLoading(true);
    try {
      const result = await listEnterpriseAgents({ q });
      setItems(result.items ?? []);
      setStorage(result.storage ?? 'process-memory');
    } catch (error) {
      message.error(
        error instanceof Error ? error.message : '数字员工列表加载失败',
      );
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    void load();
  }, [load]);

  const handleToggle = async (agentId: string, enabled: boolean) => {
    try {
      await setEnterpriseAgentEnabled(agentId, enabled);
      message.success(enabled ? '已启用' : '已禁用（新调度将拒绝）');
      await load(query.trim() || undefined);
    } catch (error) {
      message.error(error instanceof Error ? error.message : '启停失败');
    }
  };

  const handlePublish = async (agentId: string) => {
    try {
      await publishEnterpriseAgent(agentId, {});
      message.success('已发布新版本（进程内）');
      await load(query.trim() || undefined);
    } catch (error) {
      message.error(error instanceof Error ? error.message : '发布失败');
    }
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
        type="info"
        message="当前注册表为进程内存储"
        description="enterprise_agent_* 持久化 migration 仍待确认；重启后种子会重建。启停会立即影响 assertAgentCallable / 群调度。"
      />
      <Space style={{ marginBottom: 16 }}>
        <Input.Search
          allowClear
          placeholder="搜索 agentId / 岗位 / 别名"
          onSearch={(value) => {
            setQuery(value);
            void load(value.trim() || undefined);
          }}
          style={{ width: 280 }}
        />
        <Button icon={<ReloadOutlined />} onClick={() => void load(query.trim() || undefined)}>
          刷新
        </Button>
        <Tag>{storage}</Tag>
      </Space>
      <Table
        loading={loading}
        rowKey={(row) => row.definition.agentId}
        dataSource={items}
        pagination={false}
        columns={[
          {
            title: '数字员工',
            render: (_, row) => (
              <Space direction="vertical" size={0}>
                <Typography.Text strong>{row.definition.displayName}</Typography.Text>
                <Typography.Text type="secondary">{row.definition.agentId}</Typography.Text>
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
              `v${row.definition.currentVersion}${row.version?.published ? ' · published' : ''}`,
          },
          {
            title: '模型 / 工具',
            render: (_, row) => (
              <Typography.Text type="secondary">
                {row.version?.modelRef ?? '—'} · {(row.version?.toolRefs ?? []).join(', ') || '无工具'}
              </Typography.Text>
            ),
          },
          {
            title: '可见性',
            dataIndex: ['definition', 'visibility'],
          },
          {
            title: '状态',
            render: (_, row) => (
              <Space direction="vertical" size={0}>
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
                  {row.status?.lifecycle ?? (row.definition.enabled ? 'enabled' : 'disabled')}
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
                onChange={(checked) => void handleToggle(row.definition.agentId, checked)}
              />
            ),
          },
          {
            title: '操作',
            render: (_, row) => (
              <Button
                size="small"
                onClick={() => void handlePublish(row.definition.agentId)}
              >
                发布新版本
              </Button>
            ),
          },
        ]}
      />
    </ModulePage>
  );
};

export default DigitalEmployeesPage;
