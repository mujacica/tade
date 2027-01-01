import type { Settings } from './settings.ts'
import type { PlainFace } from './web-plain.ts'

/**
 * A headless face's tool-server doors, with custom off servers' exact removal
 * previews and one removal door. A face whose switches are refused—another
 * user of a Tade Server, for one—is left untouched: no press and no door.
 */
export function withServerRemoval(
  tools: NonNullable<PlainFace['tools']>,
  settings: Pick<Settings, 'serverRemoval' | 'removeServer'>,
): NonNullable<PlainFace['tools']> {
  if ((tools.switchOff ?? '') !== '') return tools
  return {
    ...tools,
    shown: async () => {
      const shown = await tools.shown()
      return {
        ...shown,
        servers: await Promise.all(
          shown.servers.map(async (server) => {
            if (server.on || server.from === 'catalogue') return server
            const removal = await settings.serverRemoval(server.name)
            return removal === null ? server : { ...server, removal }
          }),
        ),
      }
    },
    remove:
      tools.remove ??
      ((name, was, by) => settings.removeServer({ name, was, by, customOnly: true })),
  }
}
