import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, describe, expect, it } from 'vitest'

// What has to be true of the switch and of the one command back (design §10.5).
// It runs as root on the machine a person works on, acting as two users, so
// what is held here is what it says first and what it refuses before it
// touches anything — every run is a dry run (or a refusal) against a machine
// of its own, a folder standing for `/` (`TADE_SERVER_ROOT`). The import it
// runs is `tade server migrate`, held by `packages/server/test/migrate.test.ts`
// and rehearsed against copies of ipax's home.
//
// **What this cannot hold:** the drain check (`lanes_running`), which asks the
// old user's live tmux as that user — root's `runuser`, which no unprivileged
// test can do — so under `TADE_SERVER_ROOT` it says nothing is running. That
// refusal is shown on the machine, by `--go --dry-run` before the switch.

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const SCRIPT = join(ROOT, 'scripts/server-switch.sh')
const text = readFileSync(SCRIPT, 'utf8')

const scratch = mkdtempSync(join(tmpdir(), 'tade-server-switch-'))
afterAll(() => rmSync(scratch, { recursive: true, force: true }))

let machines = 0
/** A machine with a server installed beside `tade`'s Tade, and whatever else is asked for. */
function machine(opts: { record?: string | null; files?: string[]; dirs?: string[] } = {}) {
  const root = join(scratch, `machine-${++machines}`)
  for (const dir of ['home/tade/.tade', 'var/lib/tade-server', ...(opts.dirs ?? [])])
    mkdirSync(join(root, dir), { recursive: true })
  if (opts.record !== null) {
    mkdirSync(join(root, 'etc/tade-server'), { recursive: true })
    writeFileSync(
      join(root, 'etc/tade-server/install.env'),
      opts.record ?? 'TADE_SERVER_CHANNEL=dev\nTADE_SERVER_BESIDE=yes\nTADE_SERVER_MODE=personal\n',
    )
  }
  for (const file of opts.files ?? []) {
    mkdirSync(join(root, file, '..'), { recursive: true })
    writeFileSync(join(root, file), 'x')
  }
  return root
}

function run(args: string[], root = machine()) {
  const done = spawnSync('/bin/sh', [SCRIPT, ...args], {
    encoding: 'utf8',
    env: { ...process.env, TADE_SERVER_ROOT: root },
    timeout: 30_000,
  })
  return { status: done.status, out: done.stdout, err: done.stderr, root }
}

