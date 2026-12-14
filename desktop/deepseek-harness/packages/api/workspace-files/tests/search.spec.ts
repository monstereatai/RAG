/** The `search` endpoint: bounded, case-insensitive names inside one workspace. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdir, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { FsVersion } from '@deepseek-ai/dsh-fs'
import { failureOf, openWorkspace, signal, type Harness } from './harness.ts'

let harness: Harness
let workspace: string
let outside: string

beforeEach(async () => {
  harness = await openWorkspace('dsh-workspace-files-search-')
  workspace = harness.workspace
  outside = harness.outside
})

afterEach(async () => { await harness.dispose() })

const endpoint = (): ReturnType<Harness['endpoint']> => harness.endpoint()

describe('workspaceFiles.search', () => {
  it('returns matching regular files in a stable workspace-relative form', async () => {
    await mkdir(join(workspace, 'src', 'nested'), { recursive: true })
    await writeFile(join(workspace, 'README.md'), 'root', 'utf8')
    await writeFile(join(workspace, 'src', 'readme-notes.txt'), 'notes', 'utf8')
    await writeFile(join(workspace, 'src', 'nested', 'ReadMe.ts'), 'code', 'utf8')
    await writeFile(join(workspace, 'src', 'other.ts'), 'other', 'utf8')

    await expect(endpoint().search(harness.scope, '  readme  ', signal())).resolves.toEqual({
      items: [
        { path: 'README.md', name: 'README.md', size: 4 },
        { path: 'src/readme-notes.txt', name: 'readme-notes.txt', size: 5 },
        { path: 'src/nested/ReadMe.ts', name: 'ReadMe.ts', size: 4 },
      ],
      truncated: false,
    })
  })

  it('omits symlinks and outside targets', async () => {
    await mkdir(join(workspace, 'linked'))
    await writeFile(join(workspace, 'linked', 'needle.ts'), '', 'utf8')
    await writeFile(join(outside, 'needle-secret.ts'), '', 'utf8')
    await symlink(join(workspace, 'linked'), join(workspace, 'linked-alias'), process.platform === 'win32' ? 'junction' : 'dir')
    await symlink(join(outside, 'needle-secret.ts'), join(workspace, 'outside-alias.ts'))

    await expect(endpoint().search(harness.scope, 'needle', signal())).resolves.toEqual({
      items: [{ path: 'linked/needle.ts', name: 'needle.ts', size: 0 }],
      truncated: false,
    })
  })

  it('caps results and reports that the recursive scan was truncated', async () => {
    for (let index = 0; index < 201; index++) {
      await writeFile(join(workspace, `needle-${String(index).padStart(3, '0')}.ts`), '', 'utf8')
    }

    const result = await endpoint().search(harness.scope, 'needle', signal())
    expect(result.items).toHaveLength(200)
    expect(result.truncated).toBe(true)
  })

  it('caps inspected directory entries even when none match', async () => {
    const root = await harness.ctx.fs.resolve(workspace)
    const listDir = vi.spyOn(harness.ctx.fs, 'listDir').mockResolvedValue(Array.from({ length: 10_001 }, (_, index) => ({
      name: `unmatched-${index}`,
      type: 'file' as const,
      target: root,
    })))
    const lstat = vi.spyOn(harness.ctx.fs, 'lstat').mockResolvedValue({ type: 'file', version: FsVersion('fixture') })
    vi.spyOn(harness.ctx.fs, 'contains').mockReturnValue(true)

    const result = await endpoint().search(harness.scope, 'needle', signal())

    expect(result).toEqual({ items: [], truncated: true })
    expect(listDir).toHaveBeenCalledExactlyOnceWith(root, expect.any(AbortSignal))
    expect(lstat).toHaveBeenCalledTimes(10_000)
  })

  it('rejects empty and overlong queries and propagates cancellation', async () => {
    expect(await failureOf(endpoint().search(harness.scope, '  ', signal()))).toMatchObject({ code: 'gateway/bad-request' })
    expect(await failureOf(endpoint().search(harness.scope, 'x'.repeat(257), signal()))).toMatchObject({ code: 'gateway/bad-request' })
    await expect(endpoint().search(harness.scope, 'name', AbortSignal.abort())).rejects.toMatchObject({ code: 'FS_ABORTED' })
  })
})
