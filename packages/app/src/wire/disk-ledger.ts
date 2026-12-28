import { readdir, readFile, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import {
  askedIn,
  DISK_CAP_ANSWERS,
  type DiskMeasure,
  diskCapQuestion,
  diskCapSays,
  expandHome,
  pastSoftCap,
  runProgram,
  sharedBuildFolders,
  stringEnv,
  workspaceFor,
} from '@tade/core'
import type { Wiring } from './context.ts'

// The disk ledger's looks (`@tade/core`'s `disk-ledger.ts` has the why): once
// an hour while a window is open, the folders running agents write in are
// sized with one `du` under a deadline and written down as `disk_measured`;
// then any agent whose own folders grew past `disk.agent_soft_gb` since it
// began is asked about in the Inbox, once.
//
// Which folders: where each running agent works; its harness's scratch folder,
// where its harness gives one (`scratchFolders`); and the build folders made
// from it — Xcode's DerivedData names the project it built in `info.plist`, and
// a project's declared shared build folders come from its config. A project's
// own checkout under `workspace: checkout`, a declared shared build folder, and
// any folder two agents work in are shared: growth is the folder's, never an
// agent's.
//
// Nothing here waits without a deadline, and a look that could not size a
// folder writes `bytes: null` for it rather than nought.

/** How often the folders are sized: `du` over a checkout is seconds. */
export const LEDGER_EVERY_MS = 3_600_000
/** Sizing every folder in one look, at most. */
const SIZE_MS = 120_000
/** Where Xcode builds unless a project says otherwise. */
const DERIVED = join(homedir(), 'Library', 'Developer', 'Xcode', 'DerivedData')

/** One folder to size, before it is sized. */
interface Place {
  path: string
  kind: DiskMeasure['kind']
  tasks: Set<string>
  shared: boolean
}

/** What the ledger needs of the window: lent for a test. */
export interface LedgerDeps {
  /** Where Xcode builds: the machine's DerivedData unless a test says. */
  derived?: string
}

export class DiskLedgerWatch {
  private readonly wire: Wiring
  private readonly derived: string
  private lookedAt: number | null = null

  constructor(wire: Wiring, deps: LedgerDeps = {}) {
    this.wire = wire
    this.derived = deps.derived ?? DERIVED
  }

  /** Whether a look is due now; the first an hour after the window opens. */
  due(now: number): boolean {
    this.lookedAt ??= now
    if (now - this.lookedAt < LEDGER_EVERY_MS) return false
    this.lookedAt = now
    return true
  }

  /** One look: the folders sized and written down, then the soft cap asked about. */
  async look(): Promise<void> {
    const folders = await this.measure()
    if (folders.length > 0) {
      await this.wire.opts.client.log.append({ type: 'disk_measured', detail: { folders } })
    }
    await this.askPastCap()
  }

  /** The folders running agents write in, each sized. */
  async measure(): Promise<DiskMeasure[]> {
    const client = this.wire.opts.client
    const config = this.wire.opts.config
    const places = new Map<string, Place>()
    const add = (path: string, kind: Place['kind'], task: string, shared: boolean) => {
      const at = resolve(path)
      const one = places.get(at) ?? { path: at, kind, tasks: new Set<string>(), shared }
      one.tasks.add(task)
      one.shared ||= shared || one.tasks.size > 1
      places.set(at, one)
    }
    const builds = await this.buildsByProject()
    for (const run of client.runs()) {
      const task = run.task as string
      const cwd = this.wire.live?.worktreeOf(task) ?? null
      if (!cwd) continue
      const project = task.split('/')[0] ?? ''
      const configured = config.projects[project]
      const root = configured?.root
      const inCheckout =
        workspaceFor(config, project) === 'checkout' ||
        (root !== undefined && resolve(expandHome(root)) === resolve(cwd))
      add(cwd, 'work', task, inCheckout)
      for (const folder of await client.scratchFolders(task, cwd))
        add(folder, 'scratch', task, false)
      for (const folder of builds.get(resolve(cwd)) ?? []) add(folder, 'build', task, inCheckout)
      const shared = configured?.builds?.shared
      // Shared by the project, not owned by whichever agent happens to be running.
      if (shared) {
        for (const { folder } of sharedBuildFolders(expandHome(shared)))
          add(folder, 'build', task, true)
      }
    }
    if (places.size === 0) return []
    const sizes = await sized([...places.keys()])
    return [...places.values()].map((one) => ({
      path: one.path,
      bytes: sizes.get(one.path) ?? null,
      kind: one.kind,
      tasks: [...one.tasks].sort(),
      shared: one.shared,
    }))
  }

  /**
   * Xcode's build folders, by the folder of the project each was built from:
   * its `info.plist` names the workspace, whose folder is the project's.
   */
  private async buildsByProject(): Promise<Map<string, string[]>> {
    const found = new Map<string, string[]>()
    const names = await readdir(this.derived).catch((err: NodeJS.ErrnoException) => {
      if (err.code === 'ENOENT') return [] as string[]
      throw err
    })
    for (const name of names) {
      const folder = join(this.derived, name)
      const plist = await readFile(join(folder, 'info.plist'), 'utf8').catch(
        (err: NodeJS.ErrnoException) => {
          // A cache folder beside the builds has none: it is nobody's build.
          if (err.code === 'ENOENT' || err.code === 'ENOTDIR') return null
          throw err
        },
      )
      const built = plist ? workspaceIn(plist) : null
      if (!built) continue
      const from = resolve(built, '..')
      found.set(from, [...(found.get(from) ?? []), folder])
    }
    return found
  }

  /** Each agent newly past the soft cap, asked about in the Inbox, once. */
  private async askPastCap(): Promise<void> {
    const cap = this.wire.opts.config.disk.agent_soft_gb * 1e9
    if (!(cap > 0)) return
    const client = this.wire.opts.client
    const lines = await client.events({ types: ['disk_measured', 'question_asked'] })
    const asked = new Set(askedIn(lines).map((one) => one.id))
    for (const one of pastSoftCap(lines, cap, asked)) {
      await client.log.append({
        type: 'question_asked',
        task: one.task,
        detail: {
          id: diskCapQuestion(one.task),
          question: diskCapSays(one, cap),
          options: [...DISK_CAP_ANSWERS],
          recommended: 0,
          to: 'person',
          by: 'tade',
        },
      })
    }
  }
}

/** The workspace an Xcode `info.plist` names, or null. */
export function workspaceIn(plist: string): string | null {
  const found = /<key>WorkspacePath<\/key>\s*<string>([^<]+)<\/string>/.exec(plist)
  return found?.[1] ?? null
}

/** The folders' sizes in bytes, by path, from one `du`: a folder it could not size is missing. */
export async function sized(paths: readonly string[]): Promise<Map<string, number>> {
  const there: string[] = []
  for (const path of paths) {
    if (await stat(path).then(() => true, gone)) there.push(path)
  }
  const sizes = new Map<string, number>()
  if (there.length === 0) return sizes
  const ran = await runProgram('du', ['-sk', ...there], {
    timeoutMs: SIZE_MS,
    cwd: '/',
    env: { ...stringEnv(process.env), LC_ALL: 'C' },
  })
  // `du` exits 1 where one file could not be read, and still sizes the rest.
  for (const line of ran.stdout.split('\n')) {
    const [blocks, ...rest] = line.split('\t')
    if (blocks && rest.length > 0) sizes.set(rest.join('\t'), Number(blocks) * 1024)
  }
  return sizes
}

function gone(err: NodeJS.ErrnoException): boolean {
  if (err.code === 'ENOENT') return false
  throw err
}
