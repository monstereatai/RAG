import { createHash } from 'node:crypto';
import type { ProductionWorkflowQuery } from '../production-workflow.query';
import type {
  ProductionStageResult,
  ProductionWorkflowStateType,
} from '../production-workflow.state';
import { dependenciesForProductionRole } from '../production-workflow.plan';
import { buildProductionRoleSystemPrompt } from '../production-role.prompts';
import type { ProductionRole } from '../production-workflow.state';

/** 当前工作区本地可执行的检查；其余必测项由独立 CI 执行。 */
export const DELIVERY_LOCAL_CHECK_NAMES = ['lint', 'test', 'build'] as const;
export const DELIVERY_CHECK_NAMES = [
  'lint',
  'test',
  'build',
  'typecheck',
  'unit',
  'integration',
  'api',
  'e2e',
  'contract',
  'smoke',
] as const;
export type DeliveryCheckName = (typeof DELIVERY_CHECK_NAMES)[number];
export type DeliveryLocalCheckName =
  (typeof DELIVERY_LOCAL_CHECK_NAMES)[number];

export function isLocalDeliveryCheck(name: string): boolean {
  return (DELIVERY_LOCAL_CHECK_NAMES as readonly string[]).includes(name);
}

export type DeliverySource =
  | {
      kind: 'repository';
      provider: 'github' | 'gitee' | 'gitlab';
      repositoryId: string;
    }
  | { kind: 'artifact'; artifactId: string };

// 岗位负责提供能力和产物。技术契约由主流程汇总，运营沿用 V1 的交付职责。
const capabilities = {
  product: 'requirements',
  design: 'ui',
  frontend: 'frontend',
  backend: 'backend',
  qa: 'acceptance',
  operations: 'release',
} as const satisfies Record<ProductionRole, string>;

export function runtimeProfile(roles: ProductionRole[]) {
  const coding = roles.filter(
    (role) => role === 'frontend' || role === 'backend',
  );
  return {
    skills: [
      ...roles.map((role) => capabilities[role]),
      ...(coding.length ? ['technical-design'] : []),
    ],
    coding,
  };
}

type Handoff = Awaited<ReturnType<ProductionWorkflowQuery['handoffManifest']>>;
export interface ChangeScope {
  baseCommit: string;
  acceptanceIds: readonly string[];
  writePaths: readonly string[];
  requiredChecks: readonly string[];
  source?: DeliverySource;
  /** 多岗位工作流中选择本次 change 的执行岗位；缺省取首个编码岗位。 */
  role?: 'frontend' | 'backend';
}

function entries(values: readonly string[], label: string) {
  const normalized = [...new Set(values.map((v) => v.trim()))].sort();
  if (!normalized.length || !normalized[0])
    throw new Error(`Incomplete ${label}`);
  return Object.freeze(normalized);
}

function normalizeSource(source: DeliverySource | undefined) {
  if (!source) return undefined;
  if (source.kind === 'artifact') {
    const artifactId = source.artifactId.trim();
    if (!/^[\w.-]{1,128}$/.test(artifactId))
      throw new Error('Invalid artifact source');
    return Object.freeze({ kind: 'artifact' as const, artifactId });
  }
  if (
    !['github', 'gitee', 'gitlab'].includes(source.provider) ||
    !/^[\w.-]{1,80}$/.test(source.repositoryId.trim())
  )
    throw new Error('Invalid repository source');
  return Object.freeze({
    kind: 'repository' as const,
    provider: source.provider,
    repositoryId: source.repositoryId.trim(),
  });
}

const PROTECTED_PATH_SEGMENTS = new Set(['.git', 'node_modules']);
const PROTECTED_FILE_NAMES = new Set(['.env', 'package.json', '.npmrc']);

export function isProtectedPath(path: string) {
  const lower = path.toLowerCase();
  const segments = lower.split('/');
  if (segments.some((segment) => PROTECTED_PATH_SEGMENTS.has(segment)))
    return true;
  if (
    segments.some(
      (segment) =>
        segment === '.env' ||
        segment.startsWith('.env.') ||
        segment.endsWith('.pem') ||
        segment.endsWith('.key') ||
        segment.endsWith('.p12'),
    )
  )
    return true;
  if (lower === '.github/workflows' || lower.startsWith('.github/workflows/'))
    return true;
  return (
    PROTECTED_FILE_NAMES.has(segments.at(-1) ?? '') ||
    lower.startsWith('.github/workflows/')
  );
}

