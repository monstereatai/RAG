/**
 * J05.01 / J08.01 — inbound event session + auth/reconnect (mock/sandbox).
 * Live mode requires owner credentials; reconnect is exponential backoff.
 */

export type StreamChannel = 'dingtalk' | 'wecom';
export type StreamMode = 'mock' | 'sandbox' | 'live';

export interface StreamCredentials {
  /** DingTalk Stream ClientId，或 WeCom aibot BotID（live 二选一凭证形态） */
  clientId?: string;
  clientSecretRef?: string; // secret:// only
  token?: string;
  aesKeyRef?: string;
}

export interface StreamSessionState {
  channel: StreamChannel;
  mode: StreamMode;
  connected: boolean;
  attempts: number;
  lastError?: string;
  nextRetryAtMs?: number;
}

const MAX_BACKOFF_MS = 60_000;

export class ChannelStreamSession {
  private state: StreamSessionState;

  constructor(
    private readonly channel: StreamChannel,
    private readonly mode: StreamMode,
    private readonly creds: StreamCredentials,
  ) {
    this.state = {
      channel,
      mode,
      connected: false,
      attempts: 0,
    };
    if (creds.clientSecretRef && !creds.clientSecretRef.startsWith('secret://')) {
      throw new Error(`${channel}_secret_must_be_ref`);
    }
    if (creds.aesKeyRef && !creds.aesKeyRef.startsWith('secret://')) {
      throw new Error(`${channel}_aes_must_be_ref`);
    }
  }

  connect(nowMs = Date.now()): StreamSessionState {
    if (this.mode === 'live') {
      const ready =
        this.channel === 'dingtalk'
          ? Boolean(this.creds.clientId && this.creds.clientSecretRef)
          : Boolean(
              (this.creds.token && this.creds.aesKeyRef) ||
                (this.creds.clientId && this.creds.clientSecretRef),
            );
      if (!ready) {
        this.state.connected = false;
        this.state.lastError = `${this.channel}_credentials_missing`;
        return this.snapshot();
      }
    }
    this.state.connected = true;
    this.state.attempts = 0;
    this.state.lastError = undefined;
    this.state.nextRetryAtMs = undefined;
    void nowMs;
    return this.snapshot();
  }

  /** Simulate disconnect; schedule reconnect with exponential backoff. */
  markDisconnected(nowMs = Date.now()): StreamSessionState {
    this.state.connected = false;
    this.state.attempts += 1;
    const backoff = Math.min(
      MAX_BACKOFF_MS,
      500 * 2 ** Math.min(this.state.attempts - 1, 6),
    );
    this.state.nextRetryAtMs = nowMs + backoff;
    this.state.lastError = 'disconnected';
    return this.snapshot();
  }

  tryReconnect(nowMs = Date.now()): StreamSessionState {
    if (this.state.connected) return this.snapshot();
    if (
      typeof this.state.nextRetryAtMs === 'number' &&
      nowMs < this.state.nextRetryAtMs
    ) {
      this.state.lastError = 'reconnect_backoff';
      return this.snapshot();
    }
    return this.connect(nowMs);
  }

  snapshot(): StreamSessionState {
    return { ...this.state };
  }
}
