import {
  CanActivate,
  ExecutionContext,
  Injectable,
  ForbiddenException,
  Optional,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ConfigService } from '@nestjs/config';
import { AuthService } from '../../modules/auth/auth.service';
import { ApiTokenService } from '../../modules/auth/api-token.service';
import { JwtPayload } from '../interfaces/api-response.interface';
import { SseTicketService } from '../../modules/auth/sse-ticket.service';
import { API_SCOPES_KEY } from '../decorators/api-scopes.decorator';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator';
import { IamService } from '../../modules/iam/iam.service';

/**
 * JWT 认证守卫
 *
 * 从 Authorization: Bearer <token> 提取 token，
 * 用 AuthService.verifyToken 验签并注入 payload 到 request.user。
 *
 * 用法：在 Controller 上加 @UseGuards(JwtAuthGuard)
 */
@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly authService: AuthService,
    private readonly apiTokenService: ApiTokenService,
    private readonly sseTicketService: SseTicketService,
    private readonly reflector: Reflector,
    private readonly configService: ConfigService,
    @Optional() private readonly iamService?: IamService,
  ) {
    if (
      this.getNodeEnv() === 'production' &&
      this.configService.get<boolean>('auth.enforceIam') === false
    ) {
      throw new Error('AUTH_ENFORCE_IAM=false is not allowed in production');
    }
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    // gRPC 等非 HTTP 上下文由各自的认证实现处理，不能在这里读取 HTTP request。
    if (context.getType() !== 'http') return true;

    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;
    return this.authenticateHttp(context);
  }

  // Route guards that own authentication must still verify the caller on @Public routes.
  async authenticateHttp(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<{
      headers: { authorization?: string };
      query?: { ticket?: string };
      user?: JwtPayload;
    }>();

    const ticket = request.query?.ticket;
    let payload: JwtPayload | null = null;
    if (ticket) {
      payload = await this.sseTicketService.consume(ticket);
      if (!payload) {
        throw new UnauthorizedException('missing or invalid stream ticket');
      }
    }

    const token = this.extractBearerToken(request);
    if (!payload && !token) {
      throw new UnauthorizedException('missing or invalid bearer token');
    }

    if (!payload && token) {
      try {
        payload = await this.authService.verifyToken(token);
      } catch {
        payload = await this.apiTokenService.verifyApiToken(token);
      }
    }

    // refresh token 仅可用于 /auth/refresh 换发，禁止访问业务接口；
    // 双 token 机制上线前的旧 token 无 type 字段，视为 access 放行
    if (payload?.type === 'refresh') {
      throw new UnauthorizedException(
        'refresh token cannot access business APIs',
      );
    }

    const authenticatedPayload = payload as JwtPayload;
    const enforceIam =
      this.configService.get<boolean>('auth.enforceIam') === true ||
      this.getNodeEnv() === 'production';
    if (
      this.configService.get<boolean>('auth.requireTenantContext') === true &&
      authenticatedPayload.authType !== 'service' &&
      !authenticatedPayload.tenantId?.trim()
    ) {
      throw new ForbiddenException('tenant context is required');
    }
    request.user = authenticatedPayload;

    const requiredScopes = this.reflector.getAllAndOverride<string[]>(
      API_SCOPES_KEY,
      [context.getHandler(), context.getClass()],
    );

    // API scope 解决调用方最小权限，IAM 解决用户在租户内是否有成员权限。
    // 两者不能互相替代：服务令牌走 ServiceTokenGuard，不进入这里。
    if (
      enforceIam &&
      authenticatedPayload.authType !== 'service' &&
      requiredScopes?.length
    ) {
      const tenantId = authenticatedPayload.tenantId?.trim();
      if (!tenantId || !this.iamService) {
        throw new ForbiddenException('IAM tenant membership is required');
      }
      for (const permission of requiredScopes) {
        const allowed = await this.iamService.hasPermission(
          authenticatedPayload.userId,
          permission,
          tenantId,
        );
        if (!allowed) {
          throw new ForbiddenException(
            `IAM permission is insufficient: ${permission}`,
          );
        }
      }
    }

    if (
      requiredScopes?.length &&
      authenticatedPayload.authType === 'api-token' &&
      !requiredScopes.every((required) =>
        (authenticatedPayload.scopes ?? []).some((granted) =>
          this.scopeMatches(granted, required),
        ),
      )
    ) {
      throw new ForbiddenException('api token scope is insufficient');
    }

    return true;
  }

  private scopeMatches(granted: string, required: string): boolean {
    const normalizedGranted = granted.trim();
    if (!normalizedGranted) return false;
    if (normalizedGranted === '*' || normalizedGranted === required)
      return true;
    if (normalizedGranted.endsWith('*')) {
      return required.startsWith(normalizedGranted.slice(0, -1));
    }
    return false;
  }

  private extractBearerToken(request: {
    headers: { authorization?: string };
    query?: { ticket?: string };
  }): string | null {
    const authorization = request.headers.authorization;
    if (authorization) {
      const [type, token] = authorization.split(' ');
      if (type === 'Bearer' && token) {
        return token;
      }
    }

    return null;
  }

  private getNodeEnv(): string {
    const configured = this.configService.get<unknown>('nodeEnv');
    const nodeEnv =
      typeof configured === 'string'
        ? configured
        : (process.env.NODE_ENV ?? 'development');
    return nodeEnv.trim().toLowerCase();
  }
}