describe('the switch', () => {
  it('is a shell script every sh can read, and does nothing before its last line', () => {
    expect(spawnSync('/bin/sh', ['-n', SCRIPT]).status).toBe(0)
    const lines = text.split('\n').filter((line) => line.trim() !== '')
    expect(lines.at(-1)).toBe('main "$@"')
    let depth = 0
    for (const line of lines.slice(0, -1)) {
      if (/^[a-z_]+\(\) \{/.test(line) && !line.endsWith('}')) depth++
      else if (/^[a-z_]+\(\) \{.*\}$/.test(line)) continue
      else if (line === '}') depth--
      else if (depth === 0) expect(line, line).toMatch(/^(#|set -eu$|[A-Z0-9_]+=|[A-Z0-9_]+="\$\{)/)
    }
    expect(depth).toBe(0)
  })

  it('prints every step of the switch and changes nothing on a dry run', () => {
    const ran = run(['--go', '--dry-run'])
    expect(ran.err).toBe('')
    expect(ran.status).toBe(0)
    const steps = [
      '+ systemctl --user -M tade@ disable --now tade.service',
      `server handover --from ${ran.root}/home/tade/.tade --to ${ran.root}/var/lib/tade-server-import`,
      '+ systemctl --user -M tade-server@ stop tade-node tade-server',
      `+ cp -a ${ran.root}/var/lib/tade-server ${ran.root}/var/lib/tade-server.before-migrate`,
      `server migrate --from ${ran.root}/var/lib/tade-server-import/home --home ${ran.root}/var/lib/tade-server --dry-run`,
      `+ mv ${ran.root}/home/tade/.tade ${ran.root}/home/tade/.tade.before-server`,
      '+ systemctl --user -M tade-server@ start tade-server tade-node',
    ]
    // In this order: the old Tade stopped before its home is copied, the
    // server stopped before its home is kept, the plan before the import, and
    // the old home renamed only once the import is in.
    let at = -1
    for (const step of steps) {
      const here = ran.out.indexOf(step)
      expect(here, step).toBeGreaterThan(at)
      at = here
    }
    expect(ran.out).toContain('The way back is one command:')
    expect(ran.out).toMatch(/passkey is held to the name it was made at/)
    // Nothing was done.
    expect(existsSync(join(ran.root, 'home/tade/.tade'))).toBe(true)
    expect(existsSync(join(ran.root, 'var/lib/tade-server.before-migrate'))).toBe(false)
    expect(readFileSync(join(ran.root, 'etc/tade-server/install.env'), 'utf8')).toContain(
      'TADE_SERVER_BESIDE=yes',
    )
    // It never deletes: no rm anywhere in it.
    expect(text).not.toMatch(/\brm\b/)
  })

  it('refuses before the first change where there is nothing to switch, or a switch began already', () => {
    const refusals: [Parameters<typeof machine>[0], RegExp][] = [
      [{ record: null }, /no Tade Server is installed here/],
      [{ record: 'TADE_SERVER_BESIDE=no\n' }, /does not say the server is beside another Tade/],
      [{ dirs: ['home/tade/.tade.before-server'] }, /has switched\. --back takes it back/],
      [{ dirs: ['var/lib/tade-server.before-migrate'] }, /a switch began here/],
      [{ files: ['var/lib/tade-server-import/home/events.jsonl'] }, /has something in it already/],
    ]
    for (const [opts, said] of refusals) {
      const ran = run(['--go', '--dry-run'], machine(opts))
      expect(ran.status, String(said)).not.toBe(0)
      expect(ran.err).toMatch(said)
      expect(ran.out).not.toContain('+ ')
    }
    expect(run(['--dry-run']).err).toContain('say --go or --back')
  })
})

describe('the one command back', () => {
  it('undoes a whole switch, keeping the imported home beside the one it puts back', () => {
    const root = machine({
      dirs: ['home/tade/.tade.before-server', 'var/lib/tade-server.before-migrate'],
      files: ['etc/tade-server/install.env.before-switch'],
    })
    rmSync(join(root, 'home/tade/.tade'), { recursive: true })
    const ran = run(['--back', '--dry-run'], root)
    expect(ran.err).toBe('')
    expect(ran.status).toBe(0)
    const steps = [
      '+ systemctl --user -M tade-server@ stop tade-node tade-server',
      `+ mv ${root}/var/lib/tade-server ${root}/var/lib/tade-server.migrated-`,
      `+ mv ${root}/var/lib/tade-server.before-migrate ${root}/var/lib/tade-server`,
      `+ mv ${root}/home/tade/.tade.before-server ${root}/home/tade/.tade`,
      `+ mv ${root}/etc/tade-server/install.env.before-switch ${root}/etc/tade-server/install.env`,
      '+ systemctl --user -M tade@ enable --now tade.service',
      '+ systemctl --user -M tade-server@ start tade-server tade-node',
    ]
    let at = -1
    for (const step of steps) {
      const here = ran.out.indexOf(step)
      expect(here, step).toBeGreaterThan(at)
      at = here
    }
    expect(ran.out).toContain('Nothing was deleted')
  })

  it('undoes a switch that stopped part-way, and keeps a home made since rather than overwriting it', () => {
    // Stopped after the server's home was kept aside, before the old home was renamed.
    const partway = run(
      ['--back', '--dry-run'],
      machine({ dirs: ['var/lib/tade-server.before-migrate'] }),
    )
    expect(partway.status).toBe(0)
    expect(partway.out).toContain('.before-migrate')
    expect(partway.out).toMatch(/was never renamed, so it is left as it is/)
    expect(partway.out).toContain('+ systemctl --user -M tade@ enable --now tade.service')
    // Something made a new home after the switch: kept, under its own name.
    const since = run(['--back', '--dry-run'], machine({ dirs: ['home/tade/.tade.before-server'] }))
    expect(since.out).toMatch(
      /\+ mv \S+\/home\/tade\/\.tade \S+\/home\/tade\/\.tade\.after-server-/,
    )
  })

  it('refuses where there is nothing to go back from', () => {
    const ran = run(['--back', '--dry-run'])
    expect(ran.status).not.toBe(0)
    expect(ran.err).toContain('there is nothing to go back from')
  })
})
