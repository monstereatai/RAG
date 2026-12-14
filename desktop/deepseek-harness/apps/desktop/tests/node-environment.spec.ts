import { delimiter } from 'node:path'
import { expect, it } from 'vitest'
import { desktopHostEnvironment, desktopNodeEnvironment } from '../src/node-environment.ts'

it('sets the Host development flag from Electron packaging state, not inherited shell values', () => {
  expect(desktopHostEnvironment({ DSH_DESKTOP_DEV_MODE: '1', HOME: '/user' }, false)).toEqual({
    DSH_DESKTOP_DEV_MODE: '0', HOME: '/user',
  })
  expect(desktopHostEnvironment({ DSH_DESKTOP_DEV_MODE: '0', HOME: '/user' }, true)).toEqual({
    DSH_DESKTOP_DEV_MODE: '1', HOME: '/user',
  })
})

it('keeps private Desktop launchers out of the Host environment inherited by PTC', () => {
  const environment = { PATH: '/user/bin', HOME: '/user' }
  expect(desktopNodeEnvironment('/desktop/electron', undefined, environment)).toEqual({
    ...environment, ELECTRON_RUN_AS_NODE: '1',
  })
  expect(environment).toEqual({ PATH: '/user/bin', HOME: '/user' })
})

it('provides private launchers only to package installation processes', () => {
  expect(desktopNodeEnvironment('/desktop/electron', '/desktop/bin', { PATH: '/user/bin' })).toEqual({
    ELECTRON_RUN_AS_NODE: '1',
    DSH_DESKTOP_NODE_EXECUTABLE: '/desktop/electron',
    PATH: `/desktop/bin${delimiter}/user/bin`,
  })
})
