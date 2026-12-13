import { becomeOwner, type Driven, secretOf } from './drive.ts'
import {
  INSTALL_LOG,
  INSTALL_STATUS,
  type Install,
  TARBALL,
  TARBALL_DONE,
  userData,
} from './user-data.ts'
import { type CloudVm, leftOver, type Machine } from './vm.ts'

// The short-lived cloud VM test (design §10.3, §10.6): before every release,
// borrow a machine nobody has touched, install Tade Server on it with the one
// line as cloud-init, become its owner through the desk's API, check that its
// server and node run and found each other, and give the machine back —
// always, in a `finally`, and a run that died before its `finally` is reaped
// by the next.
//
// Everything that reaches anything is handed in — the cloud (`CloudVm`), the
// way into the machine (`Reach`), the clock — so the whole order of it, and
// every way it can stop, is tested with nothing reached.

/** A way into a lent machine as root: ssh, in life. */
export interface Reach {
  /** Run a shell command; its exit code and what it printed, both streams. */
  run(command: string, within: number): Promise<{ code: number; out: string }>
  /** Copy a local file to `remote`. */
  upload(local: string, remote: string, within: number): Promise<void>
  /** Forward a local port to the machine's loopback `port`; where it is here. */
  forward(port: number): Promise<{ url: string; close(): Promise<void> }>
  close(): Promise<void>
}

/** Every wait's deadline, ms. */
export interface Deadlines {
  /** For the cloud to say the machine is running. */
  running: number
  /** For ssh to answer. */
  reach: number
  /** For the install to finish, from the tarball's arrival. */
  install: number
  /** For one command over ssh. */
  command: number
}

export const DEADLINES: Deadlines = {
  running: 5 * 60_000,
  reach: 5 * 60_000,
  install: 25 * 60_000,
  command: 60_000,
}

export interface CloudTestOptions {
  vm: CloudVm
  reach: (machine: Machine) => Reach
  /** The ssh public key `reach` signs in with. */
  sshKey: string
  /** `scripts/server-install.sh`, as text. */
  script: string
  install: Install
  /** The tarball to upload, where `install` is one. */
  tarball?: string
  name: string
  image: string
  size: string
  region: string
  deadlines?: Deadlines
  now?: () => number
  sleep?: (ms: number) => Promise<void>
  say?: (line: string) => void
}

/** One thing the test did, and how it went. */
export interface Step {
  step: string
  ok: boolean
  ms: number
  said: string
}

export interface Outcome {
  ok: boolean
  steps: Step[]
  /** Every machine it lent was given back, as the cloud lists them afterwards. */
  returned: boolean
}

/** The port the server listens on, on the machine's loopback (`server-install.sh`'s default). */
export const SERVER_PORT = 7480
/** The name the server serves at with no --origin, which its passkeys are held to. */
export const SERVER_ORIGIN = `http://localhost:${SERVER_PORT}`

