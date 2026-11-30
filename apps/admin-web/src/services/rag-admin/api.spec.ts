import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  authFetch,
  authFetchBlob,
  composeAbortSignal,
  parseContentDispositionFilename,
} from './api';

describe('rag-admin api helpers', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('parses Content-Disposition filenames including UTF-8 encoding', () => {
    expect(
      parseContentDispositionFilename(
        "attachment; filename=\"report.pdf\"; filename*=UTF-8''%E6%8A%A5%E5%91%8A.pdf",
      ),
    ).toBe('报告.pdf');
    expect(parseContentDispositionFilename('inline; filename=plain.txt')).toBe(
      'plain.txt',
    );
    expect(parseContentDispositionFilename(null)).toBeUndefined();
  });

  it('composes caller abort with timeout', () => {
    vi.useFakeTimers();
    const parent = new AbortController();
    const { signal, cleanup } = composeAbortSignal([parent.signal], 100);
    expect(signal.aborted).toBe(false);
    vi.advanceTimersByTime(100);
    expect(signal.aborted).toBe(true);
    cleanup();

    const nextParent = new AbortController();
    const next = composeAbortSignal([nextParent.signal], 5000);
    nextParent.abort();
    expect(next.signal.aborted).toBe(true);
    next.cleanup();
  });

  it('authFetch injects Authorization and honors timeout', async () => {
    vi.stubGlobal('localStorage', {
      getItem: () => 'token-a',
    });
    const fetchMock = vi.fn().mockResolvedValue(new Response('ok'));
    vi.stubGlobal('fetch', fetchMock);

    await authFetch('/api/admin/qa-ops/artifacts/1/download', {
      timeoutMs: 5_000,
    });

    expect(fetchMock).toHaveBeenCalledOnce();
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(new Headers(init.headers).get('Authorization')).toBe('Bearer token-a');
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it('authFetchBlob rejects JSON error bodies and returns filename', async () => {
    vi.stubGlobal('localStorage', { getItem: () => null });
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ message: 'gone' }), {
          status: 200,
          headers: {
            'Content-Type': 'application/json',
            'Content-Disposition': 'attachment; filename="ignored.bin"',
          },
        }),
      ),
    );

    await expect(authFetchBlob('/download')).rejects.toThrow(/不是文件/);

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response('pdf-bytes', {
          status: 200,
          headers: {
            'Content-Type': 'application/pdf',
            'Content-Disposition': 'attachment; filename="doc.pdf"',
          },
        }),
      ),
    );
    const result = await authFetchBlob('/download');
    expect(result.filename).toBe('doc.pdf');
    expect(result.contentType).toContain('application/pdf');
    expect(result.blob.size).toBe(9);
  });
});



