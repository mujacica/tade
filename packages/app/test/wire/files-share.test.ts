import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ConfigSchema, type TadeEvent, taskDocumentsDir } from '@tade/core'
import { describe, expect, it } from 'vitest'
import { type AppState, initialState } from '../../src/model.ts'
import { filePanel } from '../../src/panels/file/state.ts'
import { type Panel, panelDismiss, panelKey } from '../../src/panels.ts'
import { Router } from '../../src/wire/actions.ts'
import type { Wiring } from '../../src/wire/context.ts'
import { Files } from '../../src/wire/files.ts'
import { Links } from '../../src/wire/links.ts'
import { shareStoreFor, sharingFor } from '../../src/wire/web-shares.ts'

// Share on the file viewer: a task's document, open in the window, is shared
// in one press — the link made for that document alone and put on the
// clipboard, as Share its changes does for a task's change.

const TASK = 'app/plan'

async function world(server: string | null = null) {
  const home = await mkdtemp(join(tmpdir(), 'tade-files-share-'))
  const path = join(taskDocumentsDir(home, TASK), 'plan.md')
  const events = [
    {
      seq: 0,
      ts: new Date().toISOString(),
      type: 'document_ready',
      task: TASK,
      detail: { produces: path },
    },
  ] as unknown as TadeEvent[]
  let state: AppState = { ...initialState(), panel: filePanel(path, null, true) }
  const wire = {
    get state() {
      return state
    },
    put: (next: AppState) => {
      state = next
    },
    draw: () => {},
    now: () => Date.now(),
    opts: { home },
    live: { queueFacts: () => ({ events }) },
  } as unknown as Wiring
  const asked: { at: string; share: string; to: string | null }[] = []
  const given: { to: string; name: string; until: string }[] = []
  const people = () => ({
    people: [
      { id: 'u_2', name: 'Ana' },
      { id: 'u_3', name: 'Bo' },
    ],
    more: 2,
    given: [...given],
  })
  const store = shareStoreFor({ home })
  await store.open()
  const sharing = sharingFor(store, {
    home,
    config: () => ConfigSchema.parse({}),
    events: () => events,
    known: (task) => task === TASK,
    steering: () => ({ how: null, why: 'not here' }),
    running: () => false,
    tellReopening: async () => 'untold',
    refused: () => null,
    picksAt: () => server,
    people: async (at, ask) => {
      asked.push({ at, ...ask })
      if (ask.to !== null && ask.to !== 'u_2')
        return { ...people(), said: 'That person does not use this server now.' }
      if (ask.to === 'u_2')
        given.push({ to: 'u_2', name: 'Ana', until: '2026-12-31T10:00:00.000Z' })
      return { ...people(), said: ask.to === null ? null : 'Shared with Ana.' }
    },
  })
  const copied: string[] = []
  const links = new Links(wire, {
    servers: () => [],
    away: () => 'http://localhost:7777',
    copy: async (text) => {
      copied.push(text)
      return true
    },
    sharing: () => sharing,
  })
  const files = new Files(wire, {
    share: (task: string, document: string) => links.share({ task, document, changes: false }),
  } as never)
  return {
    files,
    links,
    store,
    copied,
    asked,
    path,
    notice: () => state.notice,
    panel: () => state.panel,
    put: (panel: Panel) => {
      state = { ...state, panel }
    },
  }
}

/** The wiring a `Links` was made over, for a `Router` to share it. */
const wireOf = (links: Links): Wiring => (links as unknown as { wire: Wiring }).wire

