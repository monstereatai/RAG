import {
  bindSharedSkillVersion,
  composeRoleSkills,
  replayRoleSkillBindings,
} from './role-skill-composition';

describe('role-skill-composition (D07)', () => {
  const catalog = [
    {
      skillId: 'commerce-ops',
      version: '1.2.0',
      requiredTools: ['ecommerce.write'],
      dataScopes: ['project.commerce'],
      allowedRoleIds: ['ecommerce-operator', 'digital.generic.assistant'],
    },
    {
      skillId: 'text2sql',
      version: '2.0.0',
      requiredTools: ['analytics.query'],
      dataScopes: ['project.analytics'],
      allowedRoleIds: ['project-data-analyst'],
    },
  ];

  it('selects task-relevant skills and rejects unauthorized tools/scopes', () => {
    const result = composeRoleSkills({
      roleId: 'ecommerce-operator',
      catalog,
      requestedSkillIds: ['commerce-ops', 'text2sql'],
      roleAllowedTools: ['ecommerce.write'],
      roleAllowedDataScopes: ['project.commerce'],
      taskHints: ['commerce'],
    });
    expect(result.bindings.map((item) => item.skillRef.skillId)).toEqual([
      'commerce-ops',
    ]);
    expect(
      result.rejected.find((item) => item.skillId === 'text2sql')?.reason,
    ).toBe('not_task_relevant');

    const unauthorized = composeRoleSkills({
      roleId: 'ecommerce-operator',
      catalog,
      requestedSkillIds: ['text2sql'],
      roleAllowedTools: ['ecommerce.write'],
      roleAllowedDataScopes: ['project.commerce'],
    });
    expect(unauthorized.bindings).toHaveLength(0);
    expect(unauthorized.rejected[0]?.reason).toMatch(/role_not_allowed|tool_unauthorized|data_scope/);
  });

  it('shares one skill version across roles with independent params and replay', () => {
    const shared = bindSharedSkillVersion({
      catalogEntry: catalog[0]!,
      roles: [
        { roleId: 'ecommerce-operator', params: { shop: 'east' } },
        { roleId: 'digital.generic.assistant', params: { shop: 'west' } },
      ],
    });
    expect(shared).toHaveLength(2);
    expect(shared[0]!.skillRef.version).toBe(shared[1]!.skillRef.version);
    expect(shared[0]!.params.shop).not.toBe(shared[1]!.params.shop);
    const replayed = replayRoleSkillBindings(shared);
    expect(replayed).toEqual(shared);
  });
});
