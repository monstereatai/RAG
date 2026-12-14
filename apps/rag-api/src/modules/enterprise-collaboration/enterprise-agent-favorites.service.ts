import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { RedisProvider } from '../../providers/redis/redis.provider';
import { EnterpriseAgentRegistry } from './enterprise-agent.registry';

const FAVORITE_TTL_SECONDS = 365 * 24 * 60 * 60;

/** Per-user Agent favorites are preferences, not part of the shared Agent definition. */
@Injectable()
export class EnterpriseAgentFavoritesService {
  constructor(
    private readonly redis: RedisProvider,
    private readonly agents: EnterpriseAgentRegistry,
  ) {}

  private key(tenantId: string, userId: string, agentId: string): string {
    return `enterprise-agent-favorite:v1:${tenantId}:${userId}:${agentId}`;
  }

  async resolveFavoriteIds(input: {
    tenantId: string;
    userId: string;
    agentIds: readonly string[];
    defaults: ReadonlySet<string>;
  }): Promise<Set<string>> {
    const favorites = new Set(input.defaults);
    const values = await Promise.all(
      input.agentIds.map((agentId) =>
        this.redis.get(this.key(input.tenantId, input.userId, agentId)),
      ),
    );
    values.forEach((value, index) => {
      const agentId = input.agentIds[index];
      if (agentId === undefined) return;
      if (value === '1') favorites.add(agentId);
      else if (value === '0') favorites.delete(agentId);
    });
    return favorites;
  }

  async setFavorite(input: {
    tenantId: string;
    userId: string;
    agentId: string;
    favorite: boolean;
  }): Promise<{ agentId: string; favorite: boolean }> {
    await this.agents.assertAgentCallable(input);
    if (!this.redis.isEnabled()) {
      throw new ServiceUnavailableException('数字员工收藏服务暂不可用');
    }
    try {
      await this.redis.setRequiredOrThrow(
        this.key(input.tenantId, input.userId, input.agentId),
        input.favorite ? '1' : '0',
        FAVORITE_TTL_SECONDS,
      );
    } catch {
      throw new ServiceUnavailableException('数字员工收藏保存失败');
    }
    return { agentId: input.agentId, favorite: input.favorite };
  }
}
