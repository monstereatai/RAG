import { roleSchema } from './production-workflow.shared';
import { PRODUCTION_ROLES, ProductionRole } from './production-workflow.state';

type RoleOutput = ReturnType<typeof roleSchema.parse>;

type StructuredRoleResponse = {
  parsed?: unknown;
  raw: {
    text: string;
    tool_calls?: unknown;
    additional_kwargs?: Record<string, unknown>;
  };
};

function parseJsonText(text: string): unknown {
  const trimmed = text.trim();
  const fenced = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  return JSON.parse(fenced?.[1] ?? trimmed) as unknown;
}

function parseToolArguments(value: unknown, errors: Error[]): unknown {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return undefined;
    try {
      return JSON.parse(trimmed) as unknown;
    } catch (error) {
      errors.push(error as Error);
      return undefined;
    }
  }
  return value;
}

function structuredToolArguments(calls: unknown, errors: Error[]): unknown {
  if (!Array.isArray(calls)) return undefined;
  for (const value of calls) {
    const call = record(value);
    if (!call) continue;
    const directArgs = parseToolArguments(call.args, errors);
    if (directArgs !== undefined) return directArgs;

    const functionCall = record(call.function);
    const functionArgs = parseToolArguments(functionCall?.arguments, errors);
    if (functionArgs !== undefined) return functionArgs;
  }
  return undefined;
}

function record(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function normalizeDescriptionList(value: unknown): unknown {
  if (!Array.isArray(value)) return value;
  return value.map((item) => {
    if (typeof item === 'string') return item;
    const details = record(item);
    if (!details) return JSON.stringify(item) ?? String(item);
    const description = [
      'title',
      'name',
      'description',
      'summary',
      'text',
      'issue',
      'risk',
      'message',
    ]
      .map((key) => details[key])
      .filter((entry): entry is string => typeof entry === 'string')
      .join('：');
    return description || JSON.stringify(details) || String(details);
  });
}

function normalizeComponentArray(value: unknown): unknown {
  if (Array.isArray(value)) return value;
  const component = record(value);
  if (!component) return value;

  const componentFields = [
    'id',
    'type',
    'name',
    'title',
    'description',
    'children',
    'props',
    'component',
  ];
  if (componentFields.some((key) => key in component)) return [component];

  return Object.entries(component).map(([id, item]) => {
    const details = record(item);
    return details
      ? { ...details, id: typeof details.id === 'string' ? details.id : id }
      : {
          id,
          name: id,
          description:
            typeof item === 'string'
              ? item
              : (JSON.stringify(item) ?? String(item)),
        };
  });
}

function normalizeRoleValues(
  value: unknown,
  currentRole: ProductionRole,
): unknown {
  const output = record(value);
  if (!output) return value;

  const normalized: Record<string, unknown> = { ...output };
  if (Array.isArray(output.issues)) {
    normalized.issues = normalizeDescriptionList(output.issues);
  }
  if (Array.isArray(output.downstreamRisks)) {
    normalized.downstreamRisks = normalizeDescriptionList(
      output.downstreamRisks,
    );
  }
  if (Array.isArray(output.claims)) {
    normalized.claims = output.claims.map((item) => {
      const claim = record(item);
      if (!claim) return item;
      return {
        ...claim,
        status:
          claim.status === 'supported' ? 'supported' : 'pending_confirmation',
      };
    });
  }

  if (Array.isArray(output.lowCodeSchemas)) {
    normalized.lowCodeSchemas = output.lowCodeSchemas.map((item) => {
      const schema = record(item);
      if (!schema) return item;
      return {
        ...schema,
        ...(schema.components !== undefined
          ? { components: normalizeComponentArray(schema.components) }
          : {}),
        role: PRODUCTION_ROLES.includes(schema.role as ProductionRole)
          ? schema.role
          : currentRole,
        ...(typeof schema.notes === 'string' && schema.notes.trim()
          ? { notes: [schema.notes] }
          : {}),
        ...Object.fromEntries(
          (['rules', 'checks'] as const)
            .filter((key) => Array.isArray(schema[key]))
            .map((key) => [
              key,
              (schema[key] as unknown[]).map((entry) =>
                typeof entry === 'string' && entry.trim()
                  ? { description: entry }
                  : entry,
              ),
            ]),
        ),
      };
    });
  }

  return normalized;
}

/** Normalize model-friendly values before strict business schema validation. */
export function parseStructuredRoleFallback(
  text: string,
  currentRole: ProductionRole,
): RoleOutput {
  return roleSchema.parse(
    normalizeRoleValues(parseJsonText(text), currentRole),
  );
}

export function parseStructuredRoleResponse(
  response: StructuredRoleResponse,
  currentRole: ProductionRole,
): RoleOutput {
  if (response.parsed !== null && response.parsed !== undefined) {
    return roleSchema.parse(
      normalizeRoleValues(response.parsed, currentRole),
    );
  }

  const toolArgumentErrors: Error[] = [];
  const toolArguments =
    structuredToolArguments(response.raw.tool_calls, toolArgumentErrors) ??
    structuredToolArguments(
      response.raw.additional_kwargs?.tool_calls,
      toolArgumentErrors,
    );
  if (toolArguments !== undefined) {
    return roleSchema.parse(
      normalizeRoleValues(toolArguments, currentRole),
    );
  }

  if (response.raw.text.trim()) {
    return parseStructuredRoleFallback(response.raw.text, currentRole);
  }

  if (toolArgumentErrors.length > 0) throw toolArgumentErrors[0];

  throw new Error(
    '模型未返回结构化岗位结果：tool_calls 参数和文本内容均为空。',
  );
}
