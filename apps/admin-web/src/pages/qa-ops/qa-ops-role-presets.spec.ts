import { describe, expect, it } from 'vitest';
import {
  DEFAULT_QA_ROLE_PRESET_ID,
  normalizeRolePresetCatalog,
  readStoredRolePresetId,
  resolveActiveRolePreset,
  writeStoredRolePresetId,
} from './qa-ops-role-presets';

describe('qa-ops-role-presets', () => {
  it('normalizes catalog payloads and resolves an active role', () => {
    const catalog = normalizeRolePresetCatalog({
      defaultRolePresetId: 'product-manager',
      roles: [
        { id: 'business-owner', name: '业务负责人' },
        { id: 'product-manager', name: '产品经理', shortName: '产品' },
        { id: '', name: 'broken' },
      ],
    });
    expect(catalog.roles).toHaveLength(2);
    expect(resolveActiveRolePreset(catalog, 'product-manager')?.name).toBe(
      '产品经理',
    );
    expect(resolveActiveRolePreset(catalog, 'missing')?.id).toBe(
      'product-manager',
    );
  });

  it('persists role selection in storage', () => {
    const store = new Map<string, string>();
    const storage = {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => {
        store.set(key, value);
      },
    };
    expect(readStoredRolePresetId(storage)).toBe(DEFAULT_QA_ROLE_PRESET_ID);
    writeStoredRolePresetId('qa-engineer', storage);
    expect(readStoredRolePresetId(storage)).toBe('qa-engineer');
  });
});
