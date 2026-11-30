/** Desktop MCP connector settings entry. */

import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type {} from '@deepseek-ai/dsh-api-remote-access/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
import type {} from '@deepseek-ai/dsh-client-ui-plugin-manager/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type { Context as ClientContext } from '@deepseek-ai/cordis'
import { ConnectorSettingsTab, type ConnectorSettingsConfig, type ConnectorSettingsFace } from './ConnectorSettingsTab.tsx'
import { en, ja, es, fr, de, ru, pt, zh, type McpConnectorsLocaleKey } from './locales.ts'

export type { ConnectorSettingsFace, ConnectorSettingsTabProps } from './ConnectorSettingsTab.tsx'
export type { McpConnectorsLocaleKey } from './locales.ts'

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** Desktop MCP connector settings copy. */
    'settings.mcpConnectors': McpConnectorsLocaleKey
  }
}

/** Dictionary namespace owned by this plugin. */
export const NS = 'settings.mcpConnectors'

/** Services required by the settings contribution. */
export const inject = ['slots', 'locale', 'remote', 'remote.mcpConnectors', 'remote.credentials', 'configForms', 'remoteAccess']

interface ConnectorSettings {
  connectors: ConnectorSettingsConfig[]
}

/** Unwrap a Host Remote response with an actionable method name. */
function valueOf<T>(method: string, result: { ok: true; value: T } | { ok: false; error: { message: string } }): T {
  if (!result.ok) throw new Error(method + ': ' + result.error.message)
  return result.value
}

/** Mount the connector page only while the Desktop Host serves its manager. */
export function apply(ctx: ClientContext): void {
  ctx.effect(() => ctx.locale.register(NS, { zh, en, ja, es, fr, de, ru, pt }), 'ui-mcp-connectors: dictionaries')
  const t = ctx.locale.bind(NS)
  const form = ctx.configForms.get<ConnectorSettings>('mcp-connectors')
  const face: ConnectorSettingsFace = {
    list: async () => valueOf('mcpConnectors.list', await ctx.remote.mcpConnectors.list()),
    save: connectors => form.set('connectors', connectors),
    reconnect: async (id) => { valueOf('mcpConnectors.reconnect', await ctx.remote.mcpConnectors.reconnect(id)) },
    setCredential: async (ref, value) => { valueOf('credentials.set', await ctx.remote.credentials.set(ref, value)) },
    clearCredential: async (ref) => { valueOf('credentials.unset', await ctx.remote.credentials.unset(ref)) },
  }
  ctx.effect(
    () => ctx.configForms.whileServed(
      ['mcp-connectors'],
      () => ctx.remoteAccess.whenAccess(
        'mcpConnectors/list',
        () => ctx.slots.inject(
          'plugins.item',
          () => ctx.slots.register({
            name: 'plugins.item',
            id: 'mcp-connectors',
            order: 60,
            label: () => t('title'),
            locale: NS,
            inject: () => face,
          }, ConnectorSettingsTab),
        ),
      ),
    ),
    'ui-mcp-connectors: settings page',
  )
}
