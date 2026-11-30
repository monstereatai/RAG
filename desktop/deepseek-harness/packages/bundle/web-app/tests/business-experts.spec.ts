/** Desktop-only business expert Agent Presets. */

import { fileURLToPath } from 'node:url'
import { Context } from '@deepseek-ai/cordis'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import { loadOverlayPatches } from '@deepseek-ai/dsh-app-boot'
import { expect, it, onTestFinished } from 'vitest'
import AgentPreset from '@deepseek-ai/dsh-agent-preset'

const IDS = ['business-marketing', 'business-overseas', 'business-partnership', 'business-admin']

async function loadExperts(profile: string) {
  const definitions = new Map<string, Record<string, unknown>>()
  const ctx = new Context()
  onTestFinished(() => ctx.fiber.dispose())
  ctx.provide('profileContext', {
    name: profile, dir: '/profile', patchPath: '/profile/cordis.patch.yml', installAnchor: '/profile/package.json',
    cwd: '/workspace', home: '/home', startedBundles: [], overlays: [], telemetryDisabledEnv: undefined,
  })
  ctx.provide('agentPresets', {
    register: async (definition: Record<string, unknown>) => {
      definitions.set(String(definition.id), definition)
      return () => {}
    },
  })
  await ctx.plugin(Loader).await()
  ctx.loader.builtins.agentPreset = AgentPreset
  const patch = loadOverlayPatches('business-experts', fileURLToPath(new URL('../presets/business-experts.patch.yml', import.meta.url)))
  const entries = patch.flatMap(row => row.insert ?? [])
  await ctx.loader.root.update(entries.map(entry => ({ ...entry, name: 'cordis:agentPreset' })))
  await ctx.loader.await()
  const rows = IDS.map(id => ctx.loader.resolve(`preset-${id}`))
  return { definitions, rows }
}

it('registers four business experts in Desktop with the expected capabilities', async () => {
  const { definitions, rows } = await loadExperts('desktop')
  expect([...definitions.keys()]).toEqual(IDS)
  for (const id of IDS) {
    const preset = definitions.get(id)!
    const plugins = preset.plugins as { id: string; config?: unknown }[]
    const pluginIds = plugins.flatMap(plugin => plugin.id === 'delegation'
      ? (plugin.config as { id: string }[]).map(child => child.id)
      : [plugin.id])
    expect(pluginIds).toContain('tool-web')
    expect(pluginIds).toContain('tool-skill')
    expect(pluginIds).toContain('tool-subagent')
    expect(pluginIds).toContain('tool-subagent-fork')
    expect(pluginIds).toContain('tool-workflow')
    expect(pluginIds).not.toContain('tool-fs')
    expect(pluginIds).not.toContain('tool-bash')
  }
  expect(rows.every(row => !row.disabled)).toBe(true)
})

it('does not register business experts in Web profiles', async () => {
  const { definitions, rows } = await loadExperts('web')
  expect(definitions.size).toBe(0)
  expect(rows.every(row => row.disabled)).toBe(true)
})