describe('Share on a task’s document in the window', () => {
  it('makes a link to that document and copies it, in one press', async () => {
    const { files, store, copied, path, notice } = await world()
    await files.submits().file?.(filePanel(path, null, true), 'share')
    expect(store.live().map((one) => one.what)).toEqual([
      { project: 'app', task: TASK, document: 'plan.md', changes: false },
    ])
    expect(copied).toHaveLength(1)
    expect(copied[0]).toMatch(/^http:\/\/localhost:7777\//)
    expect(JSON.stringify(notice())).toContain('copied a link')
  })

  it('shares nothing from a file that is no task’s document', async () => {
    const { files, store, copied } = await world()
    await files.submits().file?.(filePanel('/somewhere/else.md', null, true), 'share')
    expect(store.live()).toEqual([])
    expect(copied).toEqual([])
  })
})

describe('Share with somebody on the linked Tade Server, in the window', () => {
  it('offers its people once the link is copied, and hands the share to the one chosen', async () => {
    const { files, links, store, copied, asked, path, notice, panel } = await world('ipax')
    await files.submits().file?.(filePanel(path, null, true), 'share')
    expect(copied).toHaveLength(1)
    const share = store.live()[0]?.id ?? ''
    // Asked for then, for that share: a menu of who may be handed it.
    expect(asked).toEqual([{ at: 'ipax', share, to: null }])
    const open = panel()
    if (open?.kind !== 'menu') throw new Error('no menu of the server’s people')
    expect(open.subject).toEqual({ kind: 'share-with', share })
    expect(open.title).toBe('Share with somebody on ipax')
    const menu = links.menus()['share-with']
    if (!menu) throw new Error('no share-with menu')
    expect(menu.items({ kind: 'share-with', share })).toEqual([
      { id: 'person:u_2', label: 'Ana' },
      { id: 'person:u_3', label: 'Bo' },
      { id: 'more', label: '2 more on ipax', off: 'pick them on its desk' },
    ])
    await menu.choose({ kind: 'share-with', share }, 'person:u_2')
    expect(asked.at(-1)).toEqual({ at: 'ipax', share, to: 'u_2' })
    expect(JSON.stringify(notice())).toContain('Shared with Ana.')
  })

  it('says a pick the server would not make, and lists who has it already as not to be chosen', async () => {
    const { files, links, store, asked, path, notice } = await world('ipax')
    await files.submits().file?.(filePanel(path, null, true), 'share')
    const share = store.live()[0]?.id ?? ''
    const menu = links.menus()['share-with']
    await menu?.choose({ kind: 'share-with', share }, 'person:u_3')
    expect(JSON.stringify(notice())).toContain('does not use this server')
    await menu?.choose({ kind: 'share-with', share }, 'person:u_2')
    await files.submits().file?.(filePanel(path, null, true), 'share')
    const again = store.live().at(-1)?.id ?? ''
    expect(asked.at(-1)).toEqual({ at: 'ipax', share: again, to: null })
    expect(menu?.items({ kind: 'share-with', share: again })[0]).toEqual({
      id: 'person:u_3',
      label: 'Bo',
    })
    expect(menu?.items({ kind: 'share-with', share: again })).toContainEqual({
      id: 'given:u_2',
      label: 'Ana',
      off: 'has it until 2026-12-31',
    })
  })

  it('puts the file viewer back where it was once the menu closes, by a pick, Esc or a click behind', async () => {
    for (const how of ['pick', 'escape', 'behind'] as const) {
      const { files, links, path, panel, put } = await world('ipax')
      const viewer = { ...filePanel(path, null, true), scroll: 7 }
      put(viewer)
      await files.submits().file?.(viewer, 'share')
      const open = panel()
      if (open?.kind !== 'menu') throw new Error('no menu of the server’s people')
      const router = new Router(wireOf(links), { subjects: () => [links, files] } as never)
      const items = links.menus()['share-with']?.items(open.subject as never) ?? []
      if (how === 'pick') await router.submitPanel(open, 'person:u_2')
      else if (how === 'escape') router.applyPanel(panelKey(open, 'escape', '', { items }))
      else router.applyPanel(panelDismiss(open))
      expect(panel(), how).toEqual(viewer)
    }
  })

  it('is the link alone with no such server linked', async () => {
    const { files, asked, path, panel } = await world(null)
    await files.submits().file?.(filePanel(path, null, true), 'share')
    expect(asked).toEqual([])
    expect(panel()?.kind).not.toBe('menu')
  })
})
