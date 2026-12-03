import { writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { join } from 'node:path'
import { ConfigSchema, type ProjectSync as SyncMode, type TadeEvent } from '@tade/core'
import { makeScriptedLink, type ScriptedRemote } from '@tade/remotes-scripted'
import { mintOwner } from '@tade/web'
import { runGit, tmp } from '../../../../test/fixtures/mkrepo.ts'
import type { App } from '../../src/app.ts'
import type { FleetFeeds } from '../../src/wire/feeds.ts'
import type { ProjectSync } from '../../src/wire/project-sync.ts'
import type { Remotes } from '../../src/wire/remotes.ts'
import { until, type Wired } from './harness.ts'

// Two real Tades over one repository: a window each, a home each, a checkout
// each, the vps's away view a real listener and the mac linked to it, so the
// vps is the hub. Their two checkouts begin at one commit of one history and
// name one origin, which is a bare repository here. Nothing is written to any
// home but the two.

/** The parts of a window these tests reach: what keeps the branches in step. */
interface Reached {
  heart: {
    sync: ProjectSync
    duties: { claimants: ReadonlyMap<string, string> }
    remotes: Remotes
    feeds: FleetFeeds
  }
}

/** What nobody looks at is drawn seldom. */
const SELDOM = { frameMs: 1_000, checkLastFrame: false }

export interface Pair {
  mac: App
  vps: App
  /** The vps as the mac reaches it: cut while true, as with its lid shut. */
  cut(on: boolean): void
  /** What each machine's main is now. */
  heads(): { mac: string; vps: string }
  commitOn(which: 'mac' | 'vps', files: Record<string, string>, message?: string): string
  /** Each other's branches and journals handed over, both ways, as the links do by themselves. */
  hand(): Promise<void>
  /** One look by one machine at its own main, and what it said. */
  look(which: 'mac' | 'vps', how?: { again?: boolean }): Promise<string>
  /** The merges one machine's journal says were proposed there, by their tasks. */
  proposed(which: 'mac' | 'vps'): Promise<string[]>
  events(which: 'mac' | 'vps', type: TadeEvent['type']): Promise<readonly TadeEvent[]>
}

export interface PairOptions {
  sync?: SyncMode
  /** What else each machine's project says. */
  project?: Record<string, unknown>
  /** Files both start with, committed on the shared history. */
  files?: Record<string, string>
  now?: () => number
  /** False where the test is about no duty: the hub need not have heard the mac. */
  heard?: boolean
}

export async function twoHomes(
  mac: Wired,
  vps: Wired,
  closing: (() => Promise<unknown>)[],
  opts: PairOptions = {},
): Promise<Pair> {
  if (opts.files) mac.repo.commit('what both begin with', opts.files)
  const origin = join(tmp('tade-origin-'), 'app.git')
  runGit(mac.repo.root, 'clone', '-q', '--bare', mac.repo.root, origin)
  runGit(vps.repo.root, 'fetch', '-q', mac.repo.root, 'main')
  runGit(vps.repo.root, 'reset', '-q', '--hard', 'FETCH_HEAD')
  const named = 'git@github.com:acme/app.git'
  for (const one of [mac, vps]) {
    runGit(one.repo.root, 'remote', 'add', 'origin', named)
    // Named as a forge names it, and fetched from the folder: no network.
    runGit(one.repo.root, 'config', `url.${origin}.insteadOf`, named)
  }

  const port = await new Promise<number>((done) => {
    const look = createServer().listen(0, '127.0.0.1', () => {
      const address = look.address()
      const free = typeof address === 'object' && address !== null ? address.port : 0
      look.close(() => done(free))
    })
  })
  const project = { ...(opts.sync ? { sync: opts.sync } : {}), push: 'never', ...opts.project }
  const session = await mintOwner(vps.home, { port, label: 'mac', from: '' }, Date.now())
  const there = await vps.start({
    ...SELDOM,
    ...(opts.now ? { now: opts.now } : {}),
    config: ConfigSchema.parse({
      projects: { app: { root: vps.repo.root, ...project } },
      surfaces: { web: { enabled: true, port } },
    }),
  })
  let away = false
  const remote: ScriptedRemote = {
    get port() {
      // A port nothing listens on, as a machine that is off.
      return away ? 1 : port
    },
    pair: () => Promise.reject(new Error('paired already')),
    revoke: async () => {},
  }
  const table = new Map<string, ScriptedRemote>([['vps', remote]])
  const here = await mac.start({
    ...SELDOM,
    ...(opts.now ? { now: opts.now } : {}),
    config: ConfigSchema.parse({
      projects: { app: { root: mac.repo.root, ...project } },
      remotes: {
        vps: {
          ssh: 'vps',
          tade: 'tade',
          device: session.device,
          session: session.cookie,
          csrf: session.csrf,
          host: session.host,
        },
      },
    }),
    remoteLinks: { ssh: (options) => makeScriptedLink({ ...options, remotes: table }) },
  })
  closing.push(async () => {
    await here.stop()
    await there.stop()
  })
  const macs = (here as unknown as Reached).heart
  const vpss = (there as unknown as Reached).heart
  const live = () => macs.remotes.reachFor('vps')?.live === true
  await until('the vps linked', live, 30_000)
  // The hub hears from the mac about its duties, so it grants them.
  if (opts.heard !== false) {
    await until('the hub has heard the mac', () => vpss.duties.claimants.size > 0, 30_000)
  }

  const side = (which: 'mac' | 'vps') => (which === 'mac' ? mac : vps)
  const pair: Pair = {
    mac: here,
    vps: there,
    cut: (on) => {
      away = on
    },
    heads: () => ({
      mac: runGit(mac.repo.root, 'rev-parse', 'refs/heads/main').trim(),
      vps: runGit(vps.repo.root, 'rev-parse', 'refs/heads/main').trim(),
    }),
    commitOn: (which, files, message = `work on ${which}`) => {
      const root = side(which).repo.root
      for (const [path, text] of Object.entries(files)) writeFileSync(join(root, path), text)
      runGit(root, 'add', '--', ...Object.keys(files))
      runGit(root, 'commit', '-q', '-m', message)
      return runGit(root, 'rev-parse', 'HEAD').trim()
    },
    hand: async () => {
      await macs.remotes.mirrored()?.lookAgain('app', ['vps'])
      await macs.feeds.share('vps', (name) => macs.remotes.reachFor(name))
    },
    look: async (which, how = {}) => {
      const sync = which === 'mac' ? macs.sync : vpss.sync
      const said = await sync.run('app', {
        fetchOrigin: true,
        mode: opts.sync ?? 'origin',
        asked: false,
        ...how,
      })
      return said.said
    },
    proposed: async (which) =>
      (await pair.events(which, 'task_created'))
        .map((event) => event.task ?? '')
        .filter((task) => task.startsWith('app/merge-main-')),
    events: (which, type) => side(which).client.log.read({ types: [type] }),
  }
  return pair
}
