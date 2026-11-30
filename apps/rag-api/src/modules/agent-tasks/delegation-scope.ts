export interface DelegationScopeInput {
  originalActor: string;
  /** Tools the original actor may use. */
  actorAllowedTools?: string[];
  /** Tools requested for the delegated task; must be ⊆ actor set when both present. */
  delegatedAllowedTools?: string[];
}

export interface DelegationScopeResult {
  originalActor: string;
  allowedTools: string[];
  narrowed: boolean;
}

/** O03.02 — keep original actor and only shrink tool scope. */
export function narrowDelegationScope(
  input: DelegationScopeInput,
): DelegationScopeResult {
  const originalActor = input.originalActor.trim();
  if (!originalActor) {
    throw new Error('originalActor is required for delegation');
  }
  const actorTools = unique(input.actorAllowedTools);
  const requested = unique(input.delegatedAllowedTools);

  if (actorTools.length && requested.length) {
    const extras = requested.filter((tool) => !actorTools.includes(tool));
    if (extras.length) {
      throw new Error(
        `委派工具超出原始 actor 授权范围：${extras.join('、')}`,
      );
    }
    return {
      originalActor,
      allowedTools: requested,
      narrowed: requested.length < actorTools.length,
    };
  }
  if (actorTools.length) {
    return {
      originalActor,
      allowedTools: actorTools,
      narrowed: false,
    };
  }
  if (requested.length) {
    return {
      originalActor,
      allowedTools: requested,
      narrowed: false,
    };
  }
  return { originalActor, allowedTools: [], narrowed: false };
}

export function encodeDelegationMetadata(meta: {
  originalActor: string;
  allowedTools: string[];
  description: string;
}): string {
  const header = JSON.stringify({
    kind: 'delegation',
    originalActor: meta.originalActor,
    allowedTools: meta.allowedTools,
  });
  return `<!--delegation:${header}-->\n${meta.description}`;
}

export function parseDelegationMetadata(description: string): {
  originalActor?: string;
  allowedTools?: string[];
  description: string;
} {
  const match = /^<!--delegation:(.+)-->\n([\s\S]*)$/.exec(description);
  if (!match) return { description };
  try {
    const parsed = JSON.parse(match[1]!) as {
      originalActor?: string;
      allowedTools?: string[];
    };
    return {
      originalActor:
        typeof parsed.originalActor === 'string'
          ? parsed.originalActor
          : undefined,
      allowedTools: Array.isArray(parsed.allowedTools)
        ? parsed.allowedTools.filter((item): item is string => typeof item === 'string')
        : undefined,
      description: match[2] ?? '',
    };
  } catch {
    return { description };
  }
}

function unique(values?: string[]) {
  return Array.from(
    new Set(
      (values ?? [])
        .map((item) => item.trim())
        .filter((item) => item.length > 0),
    ),
  );
}
