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
  const roles: QaRolePreset[] = Array.isArray(record.roles)
    ? record.roles.flatMap((item): QaRolePreset[] => {
        if (!item || typeof item !== 'object') return [];
        const role = item as Record<string, unknown>;
        const id = typeof role.id === 'string' ? role.id.trim() : '';
        const name = typeof role.name === 'string' ? role.name.trim() : '';
        if (!id || !name) return [];
        return [
          {
            id,
            name,
            ...(typeof role.shortName === 'string'
              ? { shortName: role.shortName }
              : {}),
            ...(typeof role.summary === 'string'
              ? { summary: role.summary }
              : {}),
          },
        ];
      })
    : [];
  const defaultRolePresetId =
    typeof record.defaultRolePresetId === 'string' &&
    record.defaultRolePresetId.trim()
      ? record.defaultRolePresetId.trim()
      : DEFAULT_QA_ROLE_PRESET_ID;
  return { defaultRolePresetId, roles };
}
