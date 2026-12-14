import type { JwtPayload } from '../../common/interfaces/api-response.interface';
import { RagGatewayController } from './rag-gateway.controller';
import type { RagGatewayService } from './rag-gateway.service';

describe('RagGatewayController project search', () => {
  it('forwards the query and project cursor with authenticated user and tenant', async () => {
    const service = {
      searchProjects: jest
        .fn()
        .mockResolvedValue({ items: [], nextCursor: null }),
    };
    const controller = new RagGatewayController(
      service as unknown as RagGatewayService,
    );
    const input = { query: '采购合同', cursor: 'project-10' };
    const user = { userId: 'user-3', tenantId: 'tenant-2' } as JwtPayload;

    await expect(controller.searchProjects(input, user)).resolves.toEqual({
      items: [],
      nextCursor: null,
    });
    expect(service.searchProjects).toHaveBeenCalledWith(
      input,
      'user-3',
      'tenant-2',
    );
  });
});
