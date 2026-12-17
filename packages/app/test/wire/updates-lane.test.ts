import { ConfigSchema } from '@tade/core'
import { describe, expect, it } from 'vitest'
import type { Wiring } from '../../src/wire/context.ts'
import { laneForUpdates } from '../../src/wire/updates.ts'

// An update with no screen (`tade serve`), asked from the person's phone: typed
// into a lane the workbench opens, which the Desk's Shells shows and types into
// — never refused for there being nobody in front of a window.

function wireWith(projects: Record<string, object>, open: string[]) {
  const opened: object[] = []
  const wire = {
    opts: {
      config: ConfigSchema.parse({ projects }),
      client: {
        terminals: (project: string) =>
          open
            .filter((id) => id.startsWith(`${project}/`))
            .map((id) => ({ id, name: id.slice(project.length + 1) })),
        openTerminal: async (req: { project: string; name: string }) => {
          opened.push(req)
          return { id: `${req.project}/${req.name}` }
        },
      },
    },
  } as unknown as Wiring
  return { wire, opened }
}

describe('the lane an update runs in with no screen', () => {
  it('opens one in the first project, and finds it again by its name', async () => {
    const none = wireWith({ shop: { root: '/nowhere' } }, [])
    expect(await laneForUpdates(none.wire, 'updates')).toBe('shop/updates')
    expect(none.opened).toEqual([{ project: 'shop', name: 'updates', cols: 100, rows: 30 }])
    const there = wireWith({ shop: { root: '/nowhere' } }, ['shop/updates'])
    expect(await laneForUpdates(there.wire, 'updates')).toBe('shop/updates')
    expect(there.opened).toEqual([])
  })

  it('is none with no project to open a shell in', async () => {
    expect(await laneForUpdates(wireWith({}, []).wire, 'updates')).toBeNull()
  })
})
