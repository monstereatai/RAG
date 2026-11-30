/**
 * N02–N08 — desktop host security / local auth / exec / git / recovery contracts.
 * Implementation lives in desktop/deepseek-harness; these policies are the shared acceptance shape.
 */

import { normalize as pathNormalize } from 'node:path';

export type IpcChannel =
  | 'fs.read'
  | 'fs.write'
  | 'fs.pickDirectory'
  | 'shell.exec'
  | 'git.status'
  | 'git.apply'
  | 'git.push'
  | 'notify.show'
  | 'window.openExternal';

export const IPC_WHITELIST: ReadonlySet<IpcChannel> = new Set([
  'fs.read',
  'fs.write',
  'fs.pickDirectory',
  'shell.exec',
  'git.status',
  'git.apply',
  'git.push',
  'notify.show',
  'window.openExternal',
]);

export function assertIpcAllowed(channel: string): asserts channel is IpcChannel {
  if (!IPC_WHITELIST.has(channel as IpcChannel)) {
    throw new Error('ipc_channel_denied');
  }
}

export interface DirectoryGrant {
  grantId: string;
  userId: string;
  rootPath: string;
  mode: 'read' | 'readwrite';
  expiresAt: string;
  revoked?: boolean;
}

export function normalizeGrantedPath(input: string): string {
  const normalized = pathNormalize(input);
  if (normalized.includes('\0')) throw new Error('path_nul');
  return normalized;
}

export function assertPathWithinGrant(
  grant: DirectoryGrant,
  targetPath: string,
  now = new Date(),
): void {
  if (grant.revoked) throw new Error('grant_revoked');
  if (new Date(grant.expiresAt) <= now) throw new Error('grant_expired');
  const root = normalizeGrantedPath(grant.rootPath);
  const target = normalizeGrantedPath(targetPath);
  const prefix = root.endsWith('/') || root.endsWith('\\') ? root : `${root}/`;
  if (target !== root && !target.startsWith(prefix)) {
    throw new Error('path_escape');
  }
  const blocked = ['/etc', '/System', 'C:\\Windows'];
  if (blocked.some((b) => target === b || target.startsWith(`${b}/`) || target.startsWith(`${b}\\`))) {
    throw new Error('system_path_denied');
  }
}

export type ExecEnvironment = 'local' | 'remote_sandbox';

export function selectExecEnvironment(input: {
  risk: 'low' | 'medium' | 'high';
  dataSensitive: boolean;
  sandboxAvailable: boolean;
}): ExecEnvironment {
  if (input.risk === 'high' || input.dataSensitive) {
    if (!input.sandboxAvailable) throw new Error('sandbox_required_unavailable');
    return 'remote_sandbox';
  }
  return input.sandboxAvailable && input.risk !== 'low'
    ? 'remote_sandbox'
    : 'local';
}

export function assertCommandAllowed(
  command: string,
  whitelist: string[],
): void {
  const bin = command.trim().split(/\s+/)[0] ?? '';
  if (!whitelist.includes(bin)) throw new Error('command_not_whitelisted');
}

export interface GitActionRequest {
  action: 'status' | 'apply' | 'push';
  grant: DirectoryGrant;
  userApproved: boolean;
  remotePushAuthorized: boolean;
  hasConflicts: boolean;
}

export function assertGitAction(req: GitActionRequest): void {
  assertPathWithinGrant(req.grant, req.grant.rootPath);
  if (req.action === 'status') return;
  if (!req.userApproved) throw new Error('git_needs_approval');
  if (req.hasConflicts) throw new Error('git_conflicts');
  if (req.action === 'push' && !req.remotePushAuthorized) {
    throw new Error('git_push_denied');
  }
  if (req.grant.mode !== 'readwrite') {
    throw new Error('git_write_denied');
  }
}

export type DesktopTaskKind = 'server_long_running' | 'local_process';

export function classifyDesktopTask(kind: DesktopTaskKind): {
  continuesAfterQuit: boolean;
  resumeHint: string;
} {
  if (kind === 'server_long_running') {
    return {
      continuesAfterQuit: true,
      resumeHint: 'query_server_status_on_restart',
    };
  }
  return {
    continuesAfterQuit: false,
    resumeHint: 'local_process_terminated_on_quit',
  };
}

export interface OfflineCachePolicy {
  allowLayout: boolean;
  allowDrafts: boolean;
  allowMetadata: boolean;
  allowSecrets: boolean;
  ttlMs: number;
  maxBytes: number;
}

export const DEFAULT_OFFLINE_CACHE: OfflineCachePolicy = {
  allowLayout: true,
  allowDrafts: true,
  allowMetadata: true,
  allowSecrets: false,
  ttlMs: 7 * 24 * 60 * 60_000,
  maxBytes: 50 * 1024 * 1024,
};

export function assertOfflineMutation(input: {
  online: boolean;
  pretendsRemoteSuccess: boolean;
}): void {
  if (!input.online && input.pretendsRemoteSuccess) {
    throw new Error('offline_remote_success_forbidden');
  }
}

export function assertDeepLinkTarget(input: {
  url: string;
  loggedIn: boolean;
  resourceAuthorized: boolean;
  allowedHosts: string[];
}): void {
  let parsed: URL;
  try {
    parsed = new URL(input.url);
  } catch {
    throw new Error('deeplink_bad_url');
  }
  if (!input.allowedHosts.includes(parsed.host)) {
    throw new Error('deeplink_host_denied');
  }
  if (!input.loggedIn) throw new Error('deeplink_login_required');
  if (!input.resourceAuthorized) throw new Error('deeplink_unauthorized');
}
