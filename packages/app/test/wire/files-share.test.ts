import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ConfigSchema, type TadeEvent, taskDocumentsDir } from '@tade/core'
import { describe, expect, it } from 'vitest'
import { type AppState, initialState } from '../../src/model.ts'
import { filePanel } from '../../src/panels/file/state.ts'
import type { Wiring } from '../../src/wire/context.ts'
import { Files } from '../../src/wire/files.ts'
import { Links } from '../../src/wire/links.ts'
import { shareStoreFor, sharingFor } from '../../src/wire/web-shares.ts'

// Share on the file viewer: a task's document, open in the window, is shared
// in one press — the link made for that document alone and put on the
// clipboard, as Share its changes does for a task's change.

const TASK = 'app/plan'

async function world() {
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
  const store = shareStoreFor({ home })
  await store.open()
  const sharing = sharingFor(store, {
    home,
    config: () => ConfigSchema.parse({}),
    events: () => events,
    known: (task) => task === TASK,
    steering: () => ({ how: null, why: 'not here' }),
    steer: async () => {},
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
  return { files, store, copied, path, notice: () => state.notice }
}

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
