import {
  copyFileSync,
  linkSync,
  mkdirSync,
  renameSync,
  symlinkSync,
  truncateSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { promptWithImages, runFolderName, type WorkEvent } from '@tade/harnesses-core'
import { WorkKept } from '@tade/web'
import type { WorkSource } from '@tade/workbench'
import { describe, expect, it } from 'vitest'
import { tmp } from '../../../../test/fixtures/mkrepo.ts'
import { IMAGE_MAX_BYTES } from '../../src/images.ts'
import { sentPictures } from '../../src/wire/web-sent-pictures.ts'
import { runWorkJob } from '../../src/wire/work.ts'
import { WorkBusy, type WorkDoor } from '../../src/wire/work-door.ts'

// What the window sends of a picture an agent was sent: a file Tade wrote for
// that agent and that its record names, and nothing else there is to be found.

const TASK = 'shop/refunds'
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex')
const image = (bytes: Buffer) => ({ data: bytes.toString('base64'), mimeType: 'image/png' })
const wanted = { record: 'wk', n: 4, at: 0 }
const signal = new AbortController().signal

function world(over: { door?: WorkDoor; runDir?: string } = {}) {
  const runDir = over.runDir ?? join(tmp('tade-sent-'), 'runs')
  const folder = join(runDir, 'claude', runFolderName(`${TASK}/agent`))
  mkdirSync(folder, { recursive: true })
  /** A picture sent as Tade sends one; where it put it. */
  const sent = (bytes = PNG, dir = folder) =>
    /\[picture: (.+)\]/.exec(promptWithImages('look', [image(bytes)], dir))?.[1] ?? ''
  let event: object = { kind: 'sent', text: 'look', images: [] }
  let reset = false
  const asked: object[] = []
  const troubles: string[] = []
  const door: WorkDoor = over.door ?? {
    ask: (job, stop) =>
      runWorkJob(
        job,
        {
          adapter: () => ({
            work: async (_task, _cwd, ask) => {
              asked.push(ask)
              const events = reset ? [] : [{ n: wanted.n, at: 0, ...event } as WorkEvent]
              return { record: 'wk', reset, events, earlier: null, next: 4, more: false }
            },
            workThreads: async () => [],
          }),
          wait: async () => {},
          now: () => 0,
          text: null,
          kept: new WorkKept(),
        },
        () => stop.aborted,
      ),
  }
  const source: WorkSource = {
    harness: 'claude-code',
    task: TASK,
    cwd: '/work/shop',
    options: { runDir, socketDir: 's', approvals: 'bypass' },
    everyMs: 250,
    can: {} as WorkSource['can'],
  }
  const read = sentPictures({
    door,
    source: async (task) => (task === TASK ? source : null),
    trouble: (_task, err) => troubles.push(err.message),
  })
  return {
    runDir,
    folder,
    asked,
    troubles,
    sent,
    gone: () => {
      reset = true
    },
    says: (next: object) => {
      event = next
    },
    /** What is sent where the record names these. */
    of: (images: string[], at = 0) => {
      event = { kind: 'sent', text: 'look', images }
      return read(TASK, { ...wanted, at }, signal)
    },
    read,
  }
}

describe('a picture an agent was sent', () => {
  it('is the file Tade wrote for it, by where its record says it was said', async () => {
    const one = world()
    const path = one.sent()
    expect(await one.of([path])).toEqual({ type: 'image/png', bytes: PNG })
    expect(await one.of(['picture', path], 1)).toEqual({ type: 'image/png', bytes: PNG })
    expect(one.asked[0]).toEqual({ thread: null, record: 'wk', after: 3, limit: 1 })
    expect(one.troubles).toEqual([])
  })

  it('is nothing where the record has no such picture, or no such event', async () => {
    const one = world()
    const path = one.sent()
    expect(await one.of([path], 1)).toBeNull()
    expect(await one.of(['picture'])).toBeNull()
    one.says({
      kind: 'reply',
      message: null,
      text: `[picture: ${path}]`,
      part: null,
      images: [path],
    })
    expect(await one.read(TASK, wanted, signal)).toBeNull()
    expect(await one.read('shop/another', wanted, signal)).toBeNull()
    one.gone()
    expect(await one.of([path])).toBeNull()
    expect(one.troubles).toEqual([])
  })

  it('is never another file, wherever the record says it is', async () => {
    const one = world()
    const path = one.sent()
    const name = path.split('/').at(-1) ?? ''
    const outside = join(tmp('tade-sent-out-'), name)
    copyFileSync(path, outside)
    // Another agent's, and one beside the folder: pictures, and not this agent's.
    const other = one.sent(PNG, join(one.runDir, 'claude', runFolderName('shop/other/agent')))
    const beside = join(one.folder, name)
    copyFileSync(path, beside)
    const deep = join(one.folder, 'attachments', 'in', name)
    mkdirSync(join(one.folder, 'attachments', 'in'))
    copyFileSync(path, deep)
    const own = join(one.folder, 'attachments', 'settings.png')
    copyFileSync(path, own)
    const walked = `${one.folder}/attachments/../attachments/${name}`
    for (const said of [outside, other, beside, deep, own, walked, name, `.${path}`, '', '/'])
      expect(await one.of([said]), said).toBeNull()
    expect(await one.of([path])).not.toBeNull()
  })

  it('is never what a link leads to', async () => {
    const one = world()
    const path = one.sent()
    const secret = join(tmp('tade-sent-out-'), 'secret.png')
    writeFileSync(secret, PNG)
    const named = (n: number) => path.replace(/[0-9a-f]{8}-/, `0000000${n}-`)
    symlinkSync(secret, named(1))
    // A second name for a file is that file, whatever folder it is in.
    linkSync(secret, named(2))
    symlinkSync(path, named(3))
    for (const n of [1, 2, 3]) expect(await one.of([named(n)]), `${n}`).toBeNull()
    expect(await one.of([path])).not.toBeNull()
    // Nor through a folder that is one.
    const attachments = join(one.folder, 'attachments')
    renameSync(attachments, join(one.runDir, 'moved'))
    symlinkSync(join(one.runDir, 'moved'), attachments)
    expect(await one.of([path])).toBeNull()
    expect(one.troubles).toEqual([])
  })

  it('is drawn where Tade’s own home is reached through a link', async () => {
    const real = join(tmp('tade-sent-home-'), 'runs')
    mkdirSync(real)
    const through = join(tmp('tade-sent-home-'), 'linked')
    symlinkSync(real, through)
    const one = world({ runDir: through })
    expect(await one.of([one.sent()])).toEqual({ type: 'image/png', bytes: PNG })
  })

  it('is a picture by its own bytes, and no bigger than Tade sends one', async () => {
    const one = world()
    for (const text of ['<svg onload="x"/>', 'TOKEN=abcdef', ''])
      expect(await one.of([one.sent(Buffer.from(text))]), text).toBeNull()
    const big = one.sent()
    truncateSync(big, IMAGE_MAX_BYTES + 1)
    expect(await one.of([big])).toBeNull()
    const folder = one.sent().replace(/[0-9a-f]{8}-/, '00000009-')
    mkdirSync(folder)
    expect(await one.of([folder])).toBeNull()
    expect(await one.of([folder.replace('00000009', '00000008')])).toBeNull()
    expect(one.troubles).toEqual([])
  })

  it('that could not be looked for is nothing, and is said at the machine once it is trouble', async () => {
    const broke = world({ door: { ask: () => Promise.reject(new Error('the record is bad')) } })
    expect(await broke.of(['x'])).toBeNull()
    expect(broke.troubles).toEqual(['the record is bad'])
    const busy = world({ door: { ask: () => Promise.reject(new WorkBusy('busy')) } })
    expect(await busy.of(['x'])).toBeNull()
    expect(busy.troubles).toEqual([])
  })
})
