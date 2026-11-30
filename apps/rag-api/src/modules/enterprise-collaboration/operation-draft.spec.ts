import {
  bindDraftTarget,
  buildConfirmSnapshot,
  confirmDraft,
  extractDraftFields,
  missingRequiredFields,
} from './operation-draft';

describe('operation-draft (F03–F05)', () => {
  it('extracts fields, freezes target, and confirms immutable snapshot', () => {
    const fields = extractDraftFields(
      '补录销售 编号 S1 日期 2026-11-30 金额 12.5 数量 3',
      ['recordId', 'day', 'amount', 'quantity'],
    );
    expect(missingRequiredFields(fields, ['recordId', 'day'])).toEqual([]);

    let draft = {
      draftId: 'd1',
      operation: 'create_sales',
      actorUserId: 'u1',
      tenantId: 't1',
      groupId: 'g1',
      fields,
      status: 'collecting' as const,
      updatedAt: new Date().toISOString(),
    };
    draft = bindDraftTarget(draft, {
      projectId: 'p1',
      projectName: '华东',
      entityType: 'shop',
      entityId: 'shop-1',
      entityName: '旗舰店',
    });
    draft = buildConfirmSnapshot(draft);
    expect(draft.confirmSnapshot?.projectId).toBe('p1');
    expect(confirmDraft(draft).status).toBe('confirmed');
  });
});
