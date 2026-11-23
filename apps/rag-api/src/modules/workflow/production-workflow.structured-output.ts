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

function parseToolArguments(value: unknown): unknown {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed ? (JSON.parse(trimmed) as unknown) : undefined;
  }
  return value;
}

function structuredToolArguments(calls: unknown): unknown {
  if (!Array.isArray(calls)) return undefined;
  for (const value of calls) {
    const call = record(value);
    if (!call) continue;
    const directArgs = parseToolArguments(call.args);
    if (directArgs !== undefined) return directArgs;

    const functionCall = record(call.function);
    const functionArgs = parseToolArguments(functionCall?.arguments);
    if (functionArgs !== undefined) return functionArgs;
  }
  return undefined;
}

function record(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function normalizeDescriptionArrays(
  value: unknown,
  currentRole: ProductionRole,
): unknown {
  const output = record(value);
  if (!output || !Array.isArray(output.lowCodeSchemas)) return value;
  return {
    ...output,
    lowCodeSchemas: (output.lowCodeSchemas as unknown[]).map((item) => {
      const schema = record(item);
      if (!schema) return item;
      return {
        ...schema,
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
    }),
  };
}

/**
 * Keep plain-language rule/check descriptions, then validate the normalized
 * value against the unchanged workflow schema.
 */
export function parseStructuredRoleFallback(
  text: string,
  currentRole: ProductionRole,
): RoleOutput {
  return roleSchema.parse(
    normalizeDescriptionArrays(parseJsonText(text), currentRole),
  );
}

export function parseStructuredRoleResponse(
  response: StructuredRoleResponse,
  currentRole: ProductionRole,
): RoleOutput {
  if (response.parsed !== null && response.parsed !== undefined) {
    return roleSchema.parse(
      normalizeDescriptionArrays(response.parsed, currentRole),
    );
  }

  const toolArguments =
    structuredToolArguments(response.raw.tool_calls) ??
    structuredToolArguments(response.raw.additional_kwargs?.tool_calls);
  if (toolArguments !== undefined) {
    return roleSchema.parse(
      normalizeDescriptionArrays(toolArguments, currentRole),
    );
  }

  if (response.raw.text.trim()) {
    return parseStructuredRoleFallback(response.raw.text, currentRole);
  }

  throw new Error(
    '模型未返回结构化岗位结果：tool_calls 参数和文本内容均为空。',
  );
}
