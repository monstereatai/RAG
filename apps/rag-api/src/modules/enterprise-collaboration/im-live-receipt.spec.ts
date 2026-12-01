import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { writeImGroupAtLiveReceipt } from './im-live-receipt';

describe('im-live-receipt', () => {
  it('writes desensitized wecom group-at receipt', () => {
    const dir = mkdtempSync(join(tmpdir(), 'im-receipt-'));
    try {
      const out = writeImGroupAtLiveReceipt({
        channel: 'wecom',
        transport: 'wecom_aibot_ws',
        externalMessageId: 'live-msgid-001',
        externalUserId: 'user-1',
        externalGroupId: 'chat-1',
        respondSent: true,
        taskId: 'im-task:wecom:live-msgid-001',
        evidenceDir: dir,
      });
      expect(out).toBe(join(dir, 'wecom-group-at-live.json'));
      const body = JSON.parse(readFileSync(out!, 'utf8')) as {
        status: string;
        respondSent: boolean;
        externalMessageId: string;
        text?: string;
      };
      expect(body.status).toBe('passed');
      expect(body.transport).toBe('wecom_aibot_ws');
      expect(body.respondSent).toBe(true);
      expect(body.externalMessageId).toBe('live-msgid-001');
      expect(body.text).toBeUndefined();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('rejects fixture and placeholder message ids', () => {
    const dir = mkdtempSync(join(tmpdir(), 'im-receipt-'));
    try {
      expect(
        writeImGroupAtLiveReceipt({
          channel: 'wecom',
          transport: 'wecom_aibot_ws',
          externalMessageId: 'MSGID_FROM_CALLBACK',
          externalUserId: 'u1',
          respondSent: true,
          evidenceDir: dir,
        }),
      ).toBeNull();
      expect(
        writeImGroupAtLiveReceipt({
          channel: 'dingtalk',
          transport: 'dingtalk_stream',
          externalMessageId: 'msg-fixture-001',
          externalUserId: 'u2',
          externalGroupId: 'group-2',
          respondSent: true,
          evidenceDir: dir,
        }),
      ).toBeNull();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('writes dingtalk receipt with respondSent=false for receive-only evidence', () => {
    const dir = mkdtempSync(join(tmpdir(), 'im-receipt-'));
    try {
      const out = writeImGroupAtLiveReceipt({
        channel: 'dingtalk',
        transport: 'dingtalk_stream',
        externalMessageId: 'dt-msgid-9',
        externalUserId: 'staff-1',
        externalGroupId: 'cid-1',
        respondSent: false,
        evidenceDir: dir,
      });
      expect(out).toBe(join(dir, 'dingtalk-group-at-live.json'));
      const body = JSON.parse(readFileSync(out!, 'utf8')) as {
        status: string;
        respondSent: boolean;
        channel: string;
      };
      expect(body.status).toBe('passed');
      expect(body.transport).toBe('dingtalk_stream');
      expect(body.respondSent).toBe(false);
      expect(body.channel).toBe('dingtalk');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('rejects receipts without a live group context or matching transport', () => {
    const dir = mkdtempSync(join(tmpdir(), 'im-receipt-'));
    try {
      expect(
        writeImGroupAtLiveReceipt({
          channel: 'wecom',
          transport: 'wecom_aibot_ws',
          externalMessageId: 'live-msgid-002',
          externalUserId: 'user-2',
          respondSent: true,
          evidenceDir: dir,
        }),
      ).toBeNull();
      expect(
        writeImGroupAtLiveReceipt({
          channel: 'wecom',
          transport: 'dingtalk_stream',
          externalMessageId: 'live-msgid-003',
          externalUserId: 'user-3',
          externalGroupId: 'chat-3',
          respondSent: true,
          evidenceDir: dir,
        }),
      ).toBeNull();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
