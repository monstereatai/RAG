/**
 * D07 — compose role capabilities from versioned Skill refs (no new agent per feature).
 */

export interface SkillVersionRef {
  skillId: string;
  version: string;
  requiredTools: string[];
  dataScopes: string[];
}

export interface RoleSkillBinding {
  roleId: string;
  skillRef: SkillVersionRef;
  /** Per-role parameter overlay; does not mutate the shared skill version. */
  params: Record<string, string | number | boolean>;
}

export interface SkillCatalogEntry extends SkillVersionRef {
  /** Roles that may bind this skill version. */
  allowedRoleIds: string[];
}

export function composeRoleSkills(input: {
  roleId: string;
  catalog: SkillCatalogEntry[];
  requestedSkillIds: string[];
  roleAllowedTools: string[];
  roleAllowedDataScopes: string[];
  taskHints?: string[];
}): {
  bindings: RoleSkillBinding[];
  rejected: Array<{ skillId: string; reason: string }>;
} {
  const hints = (input.taskHints ?? []).map((item) => item.toLowerCase());
  // D07.03 — never silently load the entire catalog; only requested ids.
  const loadIds = [...new Set(input.requestedSkillIds.map((id) => id.trim()).filter(Boolean))];
  const bindings: RoleSkillBinding[] = [];
  const rejected: Array<{ skillId: string; reason: string }> = [];

  for (const skillId of loadIds) {
    if (hints.length) {
      const entry = input.catalog.find((item) => item.skillId === skillId);
      const relevant =
        !!entry &&
        hints.some(
          (hint) =>
            entry.skillId.toLowerCase().includes(hint) ||
            entry.requiredTools.some((tool) =>
              tool.toLowerCase().includes(hint),
            ),
        );
      if (!relevant) {
        rejected.push({ skillId, reason: 'not_task_relevant' });
        continue;
      }
    }
    const entry = input.catalog.find((item) => item.skillId === skillId);
    if (!entry) {
      rejected.push({ skillId, reason: 'skill_missing' });
      continue;
    }
    if (!entry.allowedRoleIds.includes(input.roleId)) {
      rejected.push({ skillId, reason: 'role_not_allowed' });
      continue;
    }
    const toolGap = entry.requiredTools.filter(
      (tool) => !input.roleAllowedTools.includes(tool),
    );
    if (toolGap.length) {
      rejected.push({ skillId, reason: `tool_unauthorized:${toolGap.join(',')}` });
      continue;
    }
    const scopeGap = entry.dataScopes.filter(
      (scope) => !input.roleAllowedDataScopes.includes(scope),
    );
    if (scopeGap.length) {
      rejected.push({
        skillId,
        reason: `data_scope_unauthorized:${scopeGap.join(',')}`,
      });
      continue;
    }
    bindings.push({
      roleId: input.roleId,
      skillRef: {
        skillId: entry.skillId,
        version: entry.version,
        requiredTools: [...entry.requiredTools],
        dataScopes: [...entry.dataScopes],
      },
      params: {},
    });
  }

  return { bindings, rejected };
}

/** Multiple roles may share one skill version with independent params. */
export function bindSharedSkillVersion(input: {
  catalogEntry: SkillCatalogEntry;
  roles: Array<{ roleId: string; params: RoleSkillBinding['params'] }>;
}): RoleSkillBinding[] {
  return input.roles
    .filter((role) => input.catalogEntry.allowedRoleIds.includes(role.roleId))
    .map((role) => ({
      roleId: role.roleId,
      skillRef: {
        skillId: input.catalogEntry.skillId,
        version: input.catalogEntry.version,
        requiredTools: [...input.catalogEntry.requiredTools],
        dataScopes: [...input.catalogEntry.dataScopes],
      },
      params: { ...role.params },
    }));
}

export function replayRoleSkillBindings(
  snapshot: RoleSkillBinding[],
): RoleSkillBinding[] {
  return snapshot.map((item) => ({
    roleId: item.roleId,
    skillRef: {
      ...item.skillRef,
      requiredTools: [...item.skillRef.requiredTools],
      dataScopes: [...item.skillRef.dataScopes],
    },
    params: { ...item.params },
  }));
}
