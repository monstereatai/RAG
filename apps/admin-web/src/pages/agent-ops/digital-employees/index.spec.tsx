import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import DigitalEmployeesPage from './index';
import {
  createEnterpriseAgent,
  listEnterpriseAgentAccess,
  listEnterpriseAgentProjectBindings,
  listEnterpriseAgents,
  listEnterpriseAgentVersions,
  publishEnterpriseAgent,
  rollbackEnterpriseAgentVersion,
  setEnterpriseAgentEnabled,
  setEnterpriseAgentProjectBinding,
  setEnterpriseAgentUserAccess,
} from './service';

vi.mock('@/components/AdminShell', () => ({
  ModulePage: ({ children, title }: { children: ReactNode; title: string }) => (
    <main>
      <h1>{title}</h1>
      {children}
    </main>
  ),
  agentOpsNav: [],
}));

vi.mock('./service', () => ({
  createEnterpriseAgent: vi.fn(),
  listEnterpriseAgentAccess: vi.fn(),
  listEnterpriseAgentVersions: vi.fn(),
  listEnterpriseAgentProjectBindings: vi.fn(),
  listEnterpriseAgents: vi.fn(),
  publishEnterpriseAgent: vi.fn(),
  rollbackEnterpriseAgentVersion: vi.fn(),
  setEnterpriseAgentProjectBinding: vi.fn(),
  setEnterpriseAgentUserAccess: vi.fn(),
  setEnterpriseAgentEnabled: vi.fn(),
}));

const agent = {
  definition: {
    tenantId: 'tenant-a',
    agentId: 'digital.generic.assistant',
    roleFamily: 'generic',
    jobTitle: '通用数字员工',
    displayName: '通用助手',
    aliases: ['助手'],
    visibility: 'tenant',
    enabled: true,
    currentVersion: 2,
  },
  version: {
    tenantId: 'tenant-a',
    agentId: 'digital.generic.assistant',
    version: 2,
    published: true,
    promptRef: 'prompt:v2',
    modelRef: 'model:v2',
    runtimeRef: 'standard',
    skillRefs: ['skill:one'],
    knowledgeBaseRefs: ['kb:one'],
    toolRefs: ['rag.search'],
    approvalPolicyRef: 'approval:default',
    budgetPolicyRef: 'budget:default',
    evalSuiteRef: 'eval:smoke',
    frozenAt: '2026-12-08T00:00:00.000Z',
  },
};

const privateAgent = {
  ...agent,
  definition: {
    ...agent.definition,
    agentId: 'private.finance',
    displayName: '财务助手',
    visibility: 'private',
  },
  version: { ...agent.version, agentId: 'private.finance' },
};

