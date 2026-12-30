import { mkdirSync, utimesSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { ConfigSchema, namesUnheard, TADE, type TadeEvent } from '@tade/core'
import { Workbench } from '@tade/workbench'
import { afterEach, describe, expect, it } from 'vitest'
import { mkrepo } from '../../../../test/fixtures/mkrepo.ts'
import { type AppState, initialState } from '../../src/model.ts'
import type { Wiring } from '../../src/wire/context.ts'
import { biggest, DISK_LOOK_MS, DiskWatch, SWEEP_EVERY_MS } from '../../src/wire/disk.ts'

// The disk, looked after from the window: the sweep as it opens and every few
// hours, and the orchestrator told once when a disk is low — against a real
// workbench, a real home and the machine's real free space, with the line set
// where this disk is always under it.

const opened: Workbench[] = []
afterEach(async () => {
  for (const one of opened.splice(0)) await one.close().catch(() => {})
})

async function world(
  disk: { warn_below_gb: number },
  lowShare = 0,
  over: { started?: boolean; config?: object } = {},
) {
  const repo = mkrepo()
  const config = ConfigSchema.parse({
    projects: { shop: { root: repo.root } },
    disk,
    ...over.config,
  })
  writeFileSync(join(repo.home, 'config.yaml'), `projects:\n  shop:\n    root: ${repo.root}\n`)
  const client = await Workbench.open({ home: repo.home })
  opened.push(client)
  let now = 1_000_000
  let state: AppState = initialState()
  const told: string[] = []
  const noted: string[] = []
  const wire = {
    opts: { config, home: repo.home, client },
    get state() {
      return state
    },
    put: (next: AppState) => {
      state = next
    },
    now: () => now,
    draw: () => {},
  } as unknown as Wiring
  const watch = new DiskWatch(
    wire,
    () => ({
      started: over.started ?? true,
      tell: async (text: string) => {
        told.push(text)
      },
      note: (text: string) => {
        noted.push(text)
      },
    }),
    lowShare,
  )
  const lines = async (type: TadeEvent['type']) => client.events({ types: [type] })
  return {
    repo,
    watch,
    told,
    noted,
    config,
    said: () => JSON.stringify(state.transcript.entries),
    lines,
    later: (ms: number) => {
      now += ms
    },
  }
}

describe('the disk watch', () => {
  it('tells the orchestrator once when the disk is low, with what is biggest and whose', async () => {
    const w = await world({ warn_below_gb: 1e9 })
    // A batch tree of a project that was closed: the sweep's to take.
    const batch = join(w.repo.home, 'projects', 'gone', 'batch')
    mkdirSync(join(batch, '.git'), { recursive: true })
    writeFileSync(join(batch, 'big'), 'x'.repeat(200_000))
    await w.watch.look()
    expect(w.told).toHaveLength(1)
    const [said] = w.told
    expect(said).toContain('is running out')
    expect(said).toContain('Tade could clean up')
    expect(said).toContain('1 batch trees')
    expect(said).toContain(batch)
    const [line] = await w.lines('disk_low')
    expect(line?.detail.path).toBe(w.repo.home)
    // Still low at the next look: nothing new to say.
    await w.watch.look()
    expect(w.told).toHaveLength(1)
  })

  it('counts a disk low by its share too, where the gigabytes would never say it', async () => {
    const w = await world({ warn_below_gb: 0.000001 }, 1)
    await w.watch.look()
    expect(w.told).toHaveLength(1)
  })

  it('tells Tade of all but the folders of a company kept from it, which it counts', async () => {
    const w = await world({ warn_below_gb: 1e9 }, 0, {
      config: {
        orchestrator: { per_company: true },
        groups: { northwind: { title: 'Northwind', company: true } },
        projects: {
          notebook: { root: '/made-up/notebook' },
          ledger: { root: '/made-up/ledger', group: 'northwind' },
        },
      },
    })
    const documents = (project: string) => {
      const dir = join(w.repo.home, 'projects', project, 'documents')
      mkdirSync(dir, { recursive: true })
      writeFileSync(join(dir, 'report.md'), 'x'.repeat(100_000))
      return dir
    }
    const mine = documents('notebook')
    const theirs = documents('ledger')
    await w.watch.look()
    const [said = ''] = w.told
    expect(said).toContain(mine)
    expect(said).not.toContain('ledger')
    expect(said).toMatch(/Not named here: 1 more, .+ of projects you do not hear of/)
    // Nothing in it that the orchestrator's own last check would keep all of it back for.
    expect(namesUnheard(w.config, TADE, said)).toBe(false)
    expect(w.said()).toContain('was told what is taking it, but for a folder')
    expect(w.said()).not.toContain('ledger')
    // The journal has all of it.
    expect(JSON.stringify((await w.lines('disk_low'))[0]?.detail.top)).toContain(theirs)
  })

  it('never says the orchestrator was told where it is not running yet', async () => {
    const w = await world({ warn_below_gb: 1e9 }, 0, { started: false })
    await w.watch.look()
    expect(w.told).toEqual([])
    expect(w.noted).toHaveLength(1)
    expect(w.said()).toContain('is told with the next thing you say')
    expect(w.said()).not.toContain('was told')
  })

  it('says nothing about a disk with room', async () => {
    const w = await world({ warn_below_gb: 0.000001 })
    await w.watch.look()
    expect(w.told).toEqual([])
    expect(await w.lines('disk_low')).toEqual([])
  })

  it('sweeps as the window opens and every few hours, and only looks between', async () => {
    const w = await world({ warn_below_gb: 0.000001 })
    const old = (name: string) => {
      const dir = join(w.repo.home, 'projects', 'shop', 'saved', name)
      mkdirSync(dir, { recursive: true })
      const then = new Date(Date.now() - 60 * 86_400_000)
      utimesSync(dir, then, then)
      return dir
    }
    const first = old('first')
    w.watch.beat()
    await until(async () => (await w.lines('disk_swept')).length === 1)
    const [line] = await w.lines('disk_swept')
    expect(line?.detail.saved).toMatchObject({ count: 1, paths: [first] })
    expect(line?.detail.patches).toEqual([])
    // Between sweeps a beat only looks at the free space, and takes nothing.
    const second = old('second')
    for (const step of [DISK_LOOK_MS, DISK_LOOK_MS]) {
      w.later(step)
      await until(async () => {
        w.watch.beat()
        return true
      })
    }
    expect(await w.lines('disk_swept')).toHaveLength(1)
    w.later(SWEEP_EVERY_MS)
    await until(async () => {
      w.watch.beat()
      return (await w.lines('disk_swept')).length === 2
    })
    expect((await w.lines('disk_swept'))[1]?.detail.saved).toMatchObject({ paths: [second] })
  })
})

describe('the biggest of Tade’s folders', () => {
  it('are measured biggest first, each said to be Tade’s to clean or a person’s', async () => {
    const repo = mkrepo()
    const documents = join(repo.home, 'projects', 'shop', 'documents', 'research')
    const saved = join(repo.home, 'projects', 'shop', 'saved', 'gone')
    mkdirSync(documents, { recursive: true })
    mkdirSync(saved, { recursive: true })
    writeFileSync(join(documents, 'film.mp4'), 'x'.repeat(400_000))
    writeFileSync(join(saved, 'a.patch'), 'x'.repeat(100_000))
    const top = await biggest(repo.home)
    expect(top.map((one) => [one.path, one.whose])).toEqual([
      [join(repo.home, 'projects', 'shop', 'documents'), 'person'],
      [join(repo.home, 'projects', 'shop', 'saved'), 'tade'],
    ])
  })
})

async function until(check: () => Promise<boolean>): Promise<void> {
  const deadline = Date.now() + 60_000
  while (!(await check())) {
    if (Date.now() > deadline) throw new Error('timed out')
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
}
