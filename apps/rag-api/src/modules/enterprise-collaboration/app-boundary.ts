/**
 * A06 — employee / admin / debug surface boundaries (reuse AdminShell + roles guards).
 */

export type AppSurface = 'employee' | 'admin' | 'debug';

export interface AppRouteBoundary {
  path: string;
  surface: AppSurface;
  roles: string[];
  legacyAliases?: string[];
}

export const DEFAULT_APP_BOUNDARIES: AppRouteBoundary[] = [
  {
    path: '/qa-ops',
    surface: 'employee',
    roles: ['employee', 'admin', 'tenant_admin'],
    legacyAliases: ['/chat', '/workbench'],
  },
  {
    path: '/agent-ops',
    surface: 'admin',
    roles: ['admin', 'tenant_admin'],
  },
  {
    path: '/agent-ops/digital-employees',
    surface: 'admin',
    roles: ['admin', 'tenant_admin'],
  },
  {
    path: '/search-ops',
    surface: 'admin',
    roles: ['admin', 'tenant_admin'],
  },
  {
    path: '/debug/authz',
    surface: 'debug',
    roles: ['tenant_admin', 'security_auditor'],
  },
];

export function resolveRouteBoundary(
  path: string,
  catalog: AppRouteBoundary[] = DEFAULT_APP_BOUNDARIES,
): AppRouteBoundary | undefined {
  const normalized = path.replace(/\/+$/, '') || '/';
  const direct = catalog.find((r) => r.path === normalized);
  if (direct) return direct;
  return catalog.find((r) =>
    (r.legacyAliases ?? []).some((alias) => alias === normalized),
  );
}

export function assertSurfaceAccess(input: {
  path: string;
  roles: string[];
  catalog?: AppRouteBoundary[];
}): { allowed: boolean; surface?: AppSurface; reason?: string } {
  const boundary = resolveRouteBoundary(input.path, input.catalog);
  if (!boundary) {
    return { allowed: false, reason: 'unknown_route' };
  }
  const ok = boundary.roles.some((role) => input.roles.includes(role));
  if (!ok) {
    return {
      allowed: false,
      surface: boundary.surface,
      reason: 'role_denied',
    };
  }
  return { allowed: true, surface: boundary.surface };
}

export function rewriteLegacyDeepLink(path: string): string {
  const boundary = resolveRouteBoundary(path);
  if (!boundary) return path;
  if ((boundary.legacyAliases ?? []).includes(path.replace(/\/+$/, '') || '/')) {
    return boundary.path;
  }
  return path;
}
