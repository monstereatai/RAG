export interface WorkflowArtifactVersionMetadata {
  parentArtifactId?: string;
  version?: number;
}

export function readWorkflowArtifactVersionMetadata(
  value: unknown,
): WorkflowArtifactVersionMetadata {
  let metadata = value;
  if (typeof metadata === 'string') {
    try {
      metadata = JSON.parse(metadata) as unknown;
    } catch {
      return {};
    }
  }
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) {
    return {};
  }

  const record = metadata as Record<string, unknown>;
  const parentArtifactId =
    typeof record.parentArtifactId === 'string' &&
    record.parentArtifactId.trim().length > 0 &&
    record.parentArtifactId.length <= 64
      ? record.parentArtifactId
      : undefined;
  const version =
    typeof record.version === 'number' &&
    Number.isSafeInteger(record.version) &&
    record.version > 0
      ? record.version
      : undefined;

  return {
    ...(parentArtifactId ? { parentArtifactId } : {}),
    ...(version ? { version } : {}),
  };
}
