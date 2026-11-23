export interface TaskCenterArtifact {
  id: string;
  name: string;
  filename: string;
  status: string;
  kind: string;
  target: string;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function asString(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback;
}

export function getReadyCodeZipArtifacts(items: unknown[]): TaskCenterArtifact[] {
  return items
    .map((item) => {
      const row = asRecord(item);
      const metadata = asRecord(row.metadata);
      const filename = asString(row.filename);
      return {
        id: asString(row.id ?? row.artifactId),
        name: asString(row.title, asString(row.name, filename || '未命名产物')),
        filename,
        status: asString(row.status),
        kind: asString(row.kind),
        target: asString(metadata.target),
      };
    })
    .filter((artifact) =>
      artifact.id && artifact.kind === 'code' && artifact.status === 'ready'
      && artifact.filename.toLowerCase().endsWith('.zip'));
}
