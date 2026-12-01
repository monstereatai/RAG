import {
  detectImAccessIntent,
  planImFollowUpAccess,
  stitchAckWithFollowUp,
} from './im-followup-access';

describe('im-followup-access', () => {
  it('routes knowledge / system / write intents', () => {
    expect(detectImAccessIntent('活动报名流程是什么')).toBe('knowledge');
    expect(detectImAccessIntent('查一下本周销量')).toBe('system_read');
    expect(detectImAccessIntent('帮我录入今天销售')).toBe('business_write');
  });

  it('plans RAG while entity clarify so reply can still query KB', () => {
    const followUp = planImFollowUpAccess({
      text: '官网活动规则是什么',
      tenantId: 't1',
      resolveStatus: 'empty',
    });
    expect(followUp).toMatchObject({
      kind: 'rag_query',
      status: 'planned',
      reason: 'tenant_authorized_rag',
    });
    const ack = stitchAckWithFollowUp(
      '已接收。请补充项目/店铺实体以便继续处理。',
      followUp,
    );
    expect(ack).toContain('请补充项目/店铺');
    expect(ack).toContain('企业内部知识检索');
  });

  it('gates system query until entity is resolved', () => {
    const followUp = planImFollowUpAccess({
      text: '查一下本周销量',
      tenantId: 't1',
      resolveStatus: 'needs_clarification',
    });
    expect(followUp).toMatchObject({
      kind: 'system_query',
      status: 'needs_entity',
    });
    expect(
      stitchAckWithFollowUp('已接收。请补充项目/店铺实体以便继续处理。', followUp),
    ).toContain('系统查询将在实体确认后执行');
  });

  it('runs controlled system query when entity resolved', () => {
    const followUp = planImFollowUpAccess({
      text: '查一下本周销量',
      tenantId: 't1',
      resolveStatus: 'resolved',
      projectId: 'p1',
      entityId: 'shop-1',
    });
    expect(followUp.kind).toBe('system_query');
    expect(followUp.status).toBe('ready');
    expect(followUp.toolId).toBe('ecommerce.query');
    expect(followUp.previewText).toContain('receipt=');
  });
});
