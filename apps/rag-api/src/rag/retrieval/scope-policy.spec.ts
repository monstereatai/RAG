import { BadRequestException } from '@nestjs/common';
import type { RetrieveOptions } from '../contracts/rag-types';
import {
  isSupplementalEvidenceRestricted,
  isWebFallbackRestricted,
  mergeRetrievalScopes,
  resolveRetrievalScope,
  resolveRetrievalTenantId,
} from './scope-policy';

describe('retrieval scope policy', () => {
  it('preserves request scope when a plan has no filters', () => {
    expect(mergeRetrievalScopes({ projectId: 'project-1' }, {})).toEqual({
      projectId: 'project-1',
    });
  });

  it('rejects conflicting exact filters before a wider retrieval can run', () => {
    expect(() =>
      mergeRetrievalScopes(
        { projectId: 'project-1' },
        { projectId: 'project-2' },
      ),
    ).toThrow(BadRequestException);
  });

  it('intersects effective-time ranges and rejects an empty intersection', () => {
    expect(
      mergeRetrievalScopes(
        {
          effectiveTime: {
            from: '2026-01-01T00:00:00.000Z',
            to: '2026-03-01T00:00:00.000Z',
          },
        },
        {
          effectiveTime: {
            from: '2026-02-01T00:00:00.000Z',
            to: '2026-04-01T00:00:00.000Z',
          },
        },
      ),
    ).toEqual({
      effectiveTime: {
        from: '2026-02-01T00:00:00.000Z',
        to: '2026-03-01T00:00:00.000Z',
      },
    });
    expect(() =>
      mergeRetrievalScopes(
        {
          effectiveTime: {
            from: '2026-01-01T00:00:00.000Z',
            to: '2026-02-01T00:00:00.000Z',
          },
        },
        {
          effectiveTime: {
            from: '2026-02-01T00:00:00.000Z',
            to: '2026-03-01T00:00:00.000Z',
          },
        },
      ),
    ).toThrow(BadRequestException);
  });

  it('resolves scope restrictions from execution plan and RequestContext', () => {
    const executionPlan = {
      planVersion: 2 as const,
      sourcePolicy: 'local_only' as const,
      queries: [],
      profile: {
        intent: 'lookup' as const,
        candidateDepth: 8,
        finalTopK: 4,
        neighborWindow: 0,
        sameSectionLimit: 0,
        contextCharacterBudget: 3_500,
        maxChunksPerDocument: 2,
      },
      useGraph: false,
      scope: {},
      scopeRestricted: false,
      reasonCode: 'internal_evidence_required' as const,
    };
    const options = {
      requestContext: {
        executionPlan,
        scope: { projectId: 'project-1' },
      },
    } as RetrieveOptions;

    expect(resolveRetrievalScope(options)).toEqual({ projectId: 'project-1' });
    expect(isSupplementalEvidenceRestricted(options)).toBe(true);
    expect(isWebFallbackRestricted(options)).toBe(true);
  });

  it('uses the RequestContext tenant and rejects conflicting tenant sources', () => {
    const options = {
      tenantId: 'tenant-1',
      requestContext: { tenantId: 'tenant-1' },
    } as RetrieveOptions;
    expect(resolveRetrievalTenantId(options)).toBe('tenant-1');
    expect(
      resolveRetrievalTenantId({
        requestContext: { tenantId: 'tenant-2' },
      } as RetrieveOptions),
    ).toBe('tenant-2');
    expect(() =>
      resolveRetrievalTenantId({
        tenantId: 'tenant-1',
        requestContext: { tenantId: 'tenant-2' },
      } as RetrieveOptions),
    ).toThrow(BadRequestException);
  });
});
