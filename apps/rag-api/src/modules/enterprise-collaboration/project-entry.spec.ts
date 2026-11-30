import {
  assertProjectContextAllowed,
  decideProjectEntry,
  suggestTemplate,
} from './project-entry';

describe('project-entry (G01/G03/G04)', () => {
  it('suggests templates and avoids forcing project on simple queries', () => {
    expect(suggestTemplate('帮我看下店铺销量报表')).toBe('ecommerce');
    expect(
      decideProjectEntry({
        text: '查状态',
        existingProjectId: 'p1',
      }).mode,
    ).toBe('direct_run');
    expect(
      decideProjectEntry({
        text: '从需求到上线排一个完整产研批次',
      }),
    ).toMatchObject({
      mode: 'create_project',
      confirmationRequired: true,
      templateId: 'production',
    });
    expect(() =>
      assertProjectContextAllowed({
        status: 'archived',
        memberActive: true,
      }),
    ).toThrow(/archived/);
  });
});
