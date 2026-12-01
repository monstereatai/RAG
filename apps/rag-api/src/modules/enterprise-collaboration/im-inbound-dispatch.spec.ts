import { DINGTALK_OFFICIAL_TEXT_FIXTURE, handleDingTalkInbound } from './dingtalk-bot-adapter';
import {
  planDingTalkDispatch,
  planWeComDispatch,
} from './im-inbound-dispatch';
import {
  WECOM_OFFICIAL_TEXT_FIXTURE,
  handleWeComInbound,
} from './wecom-bot-adapter';

describe('im-inbound-dispatch', () => {
  it('plans dingtalk ack+card without sending', () => {
    const handled = handleDingTalkInbound({
      raw: DINGTALK_OFFICIAL_TEXT_FIXTURE,
      tenantId: 't1',
      boundExternalUserIds: new Set(['staff-001']),
    });
    expect(handled.ok).toBe(true);
    if (!handled.ok) return;
    const plan = planDingTalkDispatch({
      message: handled.message,
      raw: DINGTALK_OFFICIAL_TEXT_FIXTURE,
      nowMs: 1_708_327_204_136,
    });
    expect(plan.delivery).toBe('planned_not_sent');
    expect(plan.ack.kind).toBe('dingtalk_text');
    expect(plan.approvalCard.kind).toBe('dingtalk_action_card');
    expect(plan.replyPath).toBe('session_webhook');
    expect(plan.correlationId).toContain('im-task:');
    expect(plan.businessIntake?.resolveStatus).toBeTruthy();
    expect(plan.businessIntake?.hasWriteCard).toBe(false);
  });

  it('plans wecom ack+card on passive path', () => {
    const handled = handleWeComInbound({
      raw: WECOM_OFFICIAL_TEXT_FIXTURE,
      tenantId: 't1',
      boundExternalUserIds: new Set(['UserID-fixture']),
    });
    expect(handled.ok).toBe(true);
    if (!handled.ok) return;
    const plan = planWeComDispatch({
      message: handled.message,
      raw: WECOM_OFFICIAL_TEXT_FIXTURE,
    });
    expect(plan.delivery).toBe('planned_not_sent');
    expect(plan.replyPath).toBe('passive');
    expect(plan.ack.kind).toBe('wecom_text');
    expect(plan.businessIntake?.resolveStatus).toBeTruthy();
  });

  it('clarifies missing entity when no project candidates', () => {
    const handled = handleDingTalkInbound({
      raw: DINGTALK_OFFICIAL_TEXT_FIXTURE,
      tenantId: 't1',
      boundExternalUserIds: new Set(['staff-001']),
    });
    expect(handled.ok).toBe(true);
    if (!handled.ok) return;
    const plan = planDingTalkDispatch({
      message: handled.message,
      raw: DINGTALK_OFFICIAL_TEXT_FIXTURE,
      candidates: [],
    });
    expect(plan.ack.kind).toBe('dingtalk_text');
    expect(plan.ack.payload.text.content).toContain('项目/店铺');
    expect(plan.followUpAccess?.kind).toBe('rag_query');
    expect(plan.followUpAccess?.status).toBe('planned');
    expect(plan.ack.payload.text.content).toContain('企业内部知识检索');
  });

  it('plans system query follow-up when entity resolves', () => {
    const handled = handleDingTalkInbound({
      raw: {
        ...DINGTALK_OFFICIAL_TEXT_FIXTURE,
        text: { content: '查一下本周销量 测试店' },
      },
      tenantId: 't1',
      boundExternalUserIds: new Set(['staff-001']),
    });
    expect(handled.ok).toBe(true);
    if (!handled.ok) return;
    const plan = planDingTalkDispatch({
      message: handled.message,
      raw: DINGTALK_OFFICIAL_TEXT_FIXTURE,
      candidates: [
        {
          projectId: 'p1',
          projectName: '电商项目',
          entityType: 'shop',
          entityId: 'shop-1',
          entityName: '测试店',
        },
      ],
    });
    expect(plan.followUpAccess?.kind).toBe('system_query');
    expect(plan.followUpAccess?.status).toBe('ready');
    expect(plan.ack.payload.text.content).toContain('系统已查询');
  });
});
