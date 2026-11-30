/**
 * C02.05 — after config publish, workbench runs must pin the published version.
 * Legacy entry without version falls back to `latestPublished` for compatibility.
 */
export interface PublishedWorkflowRef {
  templateId: string;
  publishedVersion: number;
}

export interface WorkbenchRunRequest {
  templateId: string;
  /** Explicit version from published config; omit for legacy callers. */
  version?: number;
}

export function resolveRunVersion(
  published: PublishedWorkflowRef,
  request: WorkbenchRunRequest,
): { templateId: string; version: number; legacyFallback: boolean } {
  if (request.templateId !== published.templateId) {
    throw new Error('template mismatch for published run');
  }
  if (typeof request.version === 'number' && Number.isFinite(request.version)) {
    if (request.version !== published.publishedVersion) {
      throw new Error(
        `run version ${request.version} is not the published version ${published.publishedVersion}`,
      );
    }
    return {
      templateId: published.templateId,
      version: request.version,
      legacyFallback: false,
    };
  }
  return {
    templateId: published.templateId,
    version: published.publishedVersion,
    legacyFallback: true,
  };
}
