import { beforeEach, describe, expect, it, vi } from 'vitest';
import { authRequest } from '@/services/rag-admin/api';
import { listEnterpriseAgents } from './service';

vi.mock('@/services/rag-admin/api', () => ({
  authRequest: vi.fn(),
}));

const agentList = {
  storage: 'process-memory',
  persistence: 'pending-migration',
  tenantId: 'legacy',
  items: [],
};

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
