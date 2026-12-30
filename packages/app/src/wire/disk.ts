import { readdir, stat, statfs } from 'node:fs/promises'
import { join } from 'node:path'
import {
  bytesSaid,
  type DiskConsumer,
  diskLowSays,
  namesUnheard,
  runProgram,
  stringEnv,
  sweptSays,
  TADE,
} from '@tade/core'
import type { Swept } from '@tade/workbench'
import { notify, type Wiring } from './context.ts'
import { DiskLedgerWatch, type LedgerDeps } from './disk-ledger.ts'
import { type Tellable, tellOrKeep } from './handed.ts'

// The disk, looked after while a window is open: the sweep, and the watch.
//
// **The sweep** (`@tade/workbench`'s `sweep.ts`) runs once as the window opens
// and every `SWEEP_EVERY_MS` after, and takes away what agents that are done
// left behind. It is the workbench's and runs there, one pass at a time; this
// only says when, and says on screen what it took.
//
// **The watch** looks at the free space under Tade's home and every project's
// checkout every `DISK_LOOK_MS` — one `statfs` each, nothing walked — and when
// one has less free than `disk.warn_below_gb`, or than `LOW_SHARE` of it,
// tells the orchestrator once: what is free, the biggest of Tade's folders on
// it, and what the sweep could still take against what needs a person. It is
// told again only after that disk has come back over (`RECOVERED`), so a disk
// that hovers at the line is one message and not one every ten minutes.
//
// Telling is all it does. What to delete that the sweep may not is somebody's
// to decide — an undecided document, a conversation, work in a worktree — and
// the orchestrator is told to ask, never to delete.
//
// **The ledger** (`disk-ledger.ts`) sizes the folders running agents write in
// every `LEDGER_EVERY_MS`, on the same beat and one thing at a time, which is
// what `tade disk` and the per-agent soft cap read.

/** How often the sweep runs while a window is open. */
export const SWEEP_EVERY_MS = 6 * 3_600_000
/** How often the free space is looked at. */
export const DISK_LOOK_MS = 10 * 60_000
/**
 * …or less than this share of the disk free, where that is more: a disk small enough that the
 * gigabytes never say it. It was `disk.warn_below_percent` (`LOW_DISK_IS_ONE_ROW`, `gone.ts`).
 */
export const LOW_SHARE = 0.05
/** A disk told about is told again only once its free space is this much over the line. */
const RECOVERED = 1.2
/** Measuring the biggest folders, at most: a walk of a home of tens of gigabytes. */
const MEASURE_MS = 120_000
/** The most folders named in a warning. */
const MOST_NAMED = 8

export class DiskWatch {
  private readonly wire: Wiring
  private readonly orchestrator: (about?: string | null) => Tellable
  private sweptAt = Number.NEGATIVE_INFINITY
  /**
   * The first look is a look's time after the window opens, never on its
   * second beat: a disk does not fill in ten minutes, and every window a test
   * opens on a small CI disk would otherwise begin by warning about it.
   */
  private lookedAt: number | null = null
  private busy = false
  /** The disks told about, by device, until they recover. */
  private readonly told = new Set<number>()
  /** Why the last look could not be had, said once. */
  private trouble: string | null = null

  /** `LOW_SHARE`, but for a test, which cannot know how full the disk it runs on is. */
  private readonly lowShare: number
  readonly ledger: DiskLedgerWatch

  constructor(
    wire: Wiring,
    orchestrator: (about?: string | null) => Tellable,
    lowShare = LOW_SHARE,
    ledger: LedgerDeps = {},
  ) {
    this.wire = wire
    this.orchestrator = orchestrator
    this.lowShare = lowShare
    this.ledger = new DiskLedgerWatch(wire, ledger)
  }

  /** The beat: sweep or look where one is due. Returns at once; one thing at a time. */
  beat(): void {
    if (this.busy) return
    const now = this.wire.now()
    this.lookedAt ??= now
    if (now - this.sweptAt >= SWEEP_EVERY_MS) {
      this.sweptAt = now
      this.run(async () => {
        await this.sweep()
      })
    } else if (now - this.lookedAt >= DISK_LOOK_MS) {
      this.lookedAt = now
      this.run(() => this.look())
    } else if (this.ledger.due(now)) {
      this.run(() => this.ledger.look())
    }
  }

  private run(step: () => Promise<void>): void {
    this.busy = true
    void step()
      .catch((err: unknown) => this.troubled(err))
      .finally(() => {
        this.busy = false
      })
  }

  /** One pass of the sweep, and a line on screen where it took something. */
  async sweep(): Promise<Swept> {
    const swept = await this.wire.opts.client.sweepDisk(true)
    const says = sweptSays(swept.tallies, true)
    if (says) {
      notify(this.wire, says)
      this.wire.draw()
    }
    return swept
  }

