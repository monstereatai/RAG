import {
  executeControlledQuery,
  executeControlledWrite,
  previewBusinessWrite,
} from './controlled-business-write';
import {
  bindDraftTarget,
  buildConfirmSnapshot,
  confirmDraft,
  extractDraftFields,
} from './operation-draft';

describe('controlled-business-write (F05–F07)', () => {
  function readyDraft() {
    let draft = {
      draftId: 'd-write',
      operation: 'create_sales',
      actorUserId: 'u1',
      tenantId: 't1',
      fields: extractDraftFields(
        '补录销售 编号 S9 日期 2026-11-30 金额 10 数量 1',
        ['recordId', 'day', 'amount', 'quantity'],
      ),
      status: 'collecting' as const,
      updatedAt: new Date().toISOString(),
    };
    draft = bindDraftTarget(draft, {
      projectId: 'p1',
      projectName: 'p',
      entityType: 'shop',
      entityId: 'shop-1',
      entityName: '店',
    });
    draft = buildConfirmSnapshot(draft);
    return confirmDraft(draft);
  }

  it('previews then writes only after approval; query stays read-only', () => {
    const draft = readyDraft();
    const preview = previewBusinessWrite(draft, 'ecommerce.write');
    expect(preview.requiresApproval).toBe(true);
    expect(() =>
      executeControlledWrite({
        draft,
        toolId: 'ecommerce.write',
        approved: false,
        actorId: 'u1',
      }),
    ).toThrow(/approval/);
    const receipt = executeControlledWrite({
      draft,
      toolId: 'ecommerce.write',
      approved: true,
      actorId: 'u1',
    });
    expect(receipt.status).toBe('confirmed');
    expect(
      executeControlledQuery({
        toolId: 'ecommerce.query',
        projectId: 'p1',
        filters: { shopId: 'shop-1' },
        actorId: 'u1',
      }).receipt.status,
    ).toBe('confirmed');
  });
});