export function isPathWithinScope(path: string, writePaths: readonly string[]) {
  const normalized = path.trim();
  if (
    !normalized ||
    normalized.startsWith('/') ||
    normalized.includes('\\') ||
    normalized.includes('\0') ||
    normalized
      .split('/')
      .some((segment) => !segment || segment === '.' || segment === '..') ||
    isProtectedPath(normalized)
  )
    return false;
  return writePaths.some(
    (scope) => normalized === scope || normalized.startsWith(`${scope}/`),
  );
}

function normalizeWritePaths(values: readonly string[]) {
  const paths = entries(values, 'write scope');
  for (const path of paths) {
    if (
      path.includes('\\') ||
      path.includes(':') ||
      path.includes('\0') ||
      path.includes('*') ||
      path.includes('?') ||
      path.startsWith('/') ||
      path
        .split('/')
        .some((segment) => !segment || segment === '.' || segment === '..') ||
      isProtectedPath(path)
    )
      throw new Error('Invalid write scope');
  }
  return paths;
}

function normalizeChecks(values: readonly string[]) {
  const checks = entries(values, 'required checks');
  if (
    checks.some(
      (check) => !DELIVERY_CHECK_NAMES.includes(check as DeliveryCheckName),
    )
  )
    throw new Error('Unsupported required check');
  return checks;
}

// 交接包保留全文。Spec 只引用已审核版本，避免将可变对象带入 Worker。
export function buildChangeSpec(handoff: Handoff, scope: ChangeScope) {
  const { context, manifest, threadId, contentHash } = handoff;
  const recomputedContentHash = createHash('sha256')
    .update(
      JSON.stringify({
        threadId,
        projectId: handoff.projectId,
        stages: manifest.stages,
        markdown: handoff.markdown,
      }),
    )
    .digest('hex');
  if (
    !threadId ||
    !contentHash ||
    recomputedContentHash !== contentHash ||
    manifest.contentHash !== contentHash ||
    !Number.isSafeInteger(context.revisionNumber) ||
    context.revisionNumber < 1 ||
    !manifest.stages.length ||
    manifest.stages.some((s) => s.reviewStatus !== 'approved') ||
    !scope.baseCommit.trim() ||
    scope.baseCommit.length > 128
  )
    throw new Error('Invalid approved handoff');
  const writePaths = normalizeWritePaths(scope.writePaths);
  const acceptanceIds = entries(scope.acceptanceIds, 'acceptance scope');
  const requiredChecks = normalizeChecks(scope.requiredChecks);
  const approvedAcceptanceIds = new Set(
    context.stages
      .flatMap((stage) => stage.lowCodeSchemas ?? [])
      .filter((schema) => schema.kind === 'acceptanceSchema')
      .flatMap((schema) => schema.checks ?? [])
      .map((check) => (typeof check.id === 'string' ? check.id.trim() : ''))
      .filter(Boolean),
  );
  if (
    approvedAcceptanceIds.size > 0 &&
    acceptanceIds.some((id) => !approvedAcceptanceIds.has(id))
  )
    throw new Error('Unknown acceptance item');
  const source = normalizeSource(scope.source);
  const responsibilities = manifest.selectedRoles.filter(
    (role): role is 'frontend' | 'backend' =>
      role === 'frontend' || role === 'backend',
  );
  const executorRole = scope.role ?? responsibilities[0];
  if (!executorRole || !responsibilities.includes(executorRole)) {
    throw new Error('Invalid executor role');
  }
  const body = {
    changeId: threadId,
    revision: context.revisionNumber,
    baseCommit: scope.baseCommit.trim(),
    acceptanceIds,
    writePaths,
    requiredChecks,
    handoffDigest: contentHash,
    responsibilities: Object.freeze(responsibilities),
    executorRole,
    ...(source ? { source } : {}),
    sources: Object.freeze(
      manifest.stages.map((stage) =>
        Object.freeze({
          role: stage.role,
          revision: stage.revision,
          artifactId: stage.generatedArtifact?.id,
          schemaDigest: stage.schemaSha256,
          evidenceDigest: stage.evidenceSha256,
          ...(context.stages.find((item) => item.role === stage.role)
            ?.promptVersion
            ? {
                promptVersion: context.stages.find(
                  (item) => item.role === stage.role,
                )?.promptVersion,
              }
            : {}),
          ...(context.stages.find((item) => item.role === stage.role)
            ?.instructionDigest
            ? {
                instructionDigest: context.stages.find(
                  (item) => item.role === stage.role,
                )?.instructionDigest,
              }
            : {}),
        }),
      ),
    ),
  };
  return Object.freeze({ ...body, digest: specDigest(body) });
}

