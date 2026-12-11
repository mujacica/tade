import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { ConfigSchema } from '@tade/core'
import { describe, expect, it } from 'vitest'
import { tmp } from '../../../../test/fixtures/mkrepo.ts'
import { initialState } from '../../src/model.ts'
import type { Wiring } from '../../src/wire/context.ts'
import { type GoneNode, LOOK_EVERY_MS, nodeGoneSays, OwnNode } from '../../src/wire/own-node.ts'
import { Updates } from '../../src/wire/updates.ts'
import { lookWith } from '../updates-fixture.ts'

// Whether the Node a running Tade started on is still on disk: a real file,
// removed the way `brew upgrade node` removes its version folder.

/** A Node-shaped file in a keg-shaped folder, as Homebrew lays one out. */
function keg(): { dir: string; node: string } {
  const dir = join(tmp('tade-own-node-'), 'Cellar', 'node', '26.14.0_2')
  mkdirSync(join(dir, 'bin'), { recursive: true })
  const node = join(dir, 'bin', 'node')
  writeFileSync(node, '#!/bin/sh\n', { mode: 0o755 })
  return { dir, node }
}

/** One look, as the beat makes it, waited for: what it told. */
async function look(own: OwnNode, at: number): Promise<GoneNode[]> {
  const told: GoneNode[] = []
  own.beat(at, (gone) => told.push(gone))
  await own.settled()
  return told
}

describe('a reload owed by the Node Tade runs on', () => {
  it('is owed once the file is gone, looked at every 30 s at most, and told once', async () => {
    const { dir, node } = keg()
    const own = new OwnNode(node, 'v26.14.0')
    expect(await look(own, 0)).toEqual([])
    expect(own.replaced()).toBeNull()

    rmSync(dir, { recursive: true })
    // 30 s have not passed: not looked at yet, however many beats there are.
    for (let at = 1; at < LOOK_EVERY_MS; at += 250) expect(await look(own, at)).toEqual([])
    expect(own.replaced()).toBeNull()

    const gone = { version: 'v26.14.0', path: node }
    expect(await look(own, LOOK_EVERY_MS)).toEqual([gone])
    expect(own.replaced()).toEqual(gone)
    // Said once, and never looked at again.
    expect(await look(own, 10 * LOOK_EVERY_MS)).toEqual([])
    expect(own.replaced()).toEqual(gone)
  })

  it('owes nothing while the Node it started on is there', async () => {
    const own = new OwnNode()
    expect(await look(own, 0)).toEqual([])
    expect(own.replaced()).toBeNull()
  })

  it('turns the strip’s chip into the reload, and tade_updates says why', async () => {
    const gone = { version: 'v26.14.0', path: '/opt/homebrew/Cellar/node/26.14.0_2/bin/node' }
    const none = updates({ ownNode: () => null })
    expect(none.facts()).toEqual({})
    expect(JSON.parse(await none.tools().read(false)).reloadOwed).toBeNull()

    const one = updates({ ownNode: () => gone })
    expect(one.facts()).toEqual({ updates: { behind: 0, running: null, reload: true } })
    expect(JSON.parse(await one.tools().read(false)).reloadOwed).toBe(nodeGoneSays(gone))
    expect(nodeGoneSays(gone)).toBe(
      'The Node this Tade started on (v26.14.0, /opt/homebrew/Cellar/node/26.14.0_2/bin/node) is no longer on disk: it was upgraded or removed under it. This window runs on it until it reloads, and anything it starts that names that file fails.',
    )

    // Its own code changed too: both are said.
    const both = updates({
      ownNode: () => gone,
      ownCode: () => ({ changed: ['packages/app/src/app.ts'], startedOn: null }),
    })
    expect(JSON.parse(await both.tools().read(false)).reloadOwed).toBe(
      `${nodeGoneSays(gone)} Tade's own code changed in its checkout: packages/app/src/app.ts. This window runs the code it opened on until it reloads.`,
    )
  })
})

/** The window's Updates over a wiring with only what the chip and `tade_updates` read. */
function updates(deps: Pick<ConstructorParameters<typeof Updates>[1], 'ownNode' | 'ownCode'>) {
  let state = initialState()
  const wire = {
    opts: {
      config: ConfigSchema.parse({ projects: { shop: { root: '/tmp/shop' } } }),
      home: tmp('tade-own-node-home-'),
      updates: async () => lookWith(),
    },
    get state() {
      return state
    },
    put: (next: typeof state) => {
      state = next
    },
    now: () => 0,
    openedAt: 0,
    draw: () => {},
    note: () => {},
  } as unknown as Wiring
  return new Updates(wire, {
    reload: () => {},
    reloadStops: () => 0,
    terminal: async () => null,
    news: () => {},
    ...deps,
  })
}
