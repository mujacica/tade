import { spawn } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import {
  appendFileSync,
  closeSync,
  existsSync,
  ftruncateSync,
  mkdirSync,
  openSync,
  readdirSync,
  readSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { chmod, mkdir, readdir, readFile, rm, rmdir, stat, writeFile } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { spawn as openPty } from '@lydell/node-pty'
import type { RequiredProgram } from '@tade/core/programs'
import {
  type Availability,
  type BoxProgram,
  baseEnv,
  checkSpec,
  collect,
  type ExecOptions,
  type Executed,
  execStoppable,
  isMissing,
  LINE_MARK,
  narrowKept,
  type ProgramOptions,
  type Sandbox,
  type SandboxCapabilities,
  type SandboxInfo,
  type SandboxLimits,
  type SandboxProvider,
  type SandboxSpec,
  type SandboxTerminal,
  type SnapshotInfo,
  TarSnapshots,
  type TerminalOptions,
  tmpScratch,
  withoutSecrets,
  writeKept,
} from '@tade/sandboxes-core'
import { dropMountPoint, type HostImage, hostImage, makeMountPoint } from './image.ts'
import {
  type Bind,
  commandOf,
  egressInside,
  kvmUsable,
  logsOf,
  ociSpec,
  type Platform,
  parseList,
  platformFor,
  runFlags,
  runscFlags,
  runtimeDir,
  type ScopeAnswer,
  scopedRun,
  scopeOf,
  scopesHere,
  stateOf,
  WORKDIR,
  whyFromLogs,
} from './runsc.ts'

export { hostImage } from './image.ts'
export * from './runsc.ts'

// gVisor, run rootless by the node itself: no Docker, no group `docker`, no
// sudo (server p0 gVisor spike, decision 4). Each box is runsc's own
// container, made from an OCI bundle in the node's folder, with the
// network turned off and the egress socket bound in as its one way out.
//
// What the machine must have done once, as root (the install script's root
// steps): runsc itself, pinned from gVisor's dated release, and the AppArmor
// profile that lets that one binary make user namespaces — Ubuntu 24.04 and
// later refuse them to every program without one
// (`kernel.apparmor_restrict_unprivileged_userns`). For per-box limits, the
// node asks the user's own service manager for a scope per box (`scopesFor`).

export interface GvisorOptions {
  /** The node's folder for boxes: runsc's state and each box's bundle and overlay. */
  root: string
  /** The image boxes start from. A host image under `root` unless given. */
  image?: HostImage
  /** `auto`: KVM where `/dev/kvm` can be opened, systrap elsewhere. */
  platform?: 'auto' | Platform
  /** The runsc to run; `runsc` on PATH unless said. */
  runsc?: string
  /** A box's limits where its spec names none. */
  limits?: SandboxLimits
  /**
   * Whether to give each box a cgroup of its own, a scope of the user's
   * service manager: where there is one to ask (`auto`), or never. Read from
   * the machine unless a test hands the answer.
   */
  cgroup?: 'auto' | 'off' | ScopeAnswer
  /** How long `runsc run -detach` may take to start a box; `RUNSC_START_MS` unless said. */
  startMs?: number
}

/** Two CPUs, 6 GiB and 4,096 processes: four boxes inside the server's 24 GiB slice (design §10.6). */
export const DEFAULT_LIMITS: Required<SandboxLimits> = {
  cpus: 2,
  memoryBytes: 6 * 1024 ** 3,
  pids: 4_096,
}

/** How long runsc may take to answer about a box before it is said to have timed out. */
const RUNSC_MS = 30_000

/**
 * How long `runsc run -detach` may take to start a box before it is stopped
 * and the box said not to have started. A start that has not answered in a
 * minute is one that never will, and without a deadline it holds whatever
 * asked for the box for ever.
 */
export const RUNSC_START_MS = 60_000

/**
 * How big one of a live box's runsc logs may grow (`--debug-log`), and how
 * much of its end is kept past that. A start writes some 25 KiB, and only the
 * sentry's (`boot`) grows after it, by some 700 bytes a `runsc exec` (measured
 * at info level, release 20261130.0).
 */
const LOG_MOST = 1024 ** 2
const LOG_KEPT = 256 * 1024

/**
 * How a process is handed what it starts with — its program, folder and whole
 * environment, the box's secrets with it — by neither a command line nor a
 * file: runsc reads its process spec from a pipe on descriptor 3 (`--process
 * /dev/fd/3`), and bash fills that pipe from its own environment, which only
 * this user and root can read, and takes it out of the environment runsc is
 * left with. Anything in the bundle's spec runsc writes into its own state
 * file (`<root>/state/<id>_sandbox:<id>.state`), and a `runsc exec` line is
 * anybody's to read in `ps`; this is neither (measured, release 20261130.0:
 * a process's environment, standard input, exit code and terminal all carry,
 * and nothing under the state or the box's folder holds what it was handed).
 * `exec "$@"` leaves runsc as the process that was started, so ending it ends
 * what it ran in the box, as before.
 */
const FEED = 'exec 3< <(printf %s "$TADE_BOX_PROCESS"); unset TADE_BOX_PROCESS; exec "$@"'

/**
 * A box's PATH with the Node Tade runs on first. `/usr` is the host's, shown
 * to every box, and Ubuntu's own `nodejs` there (`/usr/bin/node` 22.22.1 on
 * ipax) is built without type stripping: with the Node's `bin` last, `node`
 * and pnpm's `#!/usr/bin/env node` in a box were that one, and every `.ts` a
 * project's checks ran failed with `Unknown file extension ".ts"`.
 */
export function nodeFirst(path: string, bin: string | null): string {
  if (!bin) return path
  return [bin, ...path.split(':').filter((one) => one !== bin)].join(':')
}

/** One process's spec, as `runsc exec --process` reads it. */
function processSpec(one: {
  terminal: boolean
  args: readonly string[]
  env: Readonly<Record<string, string>>
  cwd: string
}): string {
  return JSON.stringify({
    terminal: one.terminal,
    user: { uid: 0, gid: 0 },
    args: one.args,
    env: Object.entries(one.env).map(([k, v]) => `${k}=${v}`),
    cwd: one.cwd,
  })
}

const WHY_NESTED =
  'Docker inside a box is not set up: gVisor can run it, but nothing here builds images yet'

interface Saved {
  info: SandboxInfo
  /** Its spec's environment, which is written down; never its secrets (`SandboxSpec.secrets`). */
  env: Record<string, string>
  /** Its cgroup, where its limits can be read. */
  cgroup: string | null
  /** Its scope (`scopeOf`), ended with it. Absent from a box an older node made in its own cgroup. */
  scope?: string | null
  /** The limits its spec asked for, which it is started again with (`restart`). Absent from an older node's box: the provider's own. */
  limits?: SandboxLimits
}

export class GvisorProvider implements SandboxProvider {
  readonly name = 'gvisor'
  readonly capabilities: SandboxCapabilities
  readonly programs: readonly RequiredProgram[] = [
    {
      command: 'runsc',
      title: 'gVisor (runsc)',
      why: 'running every agent in a sandbox with no keys and no network but the egress proxy',
      versionArgs: ['--version'],
      install: {
        // Not apt: gVisor's repository serves only its latest build, so a
        // pinned release is the dated tarball from its bucket (gVisor spike).
        instead: {
          linux:
            'the Tade Server install script puts a pinned gVisor release in place, with its AppArmor profile',
        },
      },
    },
  ]
  readonly platform: Platform
  private readonly root: string
  private readonly state: string
  private readonly runsc: string
  private readonly limits: Required<SandboxLimits>
  private readonly cgroup: ScopeAnswer
  private readonly startMs: number
  /** Its snapshots, beside its boxes (`TarSnapshots`). */
  readonly kept: TarSnapshots
  private imageMade: HostImage | null
  /** Mount points made and taken out one at a time (`exclusive`). */
  private mounting: Promise<unknown> = Promise.resolve()

  constructor(options: GvisorOptions) {
    this.root = options.root
    this.state = join(options.root, 'state')
    this.runsc = options.runsc ?? 'runsc'
    this.platform = platformFor(options.platform ?? 'auto', kvmUsable)
    this.limits = { ...DEFAULT_LIMITS, ...options.limits }
    this.startMs = options.startMs ?? RUNSC_START_MS
    this.imageMade = options.image ?? null
    this.kept = new TarSnapshots({
      dir: join(options.root, 'snapshots'),
      provider: 'gvisor',
      scratch: tmpScratch,
    })
    const said = options.cgroup ?? 'auto'
    this.cgroup =
      said === 'auto'
        ? scopesHere()
        : said === 'off'
          ? { ok: false, why: 'per-box limits are turned off for this node' }
          : said
    this.capabilities = {
      boundary: 'userspace-kernel',
      // Its home and workdir, read out with tar (`TarSnapshots`): rootless
      // runsc's overlay is a file inside the box's own folder that nothing
      // outside can read as files, and its checkpoints are of one container's
      // memory, not a folder another box can be made from.
      snapshot: 'filesystem',
      pause: true,
      restart: true,
      share: 'live',
      nested: 'none',
      egress: 'node-proxy',
      limits: this.cgroup.ok,
      billing: 'own-hardware',
      why: {
        nested: WHY_NESTED,
        ...(this.cgroup.ok ? {} : { limits: this.cgroup.why }),
      },
    }
  }

  private image(): HostImage {
    this.imageMade ??= hostImage(join(this.root, 'image'))
    return this.imageMade
  }

  /** The `bin` of the Node the image shows its boxes from outside `/usr` (`hostImage`), or null. */
  nodeBin(): string | null {
    const node = this.image().binds.find(
      (b) => !b.source.startsWith('/usr') && !b.source.startsWith('/etc'),
    )
    return node ? `${node.source}/bin` : null
  }

  private run(
    args: readonly string[],
    options: { stdin?: Uint8Array | string; timeoutMs?: number } = {},
  ) {
    return collect(
      [this.runsc, ...runscFlags({ state: this.state, platform: this.platform }), ...args],
      {
        env: { PATH: process.env.PATH ?? '/usr/bin:/bin' },
        timeoutMs: options.timeoutMs ?? RUNSC_MS,
        ...(options.stdin === undefined ? {} : { stdin: options.stdin }),
      },
    )
  }

  async probe(): Promise<Availability> {
    let version: Executed
    try {
      version = await collect([this.runsc, '--version'], {
        env: { PATH: process.env.PATH ?? '' },
        timeoutMs: 10_000,
      })
    } catch (cause) {
      if (!isMissing(cause, true))
        return { ok: false, why: 'failed', reason: (cause as Error).message }
      return { ok: false, why: 'not installed', reason: `${this.runsc} is not on this machine` }
    }
    if (version.timedOut)
      return {
        ok: false,
        why: 'timed out',
        reason: `${this.runsc} --version did not answer in 10 s`,
      }
    if (version.code !== 0)
      return {
        ok: false,
        why: 'failed',
        reason: lastLine(version.stderr) || `${this.runsc} --version failed`,
      }
    // The one thing a version does not say: whether this user may make the
    // namespaces runsc needs, which an AppArmor profile decides on Ubuntu.
    const tried = await collect(
      [
        this.runsc,
        '--rootless',
        '--network=none',
        '--ignore-cgroups',
        `--platform=${this.platform}`,
        'do',
        '/bin/true',
      ],
      { env: { PATH: process.env.PATH ?? '' }, timeoutMs: 30_000 },
    )
    if (tried.timedOut)
      return { ok: false, why: 'timed out', reason: 'a first box did not start in 30 s' }
    if (tried.code !== 0) {
      return {
        ok: false,
        why: 'failed',
        reason: `rootless runsc could not start a box: ${lastLine(tried.stderr)}. On Ubuntu it needs the install script’s AppArmor profile`,
      }
    }
    return { ok: true, detail: `${firstLine(version.stdout)}, ${this.platform}` }
  }

  async create(spec: SandboxSpec): Promise<Sandbox> {
    checkSpec(spec)
    if (spec.from !== undefined && !(await this.kept.read(spec.from))) {
      throw new Error(`there is no snapshot called ${spec.from}`)
    }
    // Only a folder: a file's mount point is one the gofer makes with
    // openat2(O_CREAT|O_EXCL), which RestrictSUIDSGID (tade.service) answers
    // with ENOSYS, so a box shown a file could never start there.
    for (const one of spec.shared ?? []) await aFolder(one.path)
    if (spec.egress) await aloneInFolder(spec.egress.socket)
    const boxDir = join(this.root, 'boxes', spec.id)
    await mkdir(join(this.root, 'boxes'), { recursive: true })
    await mkdir(this.state, { recursive: true })
    try {
      await mkdir(boxDir)
    } catch (cause) {
      if ((cause as NodeJS.ErrnoException).code === 'EEXIST')
        throw new Error(`there is already a box called ${spec.id}`)
      throw cause
    }
    try {
      return await this.make(spec, boxDir)
    } catch (cause) {
      // What failed is the error; a cleanup that failed as well is said in it.
      const left = await this.run(['delete', '--force', spec.id]).then(
        () => null,
        (err: Error) => err.message,
      )
      const unmounted = await this.unmount(boxDir).then(
        () => null,
        (err: Error) => err.message,
      )
      if (unmounted)
        (cause as Error).message += ` (and its mount points could not be taken out: ${unmounted})`
      const kept = await rm(boxDir, { recursive: true, force: true }).then(
        () => null,
        (err: Error) => err.message,
      )
      if (left) (cause as Error).message += ` (and runsc could not delete what it began: ${left})`
      if (kept) (cause as Error).message += ` (and its folder could not be removed: ${kept})`
      throw cause
    }
  }

  private async make(spec: SandboxSpec, boxDir: string): Promise<Sandbox> {
    const image = this.image()
    const base = baseEnv({ home: '/root', user: 'root', provider: this.name })
    const env = { ...base, PATH: nodeFirst(base.PATH as string, this.nodeBin()), ...spec.env }
    // What the node shares with this box, at the same path: their mount
    // points made in the image (`makeMountPoint`), and written down first, so
    // a box going meanwhile never takes out one this box is about to use.
    await this.exclusive(async () => {
      await writeFile(
        join(boxDir, 'mounts.json'),
        JSON.stringify((spec.shared ?? []).map((one) => one.path)),
      )
      for (const one of spec.shared ?? []) makeMountPoint(image.root, one.path)
    })
    const binds: Bind[] = [
      ...image.binds,
      ...(spec.shared ?? []).map((one) => ({
        source: one.path,
        ...(one.writable ? { writable: true } : {}),
      })),
    ]
    // The bundle names the box's environment, never its secrets, and is kept
    // as a key is (`writeKept`): an older node's named a token.
    await writeKept(
      join(boxDir, 'config.json'),
      JSON.stringify(
        ociSpec({
          id: spec.id,
          image: image.root,
          binds,
          egress: spec.egress?.socket ?? null,
          env,
        }),
      ),
    )
    const scope = await this.boot(spec.id, boxDir, spec.limits)
    const info: SandboxInfo = {
      id: spec.id,
      task: spec.task,
      provider: this.name,
      state: 'running',
      workdir: WORKDIR,
      user: { name: 'root', uid: 0, home: '/root' },
      egress: spec.egress ? egressInside(spec.egress.socket) : null,
      created: new Date().toISOString(),
    }
    const cgroup = scope ? await this.cgroupOf(scope) : null
    const saved: Saved = {
      info,
      env,
      cgroup,
      scope,
      ...(spec.limits ? { limits: spec.limits } : {}),
    }
    await writeKept(join(boxDir, 'box.json'), `${JSON.stringify(saved, null, 2)}\n`)
    const box = new GvisorBox(this, saved, boxDir, spec.secrets ?? {})
    await ready(box)
    if (spec.from !== undefined) {
      try {
        await this.kept.restore(box, spec.from)
      } catch (cause) {
        await box.destroy().catch((err: Error) => {
          ;(cause as Error).message += ` (and the box could not be taken down: ${err.message})`
        })
        throw cause
      }
    }
    return box
  }

  snapshots(): Promise<SnapshotInfo[]> {
    return this.kept.list()
  }

  forget(snapshot: string): Promise<void> {
    return this.kept.forget(snapshot)
  }

  /**
   * runsc's `run -detach` on a box's bundle, in its own scope where this
   * machine gives one — what making a box and starting it again share. The
   * scope's name, or null where there is none.
   */
  private async boot(id: string, boxDir: string, limits: SandboxLimits | undefined) {
    const log = join(boxDir, 'log')
    // runsc writes its logs 0644, whatever it is told; the folder they are in
    // is the node's alone, and one an older node made wider is narrowed.
    await mkdir(logsOf(boxDir), { recursive: true, mode: 0o700 })
    await chmod(logsOf(boxDir), 0o700)
    const argv = [
      this.runsc,
      ...runscFlags({ state: this.state, platform: this.platform }),
      ...runFlags({ boxDir }),
      'run',
      '-detach',
      '--bundle',
      boxDir,
      id,
    ]
    // Started in its own scope, so everything runsc forks is charged there.
    // Its standard streams go to the box's log and never to a pipe of ours: a
    // detached box holds them open as long as it lives.
    const scope = this.cgroup.ok ? scopeOf(id) : null
    const started = await startDetached(
      scope ? scopedRun(id, { ...this.limits, ...limits }, argv) : argv,
      log,
      this.startMs,
    )
    if (started === 'late') {
      throw new Error(
        `gVisor could not start ${id}: runsc had not started it after ${lasting(this.startMs)}, so it was stopped`,
      )
    }
    if (started !== 0) {
      // runsc's own last word names the call that found the sandbox gone; its
      // logs say what took it (`whyFromLogs`).
      const why = whyFromLogs(await readLogs(boxDir))
      throw new Error(
        `gVisor could not start ${id}: ${lastLine(await readFile(log, 'utf8'))}${why.length > 0 ? `. runsc's logs say why: ${why.join('; ')}` : ''}`,
      )
    }
    return scope
  }

  /**
   * A box there is a bundle for started again on it, whatever runsc says of
   * it now — stopped, wedged, or forgotten: what runs in it is killed, runsc's
   * record of it and its scope ended, its mount points made again where
   * another box's going took them, and it is run and made ready as when it was
   * made. Its overlay is runsc's own and goes with the sandbox; the folders it
   * is shown are the node's, and are as they were.
   */
  async restartBox(box: GvisorBox, saved: Saved, boxDir: string): Promise<void> {
    const id = saved.info.id
    if (!existsSync(join(boxDir, 'config.json')))
      throw new Error(`${id} cannot be started again: its bundle ${boxDir} is gone`)
    // Killing or deleting a box runsc has already let go of fails, and is not a failure.
    await this.run(['kill', id, 'KILL'])
    const deleted = await this.run(['delete', '--force', id])
    if (deleted.code !== 0 && !/does not exist|not found/i.test(deleted.stderr))
      throw new Error(
        `${id} cannot be started again: runsc could not let go of it: ${lastLine(deleted.stderr)}`,
      )
    if (saved.scope) {
      // A scope left behind, or failed, holds the name its start needs.
      await this.systemctl(['stop', saved.scope])
      await this.systemctl(['reset-failed', saved.scope])
    }
    const mounts = (await mountsOf(boxDir)) ?? []
    await this.exclusive(async () => {
      for (const one of mounts) makeMountPoint(this.image().root, one)
    })
    const scope = await this.boot(id, boxDir, saved.limits)
    saved.scope = scope
    saved.cgroup = scope ? await this.cgroupOf(scope) : null
    saved.info.state = 'running'
    await writeKept(join(boxDir, 'box.json'), `${JSON.stringify(saved, null, 2)}\n`)
    await ready(box)
  }

  /** Where a scope's cgroup is, as its manager says; null where it does not. */
  private async cgroupOf(scope: string): Promise<string | null> {
    const ran = await this.systemctl(['show', '--property=ControlGroup', '--value', scope])
    const path = ran.code === 0 ? ran.stdout.trim() : ''
    return path ? join('/sys/fs/cgroup', path) : null
  }

  /** The user's service manager asked something. */
  systemctl(args: readonly string[]): Promise<Executed> {
    return collect(['systemctl', '--user', ...args], {
      env: managerEnv(),
      timeoutMs: RUNSC_MS,
    })
  }

  /**
   * One change to the image's mount points at a time. What failed is carried
   * to whoever asked for it, and the next change waits only for it to settle.
   */
  private exclusive<T>(fn: () => Promise<T>): Promise<T> {
    const settled = this.mounting.then(() =>
      fn().then(
        (value) => ({ value }),
        (error: unknown) => ({ error }),
      ),
    )
    this.mounting = settled
    return settled.then((one) => {
      if ('error' in one) throw one.error
      return one.value
    })
  }

  /**
   * A box's mount points taken out of the image (`dropMountPoint`), keeping
   * every one another box has. Where another box's are not written down — an
   * older node's, or one being made — none are taken out, which only leaves
   * an empty name behind.
   */
  async unmount(boxDir: string): Promise<void> {
    await this.exclusive(async () => {
      const mine = await mountsOf(boxDir)
      if (!mine || mine.length === 0) return
      const kept = new Set<string>()
      const boxes = join(this.root, 'boxes')
      for (const name of await readdir(boxes)) {
        if (join(boxes, name) === boxDir) continue
        const theirs = await mountsOf(join(boxes, name))
        if (!theirs) return
        for (const one of theirs) kept.add(one)
      }
      for (const one of mine) dropMountPoint(this.image(), one, kept)
    })
  }

  async list(): Promise<SandboxInfo[]> {
    const ran = await this.run(['list', '--format=json'])
    const live = new Map(parseList(ran.stdout).map((one) => [one.id, one.status]))
    let names: string[]
    try {
      names = await readdir(join(this.root, 'boxes'))
    } catch (cause) {
      if (isMissing(cause)) return []
      throw cause
    }
    const found: SandboxInfo[] = []
    for (const name of names) {
      const saved = await readSaved(join(this.root, 'boxes', name))
      if (!saved) continue
      // A bundle runsc no longer knows — its state lost to a reboot — is a
      // box stopped, which can be started again (`restart`), not one gone.
      const status = live.get(name)
      found.push({ ...saved.info, state: status === undefined ? 'stopped' : stateOf(status) })
    }
    return found
  }

  async reopen(
    id: string,
    secrets: Readonly<Record<string, string>> = {},
  ): Promise<Sandbox | null> {
    const boxDir = join(this.root, 'boxes', id)
    const saved = await readSaved(boxDir)
    if (!saved) return null
    // A box made before its files were kept as a key is narrowed as it is taken back.
    await narrowKept(join(boxDir, 'box.json'))
    await narrowKept(join(boxDir, 'config.json'))
    await this.unkeepSecrets(boxDir, saved, secrets)
    const ran = await this.run(['list', '--format=json'])
    const status = parseList(ran.stdout).find((one) => one.id === id)?.status
    return new GvisorBox(
      this,
      {
        ...saved,
        info: { ...saved.info, state: status === undefined ? 'stopped' : stateOf(status) },
      },
      boxDir,
      secrets,
    )
  }

  /**
   * What a box an older node made kept of what is now its secrets, taken out:
   * its `box.json`, and its bundle, which it is started again from. runsc's
   * own state for a box running now keeps it until the box is started again
   * or gone, which nothing here may rewrite.
   */
  private async unkeepSecrets(
    boxDir: string,
    saved: Saved,
    secrets: Readonly<Record<string, string>>,
  ): Promise<void> {
    const env = withoutSecrets(saved.env, secrets)
    if (!env) return
    saved.env = env
    await writeKept(join(boxDir, 'box.json'), `${JSON.stringify(saved, null, 2)}\n`)
    const bundle = join(boxDir, 'config.json')
    let spec: { process?: { env?: string[] } }
    try {
      spec = JSON.parse(await readFile(bundle, 'utf8'))
    } catch (cause) {
      if (isMissing(cause)) return
      throw cause
    }
    if (spec.process?.env)
      spec.process.env = spec.process.env.filter(
        (one) => !((one.split('=')[0] as string) in secrets),
      )
    await writeKept(bundle, JSON.stringify(spec))
  }

  /**
   * The line that runs one process in a box, handed its spec on a pipe
   * (`FEED`): bash, given nothing of the node's but where programs are, and
   * the spec in its environment.
   */
  fed(id: string, spec: string): Omit<BoxProgram, 'cwd'> {
    return {
      command: 'bash',
      args: ['-c', FEED, 'tade-box', ...this.runscArgv(['exec', '--process', '/dev/fd/3', id])],
      env: { PATH: process.env.PATH ?? '/usr/bin:/bin', TADE_BOX_PROCESS: spec },
    }
  }

  /** runsc asked about one box, for that box. */
  call(args: readonly string[], options?: { stdin?: Uint8Array | string; timeoutMs?: number }) {
    return this.run(args, options)
  }

  runscArgv(args: readonly string[]): string[] {
    return [this.runsc, ...runscFlags({ state: this.state, platform: this.platform }), ...args]
  }
}

class GvisorBox implements Sandbox {
  readonly info: SandboxInfo
  private readonly provider: GvisorProvider
  private readonly saved: Saved
  /** Its spec's secrets (`SandboxSpec.secrets`), held here and handed to each process by `FEED`. */
  private readonly secrets: Readonly<Record<string, string>>
  private readonly dir: string
  private readonly terminals = new Set<SandboxTerminal>()

  constructor(
    provider: GvisorProvider,
    saved: Saved,
    dir: string,
    secrets: Readonly<Record<string, string>>,
  ) {
    this.provider = provider
    this.saved = saved
    this.info = saved.info
    this.dir = dir
    this.secrets = secrets
  }

  /**
   * The whole environment one process starts with: a process spec inherits
   * nothing, so it says the box's own (`saved.env`), its secrets — but for a
   * terminal of this machine's, whose line is anybody's (`ProgramOptions`) —
   * and what the call adds.
   */
  private envOf(
    added: Readonly<Record<string, string>> | undefined,
    opts: { secrets: boolean; terminal: boolean },
  ): Record<string, string> {
    return {
      ...this.saved.env,
      // A box an older node made kept its PATH with the Node last.
      ...(this.saved.env.PATH
        ? { PATH: nodeFirst(this.saved.env.PATH, this.provider.nodeBin()) }
        : {}),
      ...(opts.secrets ? this.secrets : {}),
      ...(opts.terminal ? { TERM: 'xterm-256color' } : {}),
      ...added,
    }
  }

  async exec(argv: readonly string[], options: ExecOptions = {}): Promise<Executed> {
    if (argv.length === 0) throw new Error('there is no program to run')
    // A line with a deadline is marked, and what carries its mark is stopped
    // once the deadline ends it (`execStoppable`): the box's `timeout` is the
    // machine's own (`/usr` is bound in), and only GNU's ends the program's
    // whole process group; uutils' (0.10, Ubuntu's coreutils) ends the program
    // alone, and what that started would run on in the box. A line already
    // marked is being run by `execStoppable`, which does the same itself.
    if (options.timeoutMs === undefined || options.env?.[LINE_MARK] !== undefined)
      return this.run(argv, options)
    const { stopped: _, ...ran } = await execStoppable(
      { info: this.info, exec: (line, opts) => this.run(line, opts ?? {}) },
      argv,
      { ...options, mark: `${this.info.id}-exec-${randomBytes(8).toString('hex')}` },
    )
    return ran
  }

  /** `argv` run in the box by `runsc exec`, its deadline kept inside by `timeout`. */
  private async run(argv: readonly string[], options: ExecOptions): Promise<Executed> {
    keepLogsSmall(this.dir)
    const deadline = options.timeoutMs
    // The deadline is kept inside the box, by `timeout`: ending only `runsc
    // exec` out here would leave what it started running in the box, and what
    // `timeout` itself leaves is stopped by its mark (`exec`).
    const inner =
      deadline === undefined
        ? [...argv]
        : ['timeout', '-s', 'KILL', `${Math.max(deadline, 1) / 1000}`, ...argv]
    const started = Date.now()
    const fed = this.provider.fed(
      this.info.id,
      processSpec({
        terminal: false,
        args: inner,
        env: this.envOf(options.env, { secrets: true, terminal: false }),
        cwd: options.cwd ?? this.info.workdir,
      }),
    )
    const ran = await collect([fed.command, ...fed.args], {
      env: fed.env,
      ...(options.stdin === undefined ? {} : { stdin: options.stdin }),
      timeoutMs: (deadline ?? 24 * 3600_000) + RUNSC_MS,
    })
    // uutils' `timeout` ends 124; GNU's ends 128+9, since `-s KILL` reaches it
    // too with the rest of its process group.
    const timedOut =
      ran.timedOut ||
      (deadline !== undefined &&
        (ran.code === 124 || ran.code === 137) &&
        Date.now() - started >= deadline)
    return { ...ran, code: timedOut ? null : ran.code, timedOut }
  }

  terminal(argv: readonly string[], options: TerminalOptions): SandboxTerminal {
    if (argv.length === 0) throw new Error('there is no program to run')
    keepLogsSmall(this.dir)
    // The node draws this one itself, so it is handed the box's secrets as
    // every other process is: on a pipe (`FEED`), never in a file.
    const fed = this.provider.fed(
      this.info.id,
      processSpec({
        terminal: true,
        args: argv,
        env: this.envOf(options.env, { secrets: true, terminal: true }),
        cwd: options.cwd ?? this.info.workdir,
      }),
    )
    const pty = openPty(fed.command, fed.args, {
      name: 'xterm-256color',
      cols: options.cols,
      rows: options.rows,
      cwd: this.dir,
      env: fed.env,
    })
    let closed = false
    const term: SandboxTerminal = {
      write: (bytes) =>
        pty.write(typeof bytes === 'string' ? bytes : Buffer.from(bytes).toString()),
      resize: (cols, rows) => pty.resize(cols, rows),
      onData: (listener) => {
        pty.onData(listener)
      },
      onExit: (listener) => {
        pty.onExit(({ exitCode }) => listener(exitCode))
      },
      // Its end of the pty closed and runsc hung up, as a window closing does:
      // the foreground job inside ends (measured under gVisor).
      close: () => {
        if (closed) return
        closed = true
        this.terminals.delete(term)
        ;(pty as typeof pty & { destroy(): void }).destroy()
      },
    }
    this.terminals.add(term)
    return term
  }

  program(argv: readonly string[], options: ProgramOptions = {}): BoxProgram {
    if (argv.length === 0) throw new Error('there is no program to run')
    keepLogsSmall(this.dir)
    const cwd = options.cwd ?? this.info.workdir
    if (!options.terminal) {
      // Its spec, secrets and all, on a pipe (`FEED`): whoever starts it hands
      // its environment over as one, never on a line (`BoxProgram.env`).
      const fed = this.provider.fed(
        this.info.id,
        processSpec({
          terminal: false,
          args: argv,
          env: this.envOf(options.env, { secrets: true, terminal: false }),
          cwd,
        }),
      )
      return { command: fed.command, args: fed.args, env: fed.env, cwd: this.dir }
    }
    // A person's terminal is started by a shell line, environment and all, so
    // it is given no secret, and its spec is a file: named by what it holds,
    // so asking again for the same line is the same file rather than one
    // more, and gone with the box's folder.
    const spec = processSpec({
      terminal: true,
      args: argv,
      env: this.envOf(options.env, { secrets: false, terminal: true }),
      cwd,
    })
    const name = createHash('sha256').update(spec).digest('hex').slice(0, 16)
    const file = join(this.dir, `program-${name}.json`)
    if (!existsSync(file)) writeFileSync(file, spec, { mode: 0o600 })
    const [command, ...args] = this.provider.runscArgv(['exec', '--process', file, this.info.id])
    // runsc is all that runs here, and it is given nothing of the node's but where programs are.
    return {
      command: command as string,
      args,
      env: { PATH: process.env.PATH ?? '/usr/bin:/bin' },
      cwd: this.dir,
    }
  }

  async read(path: string): Promise<Uint8Array> {
    // Base64 across, because a program's output is collected as text.
    const ran = await this.exec(['base64', '-w0', path], { cwd: '/' })
    if (ran.code !== 0)
      throw new Error(`${path} cannot be read in ${this.info.id}: ${lastLine(ran.stderr)}`)
    return new Uint8Array(Buffer.from(ran.stdout, 'base64'))
  }

  async write(path: string, bytes: Uint8Array | string, mode?: number): Promise<void> {
    const at = path.startsWith('/') ? path : `${this.info.workdir}/${path}`
    const body = typeof bytes === 'string' ? Buffer.from(bytes) : Buffer.from(bytes)
    const ran = await this.exec(
      [
        '/bin/sh',
        '-c',
        `mkdir -p "$(dirname "$1")" && base64 -d > "$1"${mode === undefined ? '' : ` && chmod ${mode.toString(8)} "$1"`}`,
        'write',
        at,
      ],
      { cwd: '/', stdin: body.toString('base64') },
    )
    if (ran.code !== 0)
      throw new Error(`${path} cannot be written in ${this.info.id}: ${lastLine(ran.stderr)}`)
  }

  snapshot(id: string): Promise<SnapshotInfo> {
    return this.provider.kept.take(this, id)
  }

  async pause(): Promise<void> {
    const ran = await this.provider.call(['pause', this.info.id])
    if (ran.code !== 0)
      throw new Error(`${this.info.id} could not be paused: ${lastLine(ran.stderr)}`)
  }

  async resume(): Promise<void> {
    const ran = await this.provider.call(['resume', this.info.id])
    if (ran.code !== 0)
      throw new Error(`${this.info.id} could not be resumed: ${lastLine(ran.stderr)}`)
  }

  async restart(): Promise<void> {
    for (const term of [...this.terminals]) term.close()
    await this.provider.restartBox(this, this.saved, this.dir)
    this.info.state = 'running'
  }

  async destroy(): Promise<void> {
    for (const term of [...this.terminals]) term.close()
    // Killing a box that has already stopped fails, and is not a failure.
    await this.provider.call(['kill', this.info.id, 'KILL'])
    const deleted = await this.provider.call(['delete', '--force', this.info.id])
    if (deleted.code !== 0 && !/does not exist|not found/i.test(deleted.stderr)) {
      throw new Error(`${this.info.id} could not be deleted: ${lastLine(deleted.stderr)}`)
    }
    if (this.saved.scope) {
      // Its scope ended with whatever runsc left in it. One that could not be
      // is said, and the box's folder is kept so the next destroy tries again.
      const ended = await this.provider.systemctl(['stop', this.saved.scope])
      if (ended.code !== 0 && !/not loaded|not found/i.test(ended.stderr)) {
        throw new Error(
          `${this.info.id}'s scope could not be ended: ${lastLine(ended.stderr) || `systemctl exited ${ended.code}`}`,
        )
      }
    } else if (this.saved.cgroup) {
      // An older node's box, in a cgroup under the node's own: empty once runsc has gone.
      try {
        await rmdir(this.saved.cgroup)
      } catch (cause) {
        if (!isMissing(cause))
          throw new Error(
            `${this.info.id}'s cgroup could not be removed: ${(cause as Error).message}`,
          )
      }
    }
    await this.provider.unmount(this.dir)
    await rm(this.dir, { recursive: true, force: true })
  }
}

/**
 * The passwd entry and the folders the work needs, in the box's own overlay:
 * whatever image it came from, the user it runs as has a name. Made again on
 * every start, since the overlay goes with the sandbox.
 */
async function ready(box: Sandbox): Promise<void> {
  const made = await box.exec(
    [
      '/bin/sh',
      '-c',
      `grep -q '^root:' /etc/passwd || echo '${'root:x:0:0:root:/root:/bin/sh'}' >> /etc/passwd; mkdir -p /root ${WORKDIR}`,
    ],
    { cwd: '/' },
  )
  if (made.code !== 0)
    throw new Error(`${box.info.id} started but could not be made ready: ${lastLine(made.stderr)}`)
}

/** What a box was shown (`mounts.json`), or null where that was not written down. */
async function mountsOf(boxDir: string): Promise<string[] | null> {
  try {
    return JSON.parse(await readFile(join(boxDir, 'mounts.json'), 'utf8')) as string[]
  } catch (cause) {
    if (isMissing(cause)) return null
    throw cause
  }
}

/** A box's runsc logs, each with the command that wrote it; none where there are none. */
async function readLogs(boxDir: string): Promise<{ command: string; text: string }[]> {
  let names: string[]
  try {
    names = await readdir(logsOf(boxDir))
  } catch (cause) {
    if (isMissing(cause)) return []
    throw cause
  }
  const logs: { command: string; text: string }[] = []
  for (const name of names.sort()) {
    const command = commandOf(name)
    if (command) logs.push({ command, text: await readFile(join(logsOf(boxDir), name), 'utf8') })
  }
  return logs
}

/**
 * A live box's runsc logs held to `LOG_MOST` each: past it, only the last
 * `LOG_KEPT` of it, from a whole line. runsc writes them appending
 * (`O_APPEND`, measured), so the sentry goes on at the new end; a line it
 * writes while this cuts may be lost, which a log may afford.
 */
function keepLogsSmall(boxDir: string): void {
  const dir = logsOf(boxDir)
  let names: string[]
  try {
    names = readdirSync(dir)
  } catch (cause) {
    if (isMissing(cause)) return
    throw cause
  }
  for (const name of names) {
    const at = join(dir, name)
    const size = statSync(at, { throwIfNoEntry: false })?.size ?? 0
    if (size <= LOG_MOST) continue
    const tail = Buffer.alloc(LOG_KEPT)
    const fd = openSync(at, 'r+')
    try {
      const read = readSync(fd, tail, 0, LOG_KEPT, size - LOG_KEPT)
      ftruncateSync(fd, 0)
      appendFileSync(at, tail.subarray(tail.indexOf(10) + 1, read))
    } finally {
      closeSync(fd)
    }
  }
}

/** What `systemd-run` and `systemctl --user` need to find the user's manager, and nothing else. */
function managerEnv(): Record<string, string> {
  return {
    PATH: process.env.PATH ?? '/usr/bin:/bin',
    XDG_RUNTIME_DIR: runtimeDir(),
    ...(process.env.DBUS_SESSION_BUS_ADDRESS
      ? { DBUS_SESSION_BUS_ADDRESS: process.env.DBUS_SESSION_BUS_ADDRESS }
      : {}),
  }
}

async function readSaved(dir: string): Promise<Saved | null> {
  let text: string
  try {
    text = await readFile(join(dir, 'box.json'), 'utf8')
  } catch (cause) {
    if (isMissing(cause)) return null
    throw cause
  }
  return JSON.parse(text) as Saved
}

/** What a program said last, which is where runsc and a shell put the error. */
function lastLine(text: string): string {
  return text.trim().split('\n').at(-1)?.trim() ?? ''
}

function firstLine(text: string): string {
  return text.trim().split('\n')[0]?.trim() ?? ''
}

/**
 * runsc's `run -detach` started with its streams on a file, in its scope where
 * `argv` says one, and killed past `ms` — `late`, and what it began is left
 * to the cleanup of a box that did not start (`runsc delete --force`).
 */
function startDetached(
  argv: readonly string[],
  log: string,
  ms: number,
): Promise<number | null | 'late'> {
  mkdirSync(dirname(log), { recursive: true })
  const out = openSync(log, 'a')
  return new Promise((resolve, reject) => {
    const child = spawn(argv[0] as string, argv.slice(1), {
      stdio: ['ignore', out, out],
      env: managerEnv(),
    })
    closeSync(out)
    const timer = setTimeout(() => {
      child.kill('SIGKILL')
      resolve('late')
    }, ms)
    child.on('error', (cause) => {
      clearTimeout(timer)
      reject(cause)
    })
    child.on('exit', (code) => {
      clearTimeout(timer)
      resolve(code)
    })
  })
}

/** A length of time as a person reads it: seconds, or milliseconds below one. */
function lasting(ms: number): string {
  return ms < 1000 ? `${ms}ms` : `${Math.round(ms / 1000)}s`
}

/**
 * The box sees the folder its socket is in (`EGRESS_DIR_INSIDE`), so that
 * folder may hold its socket and nothing else: another box's socket beside it
 * would be another task's way out, and its budget.
 */
async function aloneInFolder(socket: string): Promise<void> {
  const there = await readdir(dirname(socket))
  const others = there.filter((name) => name !== basename(socket))
  if (!there.includes(basename(socket))) throw new Error(`there is no egress socket at ${socket}`)
  if (others.length > 0) {
    throw new Error(
      `the egress socket ${socket} shares its folder with ${others.length} other file(s), which the box would see: give each box a folder of its own`,
    )
  }
}

/**
 * What a box is shown of the node's (`SandboxSpec.shared`) is a folder. One
 * that is not there is left to runsc, which says so (`failed.test.ts`).
 */
async function aFolder(path: string): Promise<void> {
  const found = await stat(path).catch((cause: NodeJS.ErrnoException) => {
    if (isMissing(cause)) return null
    throw cause
  })
  if (found && !found.isDirectory()) {
    throw new Error(`a box can be shown a folder, not a file: share the folder ${path} is in`)
  }
}
