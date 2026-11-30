import { ExternalBindingStore } from './external-org-binding';
import {
  ChannelLoopDedupe,
  assertViewerMayReadSynced,
  attachSyncMeta,
  bindDesktopExternalGroup,
  decideSyncVisibility,
} from './channel-sync';
import {
  applyChannelApprovalDecision,
  assertApprovalLinkViewer,
  buildSecureApprovalLink,
  resetApprovalNonceStore,
  signApprovalAction,
  verifyApprovalAction,
} from './channel-approval-callback';
import { ChannelDeliveryOutbox } from './channel-delivery-outbox';
import {
  redactAttachmentLog,
  validateChannelAttachment,
} from './channel-attachment-security';
import {
  ChannelOpsStore,
  assertChannelAdmin,
  redactSecretRef,
} from './channel-ops-diagnostics';
import { NotificationCenter } from './notification-center';
import {
  fanoutNotification,
  selectNotifyChannels,
} from './multi-channel-notify';

describe('Batch4 J12–J16 / L05–L06 contracts', () => {
  beforeEach(() => {
    resetApprovalNonceStore();
  });

  it('J12 binds groups, dedupes loops, and enforces sync audience', () => {
    const store = new ExternalBindingStore();
    store.bindOrg({
      channel: 'dingtalk',
      externalOrgId: 'corp1',
      tenantId: 't1',
    });
    bindDesktopExternalGroup(store, {
      channel: 'dingtalk',
      externalOrgId: 'corp1',
      externalGroupId: 'eg1',
      desktopGroupId: 'dg1',
    });
    expect(decideSyncVisibility({ containsSensitive: true })).toBe(
      'channel_only',
    );
    const meta = attachSyncMeta({
      channel: 'dingtalk',
      externalMessageId: 'm1',
      externalGroupId: 'eg1',
      desktopGroupId: 'dg1',
      visibility: 'mirror',
    });
    const dedupe = new ChannelLoopDedupe();
    dedupe.markOutbound(meta.sourceMarker);
    expect(dedupe.shouldAcceptInbound(meta.sourceMarker)).toBe(false);
    expect(dedupe.shouldAcceptInbound('other')).toBe(true);
    expect(() =>
      assertViewerMayReadSynced({
        visibility: 'desktop_only',
        viewerInDesktopGroup: false,
        viewerInExternalGroup: true,
      }),
    ).toThrow('sync_desktop_only');
  });

  it('J13 verifies signed approval callbacks and secure links', () => {
    const secret = 'test-secret';
    const base = {
      approvalId: 'a1',
      decision: 'approve' as const,
      actorExternalUserId: 'ext-u',
      mappedUserId: 'u1',
      paramVersion: 'v1',
      nonce: 'n1',
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
    };
    const signatureHex = signApprovalAction(secret, base);
    const action = { ...base, signatureHex };
    verifyApprovalAction({ secret, action });
    const result = applyChannelApprovalDecision({
      secret,
      action,
      approval: {
        approvalId: 'a1',
        status: 'pending',
        approverUserId: 'u1',
        paramVersion: 'v1',
      },
    });
    expect(result.status).toBe('approved');
    expect(() =>
      applyChannelApprovalDecision({
        secret,
        action: { ...action, nonce: 'n1', signatureHex: signApprovalAction(secret, { ...base, nonce: 'n1' }) },
        approval: {
          approvalId: 'a1',
          status: 'pending',
          approverUserId: 'u1',
          paramVersion: 'v1',
        },
      }),
    ).toThrow('approval_callback_replay');

    const link = buildSecureApprovalLink({
      baseUrl: 'https://app.example/admin',
      approvalId: 'a1',
      tenantId: 't1',
      viewerUserId: 'u1',
    });
    expect(link.url).toContain('/approvals/a1');
    expect(() =>
      assertApprovalLinkViewer({
        linkUserId: 'u1',
        currentUserId: 'u2',
        authorized: true,
      }),
    ).toThrow('approval_link_user_mismatch');
  });

  it('J14 outbox retries delivery without re-executing business', () => {
    const outbox = new ChannelDeliveryOutbox();
    const first = outbox.enqueue({
      idempotencyKey: 'k1',
      businessReceiptId: 'br1',
      channel: 'dingtalk',
      payloadHash: 'abc',
    });
    const again = outbox.enqueue({
      idempotencyKey: 'k1',
      businessReceiptId: 'br1',
      channel: 'dingtalk',
      payloadHash: 'abc',
    });
    expect(again).toBe(first);
    const failed = outbox.scheduleRetry('k1', { code: 'rate_limited' });
    expect(failed.status).toBe('failed');
    expect(failed.attempts).toBe(1);
    expect(failed.businessReceiptId).toBe('br1');
    for (let i = 0; i < 10; i += 1) {
      outbox.scheduleRetry('k1', { code: 'unavailable' });
    }
    expect(outbox.get('k1')?.status).toBe('dead');
    const resent = outbox.manualResend('k1');
    expect(resent.status).toBe('sending');
  });

  it('J15 blocks SSRF and invalid attachments', () => {
    expect(
      validateChannelAttachment({
        url: 'http://127.0.0.1/secret',
        mimeType: 'image/png',
        sizeBytes: 100,
        authorizedDownloadToken: 'tok',
      }).ok,
    ).toBe(false);
    expect(
      validateChannelAttachment({
        url: 'https://files.dingtalk.com/a.png',
        mimeType: 'application/x-msdownload',
        sizeBytes: 100,
        authorizedDownloadToken: 'tok',
      }),
    ).toMatchObject({ ok: false, reason: 'attachment_type_denied' });
    expect(
      validateChannelAttachment({
        url: 'https://files.dingtalk.com/a.png',
        mimeType: 'image/png',
        sizeBytes: 100,
        authorizedDownloadToken: 'tok',
        expiresAt: new Date(Date.now() - 1000).toISOString(),
      }),
    ).toMatchObject({ ok: false, reason: 'attachment_expired' });
    const ok = validateChannelAttachment({
      url: 'https://files.dingtalk.com/a.png',
      mimeType: 'image/png',
      sizeBytes: 100,
      authorizedDownloadToken: 'tok',
    });
    expect(ok.ok).toBe(true);
    expect(redactAttachmentLog('https://files.dingtalk.com/path?sig=secret')).toBe(
      'https://files.dingtalk.com/…',
    );
  });

  it('J16 stores credential refs, rotates, and denies non-admins', () => {
    const ops = new ChannelOpsStore();
    ops.upsertBinding(
      {
        tenantId: 't1',
        channel: 'dingtalk',
        appId: 'app1',
        credential: {
          channel: 'dingtalk',
          secretRef: 'secret://abc12345',
          version: 1,
          rotatedAt: new Date().toISOString(),
        },
        enabled: true,
        state: 'disconnected',
      },
      'admin1',
    );
    expect(() =>
      ops.upsertBinding(
        {
          tenantId: 't1',
          channel: 'wecom',
          appId: 'w1',
          credential: {
            channel: 'wecom',
            secretRef: 'plain-secret',
            version: 1,
            rotatedAt: new Date().toISOString(),
          },
          enabled: true,
          state: 'disconnected',
        },
        'admin1',
      ),
    ).toThrow('credential_must_be_ref');
    ops.rotateCredential({
      tenantId: 't1',
      channel: 'dingtalk',
      newSecretRef: 'secret://newref99',
      actorUserId: 'admin1',
    });
    ops.setEnabled('t1', 'dingtalk', false, 'admin1');
    const diag = ops.getDiagnostics('t1', 'dingtalk');
    expect(diag.enabled).toBe(false);
    expect(diag.credentialVersion).toBe(2);
    expect(diag.secretRefRedacted).toBe(redactSecretRef('secret://newref99'));
    expect(() => assertChannelAdmin({ roles: ['viewer'] })).toThrow(
      'channel_admin_denied',
    );
    expect(ops.listAudit().length).toBeGreaterThanOrEqual(3);
  });

  it('L05 notification center dedupes, DND, and revokes deep links', () => {
    const center = new NotificationCenter();
    center.subscribe('t1', 'u1', ['task', 'approval']);
    center.setDoNotDisturb('t1', 'u1', true);
    const first = center.emit({
      tenantId: 't1',
      audienceUserId: 'u1',
      type: 'task',
      priority: 'high',
      title: '任务更新',
      body: '完成评审',
      resourceLink: '/tasks/1',
      uniqueKey: 'task:1:done',
    });
    expect(first.created).toBe(true);
    expect(first.notification?.muted).toBe(true);
    expect(
      center.emit({
        tenantId: 't1',
        audienceUserId: 'u1',
        type: 'task',
        priority: 'high',
        title: '任务更新',
        body: '完成评审',
        uniqueKey: 'task:1:done',
      }).created,
    ).toBe(false);
    expect(
      center.emit({
        tenantId: 't1',
        audienceUserId: 'u1',
        type: 'alert',
        priority: 'urgent',
        title: '告警',
        body: 'x',
        uniqueKey: 'alert:1',
      }).created,
    ).toBe(false);
    center.markRead(first.notification!.id, 'u1');
    expect(center.list({ tenantId: 't1', userId: 'u1', unreadOnly: true })).toHaveLength(
      0,
    );
    expect(
      center.resolveDeepLink({
        notificationId: first.notification!.id,
        userId: 'u1',
        stillAuthorized: false,
      }),
    ).toMatchObject({ allowed: false, reason: 'authorization_revoked' });
  });

  it('L06 fans out to authorized channels and tracks outbox', () => {
    const outbox = new ChannelDeliveryOutbox();
    const prefs = {
      userId: 'u1',
      channels: ['in_app', 'desktop', 'dingtalk', 'wecom'] as const,
      desktopDeepLinkSupported: true,
    };
    expect(selectNotifyChannels({ ...prefs, channels: [...prefs.channels] }, 'low')).toEqual([
      'in_app',
    ]);
    const statuses = fanoutNotification({
      notification: {
        id: 'n1',
        tenantId: 't1',
        audienceUserId: 'u1',
        type: 'approval',
        priority: 'high',
        title: '待审批',
        body: '请确认',
        resourceLink: 'https://app.example/a/1',
        uniqueKey: 'approval:1',
        read: false,
        createdAt: new Date().toISOString(),
      },
      prefs: { ...prefs, channels: [...prefs.channels] },
      outbox,
      creds: { dingtalk: true, wecom: false },
      mode: 'live',
    });
    expect(statuses.find((s) => s.channel === 'in_app')?.status).toBe('sent');
    expect(statuses.find((s) => s.channel === 'dingtalk')?.status).toBe(
      'queued',
    );
    expect(statuses.find((s) => s.channel === 'wecom')?.status).toBe('failed');
  });
});