  /** One look at every disk Tade's things are on; the orchestrator told about each newly low. */
  async look(): Promise<void> {
    const config = this.wire.opts.config
    const paths = [this.wire.opts.home, ...Object.values(config.projects).map((one) => one.root)]
    const seen = new Set<number>()
    for (const path of paths) {
      const dev = await stat(path).then(
        (one) => one.dev,
        (err: NodeJS.ErrnoException) => {
          // A project whose folder is gone has no disk to look at; its own page says so.
          if (err.code === 'ENOENT') return null
          throw err
        },
      )
      if (dev === null || seen.has(dev)) continue
      seen.add(dev)
      const fs = await statfs(path)
      const free = fs.bavail * fs.bsize
      const size = fs.blocks * fs.bsize
      const line = Math.max(config.disk.warn_below_gb * 1e9, size * this.lowShare)
      if (free >= line * RECOVERED) this.told.delete(dev)
      if (free >= line || this.told.has(dev)) continue
      this.told.add(dev)
      await this.warn(path, free, size)
    }
    this.trouble = null
  }

  private async warn(path: string, free: number, size: number): Promise<void> {
    const could = await this.wire.opts.client.sweepDisk(false)
    const top = await biggest(this.wire.opts.home)
    // Tade's to hear of, all but what names a company kept from it: that is counted, never named,
    // since one such path would keep the whole warning from it (`Orchestrator.mayBeTold`).
    const { config } = this.wire.opts
    const kept = top.filter((one) => namesUnheard(config, TADE, one.path))
    const text = diskLowSays({
      path,
      free,
      size,
      top: top.filter((one) => !kept.includes(one)),
      could: sweptSays(could.tallies, false),
      kept,
    })
    await this.wire.opts.client.log.append({
      type: 'disk_low',
      detail: {
        path,
        free,
        size,
        top: top.map((one) => ({ path: one.path, bytes: one.bytes, whose: one.whose })),
        could: sweptSays(could.tallies, false),
      },
    })
    const orchestrator = this.orchestrator()
    const told = namesUnheard(config, TADE, text)
      ? // The disk itself names a project it may not hear of. `tellOrKeep` below still hands the
        // text over, and `Orchestrator.mayBeTold` refuses it with its own line on screen — "not
        // told to …, which may not hear of all of it" — so this line need not say it twice.
        ''
      : orchestrator.started
        ? `: the orchestrator was told what is taking it${keptSays(kept)}`
        : `: the orchestrator is told with the next thing you say what is taking it${keptSays(kept)}`
    notify(this.wire, `The disk under ${path} has ${bytesSaid(free)} free${told}.`)
    this.wire.draw()
    tellOrKeep(this.wire, orchestrator, text, 'the disk is running out')
  }

  private troubled(err: unknown): void {
    const said = `Tade could not look after the disk: ${err instanceof Error ? err.message : String(err)}`
    if (said === this.trouble) return
    this.trouble = said
    notify(this.wire, said)
    this.wire.draw()
  }
}

/** What was left out of what the orchestrator is told, for the person; empty where nothing was. */
function keptSays(kept: readonly DiskConsumer[]): string {
  if (kept.length === 0) return ''
  const bytes = bytesSaid(kept.reduce((sum, one) => sum + one.bytes, 0))
  return `, but for ${kept.length === 1 ? 'a folder' : `${kept.length} folders`} (${bytes}) of projects it does not hear of`
}

/**
 * The biggest of Tade's own folders, biggest first: what the sweep may take
 * (batch trees, saved patches) and what needs a person (documents,
 * conversations, worktrees of tasks still there).
 */
export async function biggest(home: string): Promise<DiskConsumer[]> {
  const places: { path: string; whose: DiskConsumer['whose'] }[] = [
    { path: join(home, 'saved'), whose: 'tade' },
    { path: join(home, 'worktrees'), whose: 'person' },
  ]
  for (const project of await names(join(home, 'projects'))) {
    const dir = join(home, 'projects', project)
    places.push(
      { path: join(dir, 'batch'), whose: 'tade' },
      { path: join(dir, 'saved'), whose: 'tade' },
      { path: join(dir, 'documents'), whose: 'person' },
    )
  }
  for (const account of await names(join(home, 'accounts'))) {
    places.push({ path: join(home, 'accounts', account, 'projects'), whose: 'person' })
  }
  const there: typeof places = []
  for (const one of places) {
    if (await stat(one.path).then(() => true, missing)) there.push(one)
  }
  if (there.length === 0) return []
  const ran = await runProgram('du', ['-sk', ...there.map((one) => one.path)], {
    timeoutMs: MEASURE_MS,
    cwd: '/',
    env: { ...stringEnv(process.env), LC_ALL: 'C' },
  })
  // `du` exits 1 where one file could not be read, and still sizes the rest.
  const sizes = new Map<string, number>()
  for (const line of ran.stdout.split('\n')) {
    const [blocks, ...rest] = line.split('\t')
    if (blocks && rest.length > 0) sizes.set(rest.join('\t'), Number(blocks) * 1024)
  }
  if (sizes.size === 0)
    throw new Error(`the biggest folders could not be measured: du exited ${ran.code}`)
  return there
    .flatMap((one) => {
      const bytes = sizes.get(one.path)
      return bytes ? [{ ...one, bytes }] : []
    })
    .sort((a, b) => b.bytes - a.bytes)
    .slice(0, MOST_NAMED)
}

async function names(dir: string): Promise<string[]> {
  return readdir(dir).catch((err: NodeJS.ErrnoException) => {
    if (err.code === 'ENOENT') return []
    throw err
  })
}

function missing(err: NodeJS.ErrnoException): boolean {
  if (err.code === 'ENOENT') return false
  throw err
}
