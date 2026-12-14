import {
  Alert,
  Button,
  Input,
  Modal,
  Space,
  Switch,
  Table,
  Tag,
  Typography,
} from 'antd';
import React from 'react';
import {
  listEnterpriseAgentAccess,
  setEnterpriseAgentUserAccess,
  type EnterpriseAgentAccessMember,
} from './service';

interface AgentUserAccessModalProps {
  agentId: string;
  displayName: string;
  tenantId: string;
  onClose: () => void;
}

const AgentUserAccessModal: React.FC<AgentUserAccessModalProps> = ({
  agentId,
  displayName,
  tenantId,
  onClose,
}) => {
  const [query, setQuery] = React.useState('');
  const [appliedQuery, setAppliedQuery] = React.useState('');
  const [items, setItems] = React.useState<EnterpriseAgentAccessMember[]>([]);
  const [nextCursor, setNextCursor] = React.useState<string | null>(null);
  const [cursorStack, setCursorStack] = React.useState<
    Array<string | undefined>
  >([undefined]);
  const [pageIndex, setPageIndex] = React.useState(0);
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [mutatingUserId, setMutatingUserId] = React.useState<string | null>(
    null,
  );
  const requestGeneration = React.useRef(0);
  const activeRequest = React.useRef<AbortController | null>(null);

  const loadPage = React.useCallback(
    async (search: string, cursor?: string) => {
      activeRequest.current?.abort();
      const controller = new AbortController();
      activeRequest.current = controller;
      const generation = ++requestGeneration.current;
      setLoading(true);
      setError(null);
      try {
        const result = await listEnterpriseAgentAccess(agentId, {
          tenantId,
          q: search || undefined,
          cursor,
          limit: 20,
          signal: controller.signal,
        });
        if (generation !== requestGeneration.current) return;
        setItems([...(result.items ?? []), ...(result.inactiveGrants ?? [])]);
        setNextCursor(result.nextCursor ?? null);
      } catch (cause) {
        if (
          generation !== requestGeneration.current ||
          controller.signal.aborted
        )
          return;
        setError(
          cause instanceof Error ? cause.message : '成员授权列表加载失败',
        );
      } finally {
        if (generation === requestGeneration.current) setLoading(false);
      }
    },
    [agentId, tenantId],
  );

  React.useEffect(() => {
    void loadPage('', undefined);
    return () => {
      requestGeneration.current += 1;
      activeRequest.current?.abort();
    };
  }, [loadPage]);

  const search = (value = query) => {
    const nextQuery = value.trim();
    setQuery(value);
    setAppliedQuery(nextQuery);
    setCursorStack([undefined]);
    setPageIndex(0);
    void loadPage(nextQuery, undefined);
  };

  const changeAccess = async (
    member: EnterpriseAgentAccessMember,
    granted: boolean,
  ) => {
    if (mutatingUserId !== null) return;
    setMutatingUserId(member.userId);
    setError(null);
    try {
      await setEnterpriseAgentUserAccess(
        agentId,
        member.userId,
        granted,
        tenantId,
      );
      setItems((current) =>
        current
          .filter(
            (item) =>
              !(item.userId === member.userId && !item.active && !granted),
          )
          .map((item) =>
            item.userId === member.userId ? { ...item, granted } : item,
          ),
      );
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '成员授权更新失败');
    } finally {
      setMutatingUserId(null);
    }
  };

  const goToNextPage = () => {
    if (!nextCursor || loading) return;
    const cursor = nextCursor;
    setCursorStack((current) => [...current.slice(0, pageIndex + 1), cursor]);
    setPageIndex((current) => current + 1);
    void loadPage(appliedQuery, cursor);
  };

  const goToPreviousPage = () => {
    if (pageIndex === 0 || loading) return;
    const nextIndex = pageIndex - 1;
    const cursor = cursorStack[nextIndex];
    setPageIndex(nextIndex);
    void loadPage(appliedQuery, cursor);
  };

  return (
    <Modal
      destroyOnHidden
      open
      title={`成员授权：${displayName}`}
      footer={null}
      onCancel={onClose}
      width={720}
    >
      <Typography.Paragraph type="secondary">
        列表包含当前租户活跃成员，以及仍持有授权的非活跃账号。非活跃账号只能撤销，不能重新授权；服务端会校验
        Agent 可见范围并记录审计。
      </Typography.Paragraph>
      <Space.Compact style={{ display: 'flex', marginBottom: 16 }}>
        <Input.Search
          allowClear
          aria-label="搜索成员"
          placeholder="输入姓名或用户 ID"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onSearch={(value) => search(value)}
        />
        <Button onClick={() => search()}>搜索</Button>
      </Space.Compact>
      {error && (
        <Alert
          showIcon
          closable
          style={{ marginBottom: 16 }}
          type="error"
          title={error}
          onClose={() => setError(null)}
        />
      )}
      <Table<EnterpriseAgentAccessMember>
        size="small"
        rowKey="userId"
        loading={loading}
        dataSource={items}
        pagination={false}
        locale={{ emptyText: loading ? '正在加载成员…' : '没有匹配的活跃成员' }}
        columns={[
          {
            title: '成员',
            render: (_, member) => (
              <Space orientation="vertical" size={0}>
                <Typography.Text>{member.username}</Typography.Text>
                <Typography.Text type="secondary">
                  {member.userId}
                </Typography.Text>
              </Space>
            ),
          },
          {
            title: '成员状态',
            render: (_, member) => (
              <Tag color={member.active ? 'green' : 'default'}>
                {member.active ? '活跃' : '非活跃'}
              </Tag>
            ),
          },
          {
            title: '使用权限',
            align: 'right',
            render: (_, member) => (
              <Switch
                aria-label={`${member.granted ? '撤销' : '授予'} ${member.username}`}
                checked={member.granted}
                loading={mutatingUserId === member.userId}
                disabled={
                  mutatingUserId !== null || (!member.active && !member.granted)
                }
                onChange={(granted) => void changeAccess(member, granted)}
              />
            ),
          },
        ]}
      />
      <Space style={{ display: 'flex', justifyContent: 'flex-end' }}>
        <Typography.Text type="secondary">
          第 {pageIndex + 1} 页
        </Typography.Text>
        <Button
          disabled={pageIndex === 0 || loading}
          onClick={goToPreviousPage}
        >
          上一页
        </Button>
        <Button disabled={!nextCursor || loading} onClick={goToNextPage}>
          下一页
        </Button>
      </Space>
    </Modal>
  );
};

export default AgentUserAccessModal;