describe('DigitalEmployeesPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(listEnterpriseAgents).mockResolvedValue({
      storage: 'database',
      persistence: 'durable',
      tenantId: 'tenant-a',
      items: [agent],
    });
    vi.mocked(createEnterpriseAgent).mockResolvedValue({
      definition: agent.definition,
    });
    vi.mocked(listEnterpriseAgentVersions).mockResolvedValue({
      storage: 'database',
      agentId: agent.definition.agentId,
      currentVersion: 2,
      items: [
        agent.version,
        { ...agent.version, version: 1, modelRef: 'model:v1' },
      ],
    });
    vi.mocked(listEnterpriseAgentProjectBindings).mockResolvedValue({
      storage: 'database',
      agentId: agent.definition.agentId,
      items: [
        {
          projectId: 'project-a',
          projectName: 'Project A',
          projectType: 'business',
          projectStatus: 'active',
          enabled: false,
          createdBy: null,
          updatedBy: null,
        },
      ],
    });
    vi.mocked(publishEnterpriseAgent).mockResolvedValue({});
    vi.mocked(rollbackEnterpriseAgentVersion).mockResolvedValue({
      storage: 'database',
      agentId: agent.definition.agentId,
      sourceVersion: 1,
      version: { ...agent.version, version: 3, modelRef: 'model:v1' },
      definition: { ...agent.definition, currentVersion: 3 },
    });
    vi.mocked(setEnterpriseAgentProjectBinding).mockResolvedValue({});
    vi.mocked(listEnterpriseAgentAccess).mockResolvedValue({
      storage: 'database',
      tenantId: 'tenant-a',
      agentId: 'private.finance',
      items: [
        {
          userId: 'employee-1',
          username: 'finance.user',
          granted: false,
          active: true,
        },
      ],
      inactiveGrants: [],
      nextCursor: null,
    });
    vi.mocked(setEnterpriseAgentUserAccess).mockResolvedValue({
      granted: true,
    });
    vi.mocked(setEnterpriseAgentEnabled).mockResolvedValue({});
  });

  it('manages private Agent access through the tenant member directory', async () => {
    vi.mocked(listEnterpriseAgents).mockResolvedValue({
      storage: 'database',
      persistence: 'durable',
      tenantId: 'tenant-a',
      items: [privateAgent],
    });
    render(<DigitalEmployeesPage />);
    fireEvent.click(await screen.findByRole('button', { name: '成员授权' }));

    expect(await screen.findByText('finance.user')).toBeTruthy();
    expect(listEnterpriseAgentAccess).toHaveBeenCalledWith(
      'private.finance',
      expect.objectContaining({ tenantId: 'tenant-a', limit: 20 }),
    );
    fireEvent.click(screen.getByRole('switch', { name: '授予 finance.user' }));
    await waitFor(() => {
      expect(setEnterpriseAgentUserAccess).toHaveBeenCalledWith(
        'private.finance',
        'employee-1',
        true,
        'tenant-a',
      );
    });
  });

  it('reports a failed individual access update and keeps the granted state unchanged', async () => {
    vi.mocked(listEnterpriseAgents).mockResolvedValue({
      storage: 'database',
      persistence: 'durable',
      tenantId: 'tenant-a',
      items: [privateAgent],
    });
    vi.mocked(setEnterpriseAgentUserAccess).mockRejectedValueOnce(
      new Error('not an active tenant member'),
    );
    render(<DigitalEmployeesPage />);
    fireEvent.click(await screen.findByRole('button', { name: '成员授权' }));
    fireEvent.click(
      await screen.findByRole('switch', { name: '授予 finance.user' }),
    );

    expect(await screen.findByText('not an active tenant member')).toBeTruthy();
    expect(
      screen
        .getByRole('switch', { name: '授予 finance.user' })
        .getAttribute('aria-checked'),
    ).toBe('false');
  });

  it('shows historical grants for inactive members as revoke-only controls', async () => {
    vi.mocked(listEnterpriseAgents).mockResolvedValue({
      storage: 'database',
      persistence: 'durable',
      tenantId: 'tenant-a',
      items: [privateAgent],
    });
    vi.mocked(listEnterpriseAgentAccess).mockResolvedValue({
      storage: 'database',
      tenantId: 'tenant-a',
      agentId: 'private.finance',
      items: [],
      inactiveGrants: [
        {
          userId: 'departed-1',
          username: 'departed.user',
          granted: true,
          active: false,
        },
      ],
      nextCursor: null,
    });
    render(<DigitalEmployeesPage />);
    fireEvent.click(await screen.findByRole('button', { name: '成员授权' }));
    const revokeSwitch = await screen.findByRole('switch', {
      name: '撤销 departed.user',
    });
    fireEvent.click(revokeSwitch);

    await waitFor(() => {
      expect(setEnterpriseAgentUserAccess).toHaveBeenCalledWith(
        'private.finance',
        'departed-1',
        false,
        'tenant-a',
      );
    });
  });

  it('publishes edited references as a new durable version', async () => {
    render(<DigitalEmployeesPage />);
    fireEvent.click(await screen.findByRole('button', { name: '配置并发布' }));
    fireEvent.change(await screen.findByLabelText('模型引用'), {
      target: { value: 'model:approved' },
    });
    fireEvent.change(screen.getByLabelText('Skill 引用'), {
      target: { value: 'skill:first\nskill:second' },
    });
    fireEvent.click(screen.getByRole('button', { name: '发布新版本' }));

    await waitFor(() => {
      expect(publishEnterpriseAgent).toHaveBeenCalledWith(
        agent.definition.agentId,
        expect.objectContaining({
          modelRef: 'model:approved',
          skillRefs: ['skill:first', 'skill:second'],
        }),
        'legacy',
      );
    });
  });

  it('shows history and publishes a rollback as a new version', async () => {
    render(<DigitalEmployeesPage />);
    fireEvent.click(await screen.findByRole('button', { name: '版本历史' }));
    expect(await screen.findByText('model:v1')).toBeInTheDocument();
    expect(screen.getAllByText('model:v1')).toHaveLength(1);
    const expandButton = document.querySelector('.ant-table-row-expand-icon');
    if (!expandButton) throw new Error('version history expander not rendered');
    fireEvent.click(expandButton);
    await waitFor(() =>
      expect(screen.getAllByText('model:v1')).toHaveLength(2),
    );
    fireEvent.click(screen.getByRole('button', { name: '回滚到此配置' }));
    fireEvent.click(
      await screen.findByRole('button', { name: '发布回滚版本' }),
    );

    await waitFor(() => {
      expect(rollbackEnterpriseAgentVersion).toHaveBeenCalledWith(
        agent.definition.agentId,
        1,
        'legacy',
      );
    });
    expect(listEnterpriseAgentVersions).toHaveBeenCalledWith(
      agent.definition.agentId,
      { tenantId: 'legacy', limit: 100 },
    );
  });

  it('loads and updates a tenant scoped project binding', async () => {
    render(<DigitalEmployeesPage />);
    fireEvent.click(await screen.findByRole('button', { name: '项目绑定' }));
    expect(await screen.findByText('Project A')).toBeInTheDocument();
    const projectSwitch = screen.getAllByRole('switch')[1];
    if (!projectSwitch) throw new Error('project binding switch not rendered');
    fireEvent.click(projectSwitch);

    await waitFor(() => {
      expect(setEnterpriseAgentProjectBinding).toHaveBeenCalledWith(
        agent.definition.agentId,
        'project-a',
        true,
        'legacy',
      );
    });
    expect(listEnterpriseAgentProjectBindings).toHaveBeenCalledWith(
      agent.definition.agentId,
      'legacy',
    );
  });

  it('creates a new employee disabled under the selected tenant', async () => {
    render(<DigitalEmployeesPage />);
    fireEvent.click(
      await screen.findByRole('button', { name: '新建数字员工' }),
    );
    fireEvent.change(await screen.findByLabelText('Agent ID'), {
      target: { value: 'custom.research-assistant' },
    });
    fireEvent.change(screen.getByLabelText('数字员工名称'), {
      target: { value: '研究助手' },
    });
    fireEvent.change(screen.getByLabelText('岗位名称'), {
      target: { value: '企业研究员' },
    });
    fireEvent.change(screen.getByLabelText('搜索别名'), {
      target: { value: '研究\n调研' },
    });
    fireEvent.click(screen.getByRole('button', { name: '创建并停用' }));

    await waitFor(() => {
      expect(createEnterpriseAgent).toHaveBeenCalledWith(
        {
          agentId: 'custom.research-assistant',
          roleFamily: 'generic',
          jobTitle: '企业研究员',
          displayName: '研究助手',
          aliases: ['研究', '调研'],
          visibility: 'tenant',
        },
        'legacy',
      );
    });
  });
});
