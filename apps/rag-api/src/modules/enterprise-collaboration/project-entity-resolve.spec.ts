import {
  assertDraftTargetUnchanged,
  freezeOperationDraft,
  parseEntityCandidatesJson,
  resolveProjectEntityCandidates,
} from './project-entity-resolve';

describe('project-entity-resolve (E06)', () => {
  const candidates = [
    {
      projectId: 'p1',
      projectName: '华东店群',
      entityType: 'shop' as const,
      entityId: 's-east',
      entityName: '旗舰店',
    },
    {
      projectId: 'p2',
      projectName: '华南店群',
      entityType: 'shop' as const,
      entityId: 's-south',
      entityName: '旗舰店',
    },
  ];

  it('pauses on ambiguous same-name shops and freezes draft targets', () => {
    const ambiguous = resolveProjectEntityCandidates({
      candidates,
      query: '旗舰店',
    });
    expect(ambiguous.status).toBe('needs_clarification');

    const preferred = resolveProjectEntityCandidates({
      candidates,
      query: '旗舰店',
      preferredProjectId: 'p1',
    });
    expect(preferred).toMatchObject({
      status: 'resolved',
      target: { entityId: 's-east' },
    });

    if (preferred.status !== 'resolved') throw new Error('expected resolved');
    const draft = freezeOperationDraft({
      draftId: 'd1',
      target: preferred.target,
      sourceMessageId: 'm1',
    });
    expect(() =>
      assertDraftTargetUnchanged(draft, {
        projectId: 'p2',
        entityId: 's-south',
        entityType: 'shop',
      }),
    ).toThrow(/frozen/);
  });

  it('parses IM_ENTITY_CANDIDATES_JSON and drops invalid rows', () => {
    expect(parseEntityCandidatesJson('')).toEqual([]);
    expect(parseEntityCandidatesJson('not-json')).toEqual([]);
    expect(
      parseEntityCandidatesJson(
        JSON.stringify([
          {
            projectId: 'p1',
            projectName: '华东店群',
            entityType: 'shop',
            entityId: 's-east',
            entityName: '旗舰店',
          },
          { projectId: 'bad', entityType: 'nope' },
        ]),
      ),
    ).toEqual([
      {
        projectId: 'p1',
        projectName: '华东店群',
        entityType: 'shop',
        entityId: 's-east',
        entityName: '旗舰店',
      },
    ]);
  });
});