export type ChangeSpec = ReturnType<typeof buildChangeSpec>;

/** Stable key ordering keeps a digest reproducible across processes and JSON round-trips. */
function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .filter(([, item]) => item !== undefined)
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([key, item]) => [key, canonicalize(item)]),
    );
  }
  return value;
}

function specDigest(body: object) {
  return createHash('sha256')
    .update(JSON.stringify(canonicalize(body)))
    .digest('hex');
}

export function verifySpec({ digest, ...body }: ChangeSpec) {
  if (digest === specDigest(body)) return true;
  // 兼容脚手架阶段按插入顺序生成的历史摘要；仍然校验全部字段内容。
  return (
    digest === createHash('sha256').update(JSON.stringify(body)).digest('hex')
  );
}

export function roleInstructions(role: ProductionRole) {
  const prompt = buildProductionRoleSystemPrompt(role);
  return runtimeProfile([role]).skills.includes('technical-design')
    ? prompt +
        '\n核对接口字段、错误语义与兼容性，未确认的契约差异列入待确认事项。'
    : prompt;
}

/** 与基础 promptVersion 分开记录，实际注入的附加岗位指令也必须可追溯。 */
export function roleInstructionDigest(role: ProductionRole) {
  return createHash('sha256').update(roleInstructions(role)).digest('hex');
}

export function roleContext(
  role: ProductionRole,
  state: ProductionWorkflowStateType,
) {
  const dependencies = dependenciesForProductionRole(role, state.selectedRoles);
  const previousResults = dependencies.flatMap((key) => {
    const result = state.results[key];
    // 旧 checkpoint 可能没有 reviewStatus；已完成批次的历史结果按已审核兼容。
    const approved =
      result?.reviewStatus === 'approved' ||
      (!result?.reviewStatus &&
        (state.completedRoles.includes(key) || state.status === 'completed'));
    if (!result || !approved) return [];
    return [
      {
        role: result.role,
        summary: result.summary,
        deliverables: result.deliverables.map(({ type, title, markdown }) => ({
          type,
          title,
          markdownExcerpt: markdown.slice(0, 2000),
        })),
        claims: result.claims,
        issues: result.issues,
        downstreamRisks: result.downstreamRisks,
        riskLevel: result.riskLevel,
      },
    ];
  });
  return {
    dependencies,
    previousResults,
    skills: runtimeProfile([role]).skills,
  };
}

export function evidenceRefs(result: Pick<ProductionStageResult, 'evidence'>) {
  return result.evidence.map(({ id, docId, chunkIndex, docVersion }) => ({
    id,
    docId,
    chunkIndex,
    docVersion,
  }));
}

/**
 * 区分“只读插件按策略不写 Artifact”和“应写失败/运行中被撤权”。
 * 返回值非空时，当前岗位必须进入修订而不是假装可审批。
 */
export function artifactPublishError(input: {
  initialPluginTools: readonly string[];
  toolExecutions: ReadonlyArray<{
    tool: string;
    status: 'success' | 'degraded' | 'failed' | 'blocked';
  }>;
}) {
  const attempt = [...input.toolExecutions]
    .reverse()
    .find((item) => item.tool === 'artifact_generate');
  const initiallyAllowed =
    input.initialPluginTools.length === 0 ||
    input.initialPluginTools.includes('artifact_generate');
  if (attempt?.status === 'blocked' && !initiallyAllowed) return null;
  return '交付物生成失败，请检查工具授权或服务可用性。';
}

// 旧检查点只能收缩权限。重放时不能自动获得新插件授权。
export async function currentTools(
  state: Pick<
    ProductionWorkflowStateType,
    'pluginKeys' | 'pluginTools' | 'tenantId'
  >,
  plugins:
    | Pick<
        import('../../plugin-runtime/plugin-runtime.service').PluginRuntimeService,
        'resolve'
      >
    | undefined,
  requested: readonly string[],
) {
  const initial = new Set(state.pluginTools);
  if (!plugins) return requested.filter((tool) => initial.has(tool));
  try {
    const live = await plugins.resolve(
      state.pluginKeys,
      'production',
      [],
      state.tenantId,
    );
    return requested.filter(
      (tool) => initial.has(tool) && live.toolNames.includes(tool),
    );
  } catch {
    // 插件停用、依赖丢失或目录不可用时交由原工具策略记录拒绝原因。
    return [];
  }
}
