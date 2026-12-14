import { beforeEach, describe, expect, it, vi } from 'vitest';
import { authRequest } from '@/services/rag-admin/api';
import {
  createEnterpriseAgent,
  listEnterpriseAgentProjectBindings,
  listEnterpriseAgentAccess,
  listEnterpriseAgents,
  listEnterpriseAgentVersions,
  rollbackEnterpriseAgentVersion,
  setEnterpriseAgentProjectBinding,
  setEnterpriseAgentUserAccess,
} from './service';

vi.mock('@/services/rag-admin/api', () => ({
  authRequest: vi.fn(),
}));

const agentList = {
  storage: 'database',
  persistence: 'durable',
  tenantId: 'legacy',
  items: [],
};

describe('enterprise agent creation', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('creates a disabled enterprise Agent through the authenticated Admin API', async () => {
    const created = {
      definition: { agentId: 'custom.research-assistant', enabled: false },
    };
    vi.mocked(authRequest).mockResolvedValue({
      available: true,
      status: 201,
      data: created,
    });

    await expect(
      createEnterpriseAgent(
        {
          agentId: 'custom.research-assistant',
          roleFamily: 'data',
          jobTitle: '研究员',
          displayName: '研究助手',
          aliases: ['研究', '调研'],
          visibility: 'tenant',
        },
        'tenant-a',
      ),
    ).resolves.toEqual(created);
    expect(authRequest).toHaveBeenCalledWith(
      '/api/admin/agent-ops/enterprise-agents',
      {
        method: 'POST',
        params: { tenantId: 'tenant-a' },
        data: {
          agentId: 'custom.research-assistant',
          roleFamily: 'data',
          jobTitle: '研究员',
          displayName: '研究助手',
          aliases: ['研究', '调研'],
          visibility: 'tenant',
        },
      },
    );
  });
});

describe('listEnterpriseAgents', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('unwraps the Admin and RAG response envelopes', async () => {
    vi.mocked(authRequest).mockResolvedValue({
      available: true,
      status: 200,
      data: { code: 200, message: 'success', data: agentList },
    });

    await expect(listEnterpriseAgents()).resolves.toEqual(agentList);
  });

  it('reports the upstream error instead of treating it as an empty list', async () => {
    vi.mocked(authRequest).mockResolvedValue({
      available: false,
      status: 401,
      data: null,
      error: 'invalid internal service authentication',
    });

    await expect(listEnterpriseAgents()).rejects.toThrow(
      'invalid internal service authentication',
    );
  });
});

describe('enterprise agent version governance', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('loads version history for a tenant and rolls back through the audited Admin API', async () => {
    const history = {
      storage: 'database',
      agentId: 'digital.generic.assistant',
      currentVersion: 3,
      items: [],
    };
    vi.mocked(authRequest)
      .mockResolvedValueOnce({ available: true, status: 200, data: history })
      .mockResolvedValueOnce({
        storage: 'database',
        agentId: 'digital.generic.assistant',
        sourceVersion: 1,
        version: { version: 4 },
      });

    await expect(
      listEnterpriseAgentVersions('digital.generic.assistant', {
        tenantId: 'tenant-a',
        limit: 25,
      }),
    ).resolves.toEqual(history);
    await rollbackEnterpriseAgentVersion(
      'digital.generic.assistant',
      1,
      'tenant-a',
    );

    expect(authRequest).toHaveBeenNthCalledWith(
      1,
      '/api/admin/agent-ops/enterprise-agents/digital.generic.assistant/versions',
      { params: { tenantId: 'tenant-a', limit: 25 } },
    );
    expect(authRequest).toHaveBeenNthCalledWith(
      2,
      '/api/admin/agent-ops/enterprise-agents/digital.generic.assistant/rollback',
      {
        method: 'POST',
        params: { tenantId: 'tenant-a' },
        data: { version: 1 },
      },
    );
  });
});

describe('enterprise agent project bindings', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('loads project choices and sends binding updates to the authenticated Admin API', async () => {
    const bindings = {
      storage: 'database',
      agentId: 'digital.generic.assistant',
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
    };
    vi.mocked(authRequest)
      .mockResolvedValueOnce({ available: true, status: 200, data: bindings })
      .mockResolvedValueOnce({ available: true, status: 200, data: {} });

    await expect(
      listEnterpriseAgentProjectBindings(
        'digital.generic.assistant',
        'tenant-a',
      ),
    ).resolves.toEqual(bindings);
    await setEnterpriseAgentProjectBinding(
      'digital.generic.assistant',
      'project-a',
      true,
      'tenant-a',
    );

    expect(authRequest).toHaveBeenNthCalledWith(
      1,
      '/api/admin/agent-ops/enterprise-agents/digital.generic.assistant/project-bindings',
      { params: { tenantId: 'tenant-a' } },
    );
    expect(authRequest).toHaveBeenNthCalledWith(
      2,
      '/api/admin/agent-ops/enterprise-agents/digital.generic.assistant/project-bindings/project-a',
      {
        method: 'PATCH',
        params: { tenantId: 'tenant-a' },
        data: { enabled: true },
      },
    );
  });
});

describe('enterprise Agent individual access', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('loads tenant-scoped members with a cancellable page request and updates access', async () => {
    const access = {
      storage: 'database',
      tenantId: 'tenant-a',
      agentId: 'private.finance',
      items: [
        {
          userId: 'employee-1',
          username: 'finance.user',
          granted: true,
          active: true,
        },
      ],
      inactiveGrants: [],
      nextCursor: 'employee-1',
    };
    const signal = new AbortController().signal;
    vi.mocked(authRequest)
      .mockResolvedValueOnce({ available: true, status: 200, data: access })
      .mockResolvedValueOnce({
        available: true,
        status: 200,
        data: { granted: false },
      });

    await expect(
      listEnterpriseAgentAccess('private.finance', {
        tenantId: 'tenant-a',
        q: 'finance',
        cursor: 'cursor-1',
        limit: 20,
        signal,
      }),
    ).resolves.toEqual(access);
    await setEnterpriseAgentUserAccess(
      'private.finance',
      'employee-1',
      false,
      'tenant-a',
    );

    expect(authRequest).toHaveBeenNthCalledWith(
      1,
      '/api/admin/agent-ops/enterprise-agents/private.finance/access',
      {
        params: {
          tenantId: 'tenant-a',
          q: 'finance',
          cursor: 'cursor-1',
          limit: 20,
        },
        signal,
      },
    );
    expect(authRequest).toHaveBeenNthCalledWith(
      2,
      '/api/admin/agent-ops/enterprise-agents/private.finance/access/employee-1',
      {
        method: 'PATCH',
        params: { tenantId: 'tenant-a' },
        data: { granted: false },
      },
    );
  });
});
