import { createHash } from 'node:crypto';
import {
  artifactPublishError,
  buildChangeSpec,
  currentTools,
  isPathWithinScope,
  roleContext,
  roleInstructions,
  verifySpec,
} from './runtime';
import type { ProductionWorkflowQuery } from '../production-workflow.query';

type Handoff = Awaited<ReturnType<ProductionWorkflowQuery['handoffManifest']>>;

function sha256(value: string) {
  return createHash('sha256').update(value).digest('hex');
}

function makeHandoff(): Handoff {
  const stages = [
    {
      role: 'frontend' as const,
      revision: 3,
      reviewStatus: 'approved' as const,
      evidenceCoverage: 1,
      generatedArtifact: {
        id: 'artifact-fe',
        title: 'frontend',
        kind: 'markdown',
        status: 'ready',
      },
      schemaSha256: sha256('schema-fe'),
      evidenceSha256: sha256('evidence-fe'),
    },
  ];
  const markdown = '# handoff';
  const contentHash = sha256(
    JSON.stringify({
      threadId: 'thread-1',
      projectId: 'project-1',
      stages,
      markdown,
    }),
  );
  return {
    formatVersion: 1,
    artifactName: 'project-1-handoff',
    threadId: 'thread-1',
    projectId: 'project-1',
    contentHash,
    context: {
      threadId: 'thread-1',
      revisionNumber: 3,
      runId: 'run-1',
      projectId: 'project-1',
      status: 'completed',
      selectedRoles: ['product', 'frontend', 'backend', 'qa'],
      completedRoles: ['product', 'frontend', 'backend', 'qa'],
      brief: '需求',
      stages: [
        {
          role: 'qa',
          revision: 3,
          reviewStatus: 'approved',
          summary: '验收',
          deliverables: [],
          lowCodeSchemas: [
            {
              schemaVersion: 1,
              role: 'qa',
              kind: 'acceptanceSchema',
              title: '验收',
              source: 'llm',
              checks: [{ id: 'AC-01', name: '可用' }],
            },
          ],
          evidence: [],
        },
        {
          role: 'frontend',
          revision: 3,
          reviewStatus: 'approved',
          summary: '前端',
          deliverables: [],
          lowCodeSchemas: [],
          evidence: [],
          promptVersion: 'prompt-v3',
        },
      ],
    },
    manifest: {
      contentHash,
      selectedRoles: ['product', 'frontend', 'backend', 'qa'],
      completedRoles: ['product', 'frontend', 'backend', 'qa'],
      stages,
    },
    markdown,
    schemas: [],
    citations: [],
  } as unknown as Handoff;
}

const scope = {
  baseCommit: 'a'.repeat(40),
  acceptanceIds: ['AC-01'],
  writePaths: ['src/page'],
  requiredChecks: ['lint', 'test'],
  source: {
    kind: 'repository' as const,
    provider: 'github' as const,
    repositoryId: '12345',
  },
};

