import { expect, it } from 'vitest'
import { ShortcutRegistry } from '@deepseek-ai/dsh-client-shortcuts/src/client/registry.ts'
import type { ShortcutCommandId } from '@deepseek-ai/dsh-client-shortcuts/client'
import { collaborationSearchDefaults } from '../src/client/collaboration-shortcut.ts'

it('activates enterprise search with the real cross-platform shortcut registry', () => {
  const registry = new ShortcutRegistry('desktop', 'macos')
  const dispose = registry.register({
    id: 'collaboration.search' as ShortcutCommandId,
    label: () => 'Enterprise search',
    defaults: collaborationSearchDefaults,
    regions: ['page', 'editable'],
    modals: [],
    resolve: () => ({ status: 'pass' }),
  })
  expect(registry.definitions()).toHaveLength(1)
  expect(collaborationSearchDefaults['desktop:macos']).toEqual({ code: 'KeyK', modifiers: ['primary', 'shift'] })
  dispose()
  expect(registry.definitions()).toHaveLength(0)
})
