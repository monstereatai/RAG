import { BadRequestException } from '@nestjs/common';
import type { RetrievalScope } from '../evidence/retrieval.types';
import type { RetrieveOptions } from '../contracts/rag-types';

/**
 * Preserve request filters when applying a plan; a plan may narrow a request,
 * but it must not erase a caller-supplied project or other retrieval scope.
 */
export function mergeRetrievalScopes(
  requestScope?: RetrievalScope,
  plannedScope?: RetrievalScope,
): RetrievalScope | undefined {
  if (!requestScope) return plannedScope;
  if (!plannedScope) return requestScope;

  const merged: RetrievalScope = { ...plannedScope, ...requestScope };
  const stringKeys = [
    'projectId',
    'activityId',
    'region',
    'locale',
    'channel',
    'role',
    'documentType',
  ] as const;
  for (const key of stringKeys) {
    const requestValue = requestScope[key];
    const plannedValue = plannedScope[key];
    if (
      requestValue !== undefined &&
      plannedValue !== undefined &&
      requestValue !== plannedValue
    ) {
      throw new BadRequestException(`retrieval scope conflict for ${key}`);
    }
    if (requestValue !== undefined) merged[key] = requestValue;
    else if (plannedValue !== undefined) merged[key] = plannedValue;
  }

  const requestTime = requestScope.effectiveTime;
  const plannedTime = plannedScope.effectiveTime;
  if (requestTime && plannedTime) {
    const from = Math.max(
      Date.parse(requestTime.from),
      Date.parse(plannedTime.from),
    );
    const to = Math.min(Date.parse(requestTime.to), Date.parse(plannedTime.to));
    if (!Number.isFinite(from) || !Number.isFinite(to) || from >= to) {
      throw new BadRequestException(
        'retrieval scope time ranges do not overlap',
      );
    }
    merged.effectiveTime = {
      from: new Date(from).toISOString(),
      to: new Date(to).toISOString(),
    };
  } else {
    const effectiveTime = requestTime ?? plannedTime;
    if (effectiveTime) merged.effectiveTime = effectiveTime;
    else delete merged.effectiveTime;
  }

  if (
    requestScope.includeDeprecated === false ||
    plannedScope.includeDeprecated === false
  ) {
    merged.includeDeprecated = false;
  } else {
    const includeDeprecated =
      requestScope.includeDeprecated ?? plannedScope.includeDeprecated;
    if (includeDeprecated !== undefined) {
      merged.includeDeprecated = includeDeprecated;
    } else {
      delete merged.includeDeprecated;
    }
  }
  return merged;
}

export function resolveRetrievalScope(
  options: Pick<RetrieveOptions, 'scope' | 'requestContext' | 'executionPlan'>,
  plannedScope?: RetrievalScope,
): RetrievalScope | undefined {
  const requestScope = mergeRetrievalScopes(
    options.requestContext?.scope,
    options.scope,
  );
  const optionPlanScope = mergeRetrievalScopes(
    options.requestContext?.executionPlan.scope,
    options.executionPlan?.scope,
  );
  return mergeRetrievalScopes(
    requestScope,
    mergeRetrievalScopes(optionPlanScope, plannedScope),
  );
}

export function resolveRetrievalTenantId(
  options: Pick<RetrieveOptions, 'tenantId' | 'requestContext'>,
): string | undefined {
  const optionTenantId = options.tenantId?.trim();
  const contextTenantId = options.requestContext?.tenantId?.trim();
  if (optionTenantId && contextTenantId && optionTenantId !== contextTenantId) {
    throw new BadRequestException('retrieval tenant context conflict');
  }
  return optionTenantId || contextTenantId || undefined;
}

export function hasExplicitDocumentScope(scope?: RetrievalScope): boolean {
  return Boolean(
    scope?.projectId?.trim() ||
    scope?.activityId?.trim() ||
    scope?.region?.trim() ||
    scope?.locale?.trim() ||
    scope?.channel?.trim() ||
    scope?.documentType?.trim() ||
    scope?.effectiveTime,
  );
}

export function isSupplementalEvidenceRestricted(
  options: RetrieveOptions,
): boolean {
  const scope = resolveRetrievalScope(options);
  if (
    options.executionPlan?.scopeRestricted === true ||
    options.requestContext?.executionPlan.scopeRestricted === true ||
    Boolean(options.tenantId?.trim()) ||
    Boolean(options.requestContext?.tenantId?.trim())
  ) {
    return true;
  }
  return Boolean(hasExplicitDocumentScope(scope) || scope?.role?.trim());
}

export function isWebFallbackRestricted(options: RetrieveOptions): boolean {
  const scope = resolveRetrievalScope(options);
  return Boolean(
    options.executionPlan?.scopeRestricted ||
    options.requestContext?.executionPlan.scopeRestricted ||
    hasExplicitDocumentScope(scope) ||
    scope?.role?.trim(),
  );
}