export async function cloudTest(opts: CloudTestOptions): Promise<Outcome> {
  const now = opts.now ?? Date.now
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((done) => setTimeout(done, ms)))
  const say = opts.say ?? (() => {})
  const limits = opts.deadlines ?? DEADLINES
  const steps: Step[] = []
  const step = async <T>(name: string, does: () => Promise<[T, string]>): Promise<T> => {
    const started = now()
    say(`… ${name}`)
    try {
      const [value, said] = await does()
      steps.push({ step: name, ok: true, ms: now() - started, said })
      say(`  ok: ${said}`)
      return value
    } catch (cause) {
      const said = (cause as Error).message
      steps.push({ step: name, ok: false, ms: now() - started, said })
      say(`  failed: ${said}`)
      throw cause
    }
  }

  // What an earlier run left lent: given back first, and said.
  await step('give back what an earlier run left', async () => {
    const old = leftOver(await opts.vm.lent(), now())
    for (const one of old) await opts.vm.destroy(one)
    return [
      null,
      old.length === 0 ? 'nothing was left' : `gave back ${old.map((one) => one.name).join(', ')}`,
    ]
  }).catch((cause: Error) => say(`  (carrying on: ${cause.message})`))

  let machine: Machine | null = null
  let reach: Reach | null = null
  let ok = false
  try {
    const data = userData(opts.script, opts.install)
    machine = await step('borrow a machine', async () => {
      const lent = await opts.vm.create(
        {
          name: opts.name,
          userData: data,
          sshKey: opts.sshKey,
          image: opts.image,
          size: opts.size,
          region: opts.region,
        },
        limits.running,
      )
      return [lent, `${opts.vm.name} ${lent.name} at ${lent.address}`]
    })
    const into = opts.reach(machine)
    reach = into
    await step('reach it over ssh', async () => {
      const until = now() + limits.reach
      let last = ''
      for (;;) {
        try {
          const answer = await into.run('true', limits.command)
          if (answer.code === 0) return [null, 'it answers']
          last = answer.out
        } catch (cause) {
          last = (cause as Error).message
        }
        if (now() >= until) throw new Error(`no answer within ${limits.reach / 1000} s: ${last}`)
        await sleep(5000)
      }
    })
    if ('tarball' in opts.install) {
      const tarball = opts.tarball
      if (!tarball) throw new Error('installing from a tarball, and none was given')
      await step('hand it the tarball', async () => {
        await into.upload(tarball, TARBALL, limits.install)
        const marked = await into.run(`touch ${TARBALL_DONE}`, limits.command)
        if (marked.code !== 0) throw new Error(marked.out)
        return [null, tarball]
      })
    }
    await step('install with the one line, as cloud-init', async () => {
      const until = now() + limits.install
      for (;;) {
        const read = await into.run(`cat ${INSTALL_STATUS} 2>/dev/null`, limits.command)
        const status = read.out.trim()
        if (status !== '') {
          if (status === '0') return [null, 'server-install.sh exited 0']
          const log = await into.run(`tail -n 40 ${INSTALL_LOG}`, limits.command)
          throw new Error(`server-install.sh exited ${status}:\n${log.out}`)
        }
        if (now() >= until) {
          const log = await into.run(`tail -n 40 ${INSTALL_LOG} 2>&1`, limits.command)
          throw new Error(`not finished within ${limits.install / 1000} s:\n${log.out}`)
        }
        await sleep(10_000)
      }
    })
    const link = await step('read the setup link', async () => {
      const read = await into.run('cat /var/lib/tade-server/setup-url', limits.command)
      const secret = secretOf(read.out)
      if (read.code !== 0 || secret === null) throw new Error(`no setup link: ${read.out}`)
      return [secret, 'written, with its secret']
    })
    await step('its server and node run, and found each other', async () => {
      const read = await into.run(
        'runuser -u tade-server -- env HOME=/var/lib/tade-server /opt/tade-server/node/bin/tade server status --json --home /var/lib/tade-server',
        limits.command,
      )
      if (read.code !== 0) throw new Error(read.out)
      const state = JSON.parse(read.out) as { running: number | null; nodes: unknown[] }
      if (state.running === null) throw new Error('the server is not running')
      if (state.nodes.length === 0) throw new Error('the server holds no node')
      return [null, `pid ${state.running}, ${state.nodes.length} node(s)`]
    })
    await step('gVisor is there for its boxes', async () => {
      const read = await into.run('/usr/local/bin/runsc --version', limits.command)
      if (read.code !== 0) throw new Error(read.out)
      return [null, read.out.split('\n')[0] ?? '']
    })
    const driven: Driven = await step('become its owner, and read Setup', async () => {
      const forwarded = await into.forward(SERVER_PORT)
      try {
        const read = await becomeOwner(forwarded.url, SERVER_ORIGIN, link)
        if (read.mode !== 'personal') throw new Error(`Setup reads mode ${read.mode}`)
        const models = read.steps.find((one) => one.id === 'models')
        if (!models) throw new Error('Setup has no Models step')
        if (models.done) throw new Error('Setup says Models is done on a machine given no model')
        return [read, `${read.steps.length} steps, Models waiting, as on a fresh machine`]
      } finally {
        await forwarded.close()
      }
    })
    ok = driven.steps.length > 0
  } catch (cause) {
    // Said in its step; the machine is given back below either way.
    say(`stopped: ${(cause as Error).message.split('\n')[0]}`)
  } finally {
    if (reach !== null) await reach.close().catch((cause: Error) => say(`  ssh: ${cause.message}`))
    if (machine !== null) {
      const lent = machine
      await step('give the machine back', async () => {
        await opts.vm.destroy(lent)
        return [null, `${lent.name} destroyed`]
      }).catch((cause: Error) => say(`  GIVE IT BACK BY HAND: ${lent.name} (${cause.message})`))
    }
  }
  const still = await opts.vm.lent().then(
    (lent) => (machine === null ? [] : lent.filter((one) => one.id === machine?.id)),
    (cause: Error) => {
      say(`  could not list what is lent: ${cause.message}`)
      return machine === null ? [] : [machine]
    },
  )
  const returned = still.length === 0
  return { ok: ok && returned && steps.every((one) => one.ok), steps, returned }
}