describe('delivery runtime', () => {
  it('limits tool access to requested, initially granted and currently available tools', async () => {
    const state = {
      pluginKeys: ['p'],
      pluginTools: ['read', 'write', 'other'],
      tenantId: 't',
    };
    const resolve = jest
      .fn()
      .mockResolvedValueOnce({ toolNames: ['read', 'new', 'other'] })
      .mockRejectedValueOnce(new Error('disabled'));
    const check = () =>
      currentTools(state, { resolve }, ['read', 'write', 'new']);
    await expect(check()).resolves.toEqual(['read']);
    expect(resolve).toHaveBeenCalledWith(['p'], 'production', [], 't');
    await expect(check()).resolves.toEqual([]);
  });

  it('loads technical design guidance for coding roles only', () => {
    expect(roleInstructions('frontend')).toContain('错误语义');
    expect(roleInstructions('product')).not.toContain('错误语义');
  });

  it('builds a deterministic, frozen spec bound to the approved handoff', () => {
    const first = buildChangeSpec(makeHandoff(), {
      ...scope,
      writePaths: ['src/z', 'src/a'],
      acceptanceIds: ['AC-01', 'AC-01'],
    });
    const second = buildChangeSpec(makeHandoff(), {
      ...scope,
      writePaths: ['src/a', 'src/z'],
      requiredChecks: ['test', 'lint'],
    });
    expect(first.digest).toBe(second.digest);
    expect(first.writePaths).toEqual(['src/a', 'src/z']);
    expect(first.requiredChecks).toEqual(['lint', 'test']);
    expect(first.responsibilities).toEqual(['frontend', 'backend']);
    expect(first.executorRole).toBe('frontend');
    expect(
      buildChangeSpec(makeHandoff(), { ...scope, role: 'backend' })
        .executorRole,
    ).toBe('backend');
    expect(first.sources[0]).toMatchObject({
      role: 'frontend',
      revision: 3,
      promptVersion: 'prompt-v3',
    });
    expect(Object.isFrozen(first)).toBe(true);
    expect(Object.isFrozen(first.writePaths)).toBe(true);
    expect(verifySpec(first)).toBe(true);
    expect(verifySpec({ ...first, writePaths: ['src/other'] })).toBe(false);
  });

  it('rejects invalid scopes, unapproved acceptance items and unsafe paths', () => {
    const handoff = makeHandoff();
    expect(() =>
      buildChangeSpec(handoff, { ...scope, baseCommit: ' ' }),
    ).toThrow('Invalid approved handoff');
    expect(() =>
      buildChangeSpec(handoff, { ...scope, acceptanceIds: ['AC-99'] }),
    ).toThrow('Unknown acceptance item');
    expect(() =>
      buildChangeSpec(handoff, { ...scope, writePaths: ['../outside'] }),
    ).toThrow('Invalid write scope');
    expect(() =>
      buildChangeSpec(handoff, { ...scope, writePaths: ['.env'] }),
    ).toThrow('Invalid write scope');
    expect(() =>
      buildChangeSpec(handoff, { ...scope, writePaths: ['package.json'] }),
    ).toThrow('Invalid write scope');
    expect(() =>
      buildChangeSpec(handoff, { ...scope, writePaths: ['src/*'] }),
    ).toThrow('Invalid write scope');
    expect(() =>
      buildChangeSpec(handoff, {
        ...scope,
        requiredChecks: ['custom-check'],
      }),
    ).toThrow('Unsupported required check');
    expect(() =>
      buildChangeSpec(handoff, {
        ...scope,
        source: {
          kind: 'repository',
          provider: 'github',
          repositoryId: '../repo',
        },
      }),
    ).toThrow('Invalid repository source');
  });

  it('rejects a handoff whose content hash does not match its content', () => {
    const handoff = makeHandoff();
    expect(() =>
      buildChangeSpec(
        { ...handoff, markdown: `${handoff.markdown}\ntampered` },
        scope,
      ),
    ).toThrow('Invalid approved handoff');
  });

  it('only lets changed paths stay within the approved write scope', () => {
    expect(isPathWithinScope('src/page/view.ts', ['src/page'])).toBe(true);
    expect(isPathWithinScope('src/other.ts', ['src/page'])).toBe(false);
    expect(isPathWithinScope('src/page/../other.ts', ['src/page'])).toBe(false);
    expect(isPathWithinScope('src/page/.env', ['src/page'])).toBe(false);
    expect(isPathWithinScope('src/page/package.json', ['src/page'])).toBe(
      false,
    );
    // 依赖安装生成的锁文件只有在 Spec 显式批准时才可进入候选。
    expect(isPathWithinScope('package-lock.json', ['src'])).toBe(false);
    expect(
      buildChangeSpec(makeHandoff(), {
        ...scope,
        writePaths: ['src', 'package-lock.json'],
      }).writePaths,
    ).toContain('package-lock.json');
  });

  it('keeps approved dependencies for legacy checkpoints without reviewStatus', () => {
    const context = roleContext('backend', {
      selectedRoles: ['product', 'backend'],
      completedRoles: ['product'],
      results: {
        product: {
          role: 'product',
          revision: 1,
          summary: 'legacy result',
          deliverables: [],
          claims: [],
          issues: [],
          downstreamRisks: [],
          riskLevel: 'low',
          evidence: [],
          evidenceCoverage: 1,
        },
      },
      status: 'completed',
    } as never);
    expect(context.dependencies).toEqual(['product']);
    expect(context.previousResults).toHaveLength(1);
  });

  it('distinguishes review-only plugins from revoked or failed artifact writes', () => {
    expect(
      artifactPublishError({
        initialPluginTools: ['product_knowledge_search'],
        toolExecutions: [{ tool: 'artifact_generate', status: 'blocked' }],
      }),
    ).toBeNull();
    expect(
      artifactPublishError({
        initialPluginTools: ['product_knowledge_search', 'artifact_generate'],
        toolExecutions: [{ tool: 'artifact_generate', status: 'blocked' }],
      }),
    ).toContain('交付物生成失败');
    expect(
      artifactPublishError({
        initialPluginTools: ['product_knowledge_search'],
        toolExecutions: [{ tool: 'artifact_generate', status: 'failed' }],
      }),
    ).toContain('交付物生成失败');
    expect(
      artifactPublishError({
        initialPluginTools: ['product_knowledge_search'],
        toolExecutions: [],
      }),
    ).toContain('交付物生成失败');
  });
});
