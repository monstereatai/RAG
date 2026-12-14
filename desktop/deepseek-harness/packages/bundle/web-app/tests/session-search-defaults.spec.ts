/** Desktop-only lazy content-search policy for the Workspace sidebar. */
import { fileURLToPath } from 'node:url'
import { Context } from '@deepseek-ai/cordis'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import { loadOverlayPatches } from '@deepseek-ai/dsh-app-boot'
import { expect, it, onTestFinished } from 'vitest'

async function configuredOpenAt(profile: 'desktop' | 'web'): Promise<unknown> {
  const ctx = new Context()
  onTestFinished(() => ctx.fiber.dispose())
  ctx.provide('profileContext', {
    name: profile, dir: '/profile', patchPath: '/profile/cordis.patch.yml', installAnchor: '/profile/package.json',
    cwd: '/workspace', home: '/home', startedBundles: [], overlays: [], telemetryDisabledEnv: undefined,
  })
  ctx.baseUrl = 'file:///'
  await ctx.plugin(Loader).await()
  let openAt: unknown
  ctx.loader.builtins['session-query-sqlite'] = {
    apply(_inner: Context, config: { openAt: unknown }) { openAt = config.openAt },
  }
  const row = loadOverlayPatches('session-search-defaults', fileURLToPath(new URL('../cordis.patch.yml', import.meta.url)))
    .flatMap(patch => patch.insert ?? [patch])
    .find(candidate => candidate.id === 'session-query-sqlite')
  if (row === undefined) throw new Error('session-query-sqlite patch row is missing')
  await ctx.loader.root.update([{ ...row, id: 'session-query-sqlite', name: 'cordis:session-query-sqlite' }])
  await ctx.loader.await()
  return openAt
}

it('enables lazy content search only in the Desktop profile', async () => {
  await expect(configuredOpenAt('desktop')).resolves.toBe('first-search')
  await expect(configuredOpenAt('web')).resolves.toBe('never')
})
