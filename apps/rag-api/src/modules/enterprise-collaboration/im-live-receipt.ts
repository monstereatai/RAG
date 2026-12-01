/**
 * Best-effort desensitized live group-@ receipt for unlock:im-live.
 * Never writes message text (PII); only ids + flags.
 */

import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export interface ImLiveReceiptInput {
  channel: 'wecom' | 'dingtalk';
  transport: 'wecom_aibot_ws' | 'dingtalk_stream';
  externalMessageId: string;
  externalUserId: string;
  externalGroupId?: string;
  respondSent: boolean;
  taskId?: string;
  runId?: string;
  notes?: string;
  /** Absolute evidence dir; defaults to repo plan/.../evidence */
  evidenceDir?: string;
}

export function writeImGroupAtLiveReceipt(
  input: ImLiveReceiptInput,
): string | null {
  const msgid = String(input.externalMessageId || '').trim();
  const userid = String(input.externalUserId || '').trim();
  if (!msgid || !userid) return null;
  if (
    !input.externalGroupId ||
    (input.channel === 'wecom' && input.transport !== 'wecom_aibot_ws') ||
    (input.channel === 'dingtalk' && input.transport !== 'dingtalk_stream')
  ) {
    return null;
  }
  if (
    /fixture|placeholder|example/i.test(msgid) ||
    msgid.includes('MSGID_FROM_CALLBACK')
  ) {
    return null;
  }

  const evidenceDir =
    input.evidenceDir ??
    join(process.cwd(), '../../plan/enterprise-agent-workspace/evidence');
  const report = {
    id: `${input.channel}_group_at_live`,
    channel: input.channel,
    transport: input.transport,
    status: 'passed' as const,
    recordedAt: new Date().toISOString(),
    externalMessageId: msgid,
    externalUserId: userid,
    externalGroupId: input.externalGroupId
      ? String(input.externalGroupId)
      : undefined,
    textPresent: true,
    observedAt: new Date().toISOString(),
    respondSent: Boolean(input.respondSent),
    taskId: input.taskId ? String(input.taskId) : undefined,
    runId: input.runId ? String(input.runId) : undefined,
    notes: input.notes
      ? String(input.notes).slice(0, 500)
      : 'auto_from_nest_live',
  };

  try {
    mkdirSync(evidenceDir, { recursive: true });
    const out = join(evidenceDir, `${input.channel}-group-at-live.json`);
    writeFileSync(out, `${JSON.stringify(report, null, 2)}\n`);
    return out;
  } catch {
    return null;
  }
}
