import { createHash } from 'node:crypto';
import { Readable } from 'node:stream';
import JSZip from 'jszip';
import type { ArtifactsService } from '../artifacts/artifacts.service';
import { isSafeCodePath } from '../document/code-language.util';

type ArtifactScope = {
  ownerUserId: string;
  tenantId: string;
  threadId: string;
};
type RecordedChange = {
  path: string;
  baseSha256: string | null;
  headSha256: string | null;
};
const MAX_TEXT_BYTES = 64 * 1024;
const MAX_ARCHIVE_BYTES = 25 * 1024 * 1024;

/** Compare a single recorded path against the task's original and exported artifacts. */
export async function compareWorkspaceFile(
  artifacts: ArtifactsService,
  scope: ArtifactScope,
  baseId: string,
  headId: string | null,
  change: RecordedChange,
) {
  const summary = { kind: 'summary' as const, baseId, headId, ...change };
  if (!headId || !isSafeCodePath(change.path)) return summary;
  const [before, after] = await Promise.all([
    readFile(artifacts, scope, baseId, change.path, change.baseSha256),
    readFile(artifacts, scope, headId, change.path, change.headSha256),
  ]);
  if (before === undefined || after === undefined) return summary;
  const lines = compareLines(before ?? '', after ?? '');
  return lines ? { ...summary, kind: 'lines' as const, lines } : summary;
}

async function readFile(
  artifacts: ArtifactsService,
  scope: ArtifactScope,
  id: string,
  path: string,
  expectedHash: string | null,
): Promise<string | null | undefined> {
  try {
    const artifact = await artifacts.getStudioVersion(
      id,
      scope.ownerUserId,
      scope.threadId,
    );
    if (
      artifact.tenantId !== scope.tenantId ||
      artifact.kind !== 'code' ||
      artifact.status !== 'ready'
    )
      return;
    if (expectedHash !== null) {
      let source: { files?: Record<string, unknown> } | null = null;
      try {
        source = JSON.parse(artifact.sourceText) as {
          files?: Record<string, unknown>;
        } | null;
      } catch {
        /* Use the archive when no source map was stored. */
      }
      const text =
        source?.files && Object.hasOwn(source.files, path)
          ? source.files[path]
          : undefined;
      if (
        typeof text === 'string' &&
        Buffer.byteLength(text) <= MAX_TEXT_BYTES &&
        !text.includes('\0') &&
        matchesHash(Buffer.from(text), expectedHash)
      )
        return text;
    }
    if (artifact.size > MAX_ARCHIVE_BYTES) return;
    const { body } = await artifacts.getFileOwned(id, scope.ownerUserId, {
      tenantId: scope.tenantId,
      threadId: scope.threadId,
    });
    if (body.length > MAX_ARCHIVE_BYTES) return;
    const zip = await JSZip.loadAsync(body);
    const entry = zip.file(path);
    if (!entry) return expectedHash === null ? null : undefined;
    if (
      expectedHash === null ||
      (entry.unsafeOriginalName && entry.unsafeOriginalName !== path)
    )
      return;
    const size = (
      entry as JSZip.JSZipObject & { _data?: { uncompressedSize?: number } }
    )._data?.uncompressedSize;
    if (
      size === undefined ||
      !Number.isSafeInteger(size) ||
      size < 0 ||
      size > MAX_TEXT_BYTES
    )
      return;
    const chunks: Buffer[] = [];
    let read = 0;
    const stream: AsyncIterable<unknown> = new Readable().wrap(
      entry.nodeStream(),
    );
    for await (const chunk of stream) {
      if (!Buffer.isBuffer(chunk)) return;
      read += chunk.length;
      if (read > size) return;
      chunks.push(chunk);
    }
    const data = Buffer.concat(chunks, read);
    if (
      data.length !== size ||
      data.includes(0) ||
      !matchesHash(data, expectedHash)
    )
      return;
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(
      data,
    );
  } catch {
    // The saved path and hashes remain available when source storage or decoding fails.
    return undefined;
  }
}

function matchesHash(data: Buffer, expected: string) {
  return (
    createHash('sha256').update(data).digest('hex') === expected.toLowerCase()
  );
}

function compareLines(before: string, after: string) {
  const oldLines = before.match(/[^\n]*\n|[^\n]+$/g) ?? [];
  const newLines = after.match(/[^\n]*\n|[^\n]+$/g) ?? [];
  if (oldLines.length + newLines.length > 1_000) return null;
  const width = newLines.length + 1;
  const lcs = new Uint16Array((oldLines.length + 1) * width);
  for (let left = oldLines.length - 1; left >= 0; left--) {
    for (let right = newLines.length - 1; right >= 0; right--) {
      const index = left * width + right;
      lcs[index] =
        oldLines[left] === newLines[right]
          ? lcs[index + width + 1] + 1
          : Math.max(lcs[index + width], lcs[index + 1]);
    }
  }
  const rows: {
    type: 'context' | 'added' | 'removed';
    text: string;
    oldLine: number | null;
    newLine: number | null;
    terminated: boolean;
  }[] = [];
  let left = 0;
  let right = 0;
  while (left < oldLines.length || right < newLines.length) {
    if (left < oldLines.length && oldLines[left] === newLines[right]) {
      rows.push(line('context', oldLines[left], ++left, ++right));
    } else if (
      left < oldLines.length &&
      (right === newLines.length ||
        lcs[(left + 1) * width + right] >= lcs[left * width + right + 1])
    ) {
      rows.push(line('removed', oldLines[left], ++left, null));
    } else {
      rows.push(line('added', newLines[right], null, ++right));
    }
  }
  return rows;
}

function line(
  type: 'context' | 'added' | 'removed',
  text: string,
  oldLine: number | null,
  newLine: number | null,
) {
  return {
    type,
    text: text.replace(/\r?\n$/, ''),
    oldLine,
    newLine,
    terminated: text.endsWith('\n'),
  };
}
