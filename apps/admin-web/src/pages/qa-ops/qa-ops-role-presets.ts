/** B17 — QA workbench role preset catalog + local persistence. */

export interface QaRolePreset {
  id: string;
  name: string;
  shortName?: string;
  summary?: string;
}

export interface QaRolePresetCatalog {
  defaultRolePresetId: string;
  roles: QaRolePreset[];
}

export const QA_ROLE_PRESET_STORAGE_KEY = 'qa_ops_role_preset_id';
export const DEFAULT_QA_ROLE_PRESET_ID = 'business-owner';

export function readStoredRolePresetId(
  storage: Pick<Storage, 'getItem'> | null = typeof window === 'undefined'
    ? null
    : window.localStorage,
): string {
  try {
    const raw = storage?.getItem(QA_ROLE_PRESET_STORAGE_KEY)?.trim();
    return raw || DEFAULT_QA_ROLE_PRESET_ID;
  } catch {
    return DEFAULT_QA_ROLE_PRESET_ID;
  }
}

export function writeStoredRolePresetId(
  rolePresetId: string,
  storage: Pick<Storage, 'setItem'> | null = typeof window === 'undefined'
    ? null
    : window.localStorage,
): void {
  const next = rolePresetId.trim();
  if (!next || !storage) return;
  try {
    storage.setItem(QA_ROLE_PRESET_STORAGE_KEY, next);
  } catch {
    // Ignore quota / private-mode failures; in-memory selection still works.
  }
}

export function resolveActiveRolePreset(
  catalog: QaRolePresetCatalog | null | undefined,
  selectedId: string,
): QaRolePreset | undefined {
  const roles = catalog?.roles ?? [];
  if (!roles.length) return undefined;
  const selected = roles.find((role) => role.id === selectedId);
  if (selected) return selected;
  const fallbackId = catalog?.defaultRolePresetId ?? DEFAULT_QA_ROLE_PRESET_ID;
  return roles.find((role) => role.id === fallbackId) ?? roles[0];
}

export function normalizeRolePresetCatalog(
  value: unknown,
): QaRolePresetCatalog {
  if (!value || typeof value !== 'object') {
    return { defaultRolePresetId: DEFAULT_QA_ROLE_PRESET_ID, roles: [] };
  }
  const record = value as Record<string, unknown>;
  const roles = Array.isArray(record.roles)
    ? record.roles
        .map((item) => {
          if (!item || typeof item !== 'object') return null;
          const role = item as Record<string, unknown>;
          const id = typeof role.id === 'string' ? role.id.trim() : '';
          const name = typeof role.name === 'string' ? role.name.trim() : '';
          if (!id || !name) return null;
          return {
            id,
            name,
            shortName:
              typeof role.shortName === 'string' ? role.shortName : undefined,
            summary:
              typeof role.summary === 'string' ? role.summary : undefined,
          } satisfies QaRolePreset;
        })
        .filter((item): item is QaRolePreset => Boolean(item))
    : [];
  const defaultRolePresetId =
    typeof record.defaultRolePresetId === 'string' &&
    record.defaultRolePresetId.trim()
      ? record.defaultRolePresetId.trim()
      : DEFAULT_QA_ROLE_PRESET_ID;
  return { defaultRolePresetId, roles };
}
