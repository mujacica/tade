import { spawnSync } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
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
// The drain check (`agents_running`) reads the machine's tmux from the file
// `tmux-panes` under `TADE_SERVER_ROOT`, so what it counts is held here. **What
// this cannot hold** is the asking itself — root's `runuser` into the old
// user's live tmux — which is shown on the machine by `sudo … --go --dry-run`.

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

  it('hands the switch’s own task to both the import’s plan and the import, so it is finished there', () => {
    const ran = run(['--go', '--dry-run', '--finishes', 'tade/server-switch-ipax'])
    expect(ran.status).toBe(0)
    const migrations = ran.out.split('\n').filter((one) => one.includes(' server migrate '))
    expect(migrations).toHaveLength(2)
    for (const one of migrations) expect(one).toContain('--finishes tade/server-switch-ipax')
    // Without it, neither carries one.
    expect(run(['--go', '--dry-run']).out).not.toContain('--finishes')
    const bare = run(['--go', '--dry-run', '--finishes', 'server-switch-ipax'])
    expect(bare.status).not.toBe(0)
    expect(bare.err).toContain('project/name')
  })

  it('counts live agents, not sessions: a drained machine still has its session and passes', () => {
    // As `tmux -L tade list-panes -a -F '#{@tade-lane} #{pane_dead}'` prints it:
    // the window that keeps the session (no lane), a person's shell, an agent
    // whose program exited, and the same live agent twice (a viewer's session).
    const drained = machine()
    writeFileSync(join(drained, 'tmux-panes'), ' 0\ntade/terminals-1 0\ntade/old-task/agent 1\n')
    const passed = run(['--go', '--dry-run'], drained)
    expect(passed.err).toBe('')
    expect(passed.status).toBe(0)

    const busy = machine()
    writeFileSync(
      join(busy, 'tmux-panes'),
      ' 0\ntade/still-going/agent 0\ntade/still-going/agent 0\nhello/other/agent 0\ntade/done/agent 1\n',
    )
    const refused = run(['--go', '--dry-run'], busy)
    expect(refused.status).not.toBe(0)
    expect(refused.err).toContain('drain first')
    expect(refused.err).toContain('Still there: hello/other/agent tade/still-going/agent')
    expect(refused.err).not.toContain('tade/done/agent')
    expect(refused.out).not.toContain('+ ')
  })
})

// Caddy's file on ipax, in its shape: the global block, the old Tade's away
// view behind a socket (a block inside a block), and the server's own site.
const CADDY = [
  '{',
  '\tadmin unix//var/lib/caddy/admin.sock',
  '}',
  '',
  'tade.example {',
  '\theader Strict-Transport-Security "max-age=31536000"',
  '\treverse_proxy unix//run/tade/away.sock {',
  '\t\ttransport http {',
  '\t\t\tproxy_protocol v2',
  '\t\t}',
  '\t}',
  '}',
  '',
  'next.tade.example {',
  '\theader Strict-Transport-Security "max-age=31536000"',
  '\theader -Server',
  '\treverse_proxy 127.0.0.1:7480',
  '}',
  '',
].join('\n')
const BESIDE_AT_NEXT =
  'TADE_SERVER_CHANNEL=dev\nTADE_SERVER_BESIDE=yes\nTADE_SERVER_MODE=personal\nTADE_SERVER_ORIGIN=https://next.tade.example\n'

/** A machine whose server is at next.tade.example behind Caddy, beside a Tade whose away view is tade.example. */
function caddied(opts: { caddy?: string | null; record?: string; dirs?: string[] } = {}) {
  const root = machine({ record: opts.record ?? BESIDE_AT_NEXT, dirs: opts.dirs ?? [] })
  if (opts.caddy !== null) {
    mkdirSync(join(root, 'etc/caddy'), { recursive: true })
    writeFileSync(join(root, 'etc/caddy/Caddyfile'), opts.caddy ?? CADDY)
  }
  return root
}

/** One of the script's own functions, run alone in sh. */
function shFunction(name: string, args: string[]) {
  const body = new RegExp(`^${name}\\(\\) \\{\\n[\\s\\S]*?\\n\\}$`, 'm').exec(text)?.[0]
  expect(body, name).toBeDefined()
  const done = spawnSync('/bin/sh', ['-c', `${body}\n${name} "$@"`, 'sh', ...args], {
    encoding: 'utf8',
  })
  expect(done.stderr).toBe('')
  return done.stdout
}

describe('moving the server to the old Tade’s name (--origin)', () => {
  it('copies the server’s own site over the old Tade’s, keeps every other site, and adds one Caddy has not got', () => {
    const file = join(caddied(), 'etc/caddy/Caddyfile')
    const own = shFunction('site_of', ['next.tade.example', file])
    expect(own).toBe(
      'next.tade.example {\n\theader Strict-Transport-Security "max-age=31536000"\n\theader -Server\n\treverse_proxy 127.0.0.1:7480\n}\n',
    )
    // A block inside a block is read to its own closing brace.
    expect(shFunction('site_of', ['tade.example', file])).toContain('\t\t}\n\t}\n}\n')
    expect(shFunction('site_of', ['nowhere.example', file])).toBe('')

    const site = own.replace('next.tade.example {', 'tade.example {').trimEnd()
    const after = shFunction('with_site', ['tade.example', file, site])
    expect(after).not.toContain('away.sock')
    expect(after).not.toContain('proxy_protocol')
    expect(after.match(/^tade\.example \{$/gm)).toHaveLength(1)
    expect(after.match(/reverse_proxy 127\.0\.0\.1:7480/g)).toHaveLength(2)
    expect(after).toContain('{\n\tadmin unix//var/lib/caddy/admin.sock\n}')
    expect(after).toContain('next.tade.example {')
    // The file itself is not touched by asking.
    expect(readFileSync(file, 'utf8')).toBe(CADDY)

    const added = shFunction('with_site', [
      'new.example',
      file,
      'new.example {\n\treverse_proxy 127.0.0.1:1\n}',
    ])
    expect(added.startsWith(CADDY)).toBe(true)
    expect(added).toContain('new.example {\n\treverse_proxy 127.0.0.1:1\n}')
  })

  it('moves Caddy, the unit and the record after the import, then asks for the owner’s link, and changes nothing on a dry run', () => {
    const ran = run(
      ['--go', '--dry-run', '--finishes', 'tade/switch', '--origin', 'https://tade.example'],
      caddied(),
    )
    expect(ran.err).toBe('')
    expect(ran.status).toBe(0)
    const caddyfile = `${ran.root}/etc/caddy/Caddyfile`
    const steps = [
      ' server migrate ',
      `+ mv ${ran.root}/home/tade/.tade ${ran.root}/home/tade/.tade.before-server`,
      `+ cp -p ${caddyfile} ${caddyfile}.before-switch`,
      `+ write ${caddyfile}: the site for tade.example is now the server's:\ntade.example {\n\theader Strict-Transport-Security "max-age=31536000"\n\theader -Server\n\treverse_proxy 127.0.0.1:7480\n}`,
      '+ systemctl reload caddy',
      `+ sed -i s#https://next\\.tade\\.example#https://tade.example#g ${ran.root}/var/lib/tade-server/.config/systemd/user/tade-server.service`,
      `+ sed -i s#^TADE_SERVER_ORIGIN=.*#TADE_SERVER_ORIGIN=https://tade.example# ${ran.root}/etc/tade-server/install.env`,
      '+ systemctl --user -M tade-server@ daemon-reload',
      '+ systemctl --user -M tade-server@ start tade-server tade-node',
      '+ runuser -u tade-server -- /opt/tade-server/node/bin/tade server owner-link --home /var/lib/tade-server',
    ]
    let at = -1
    for (const step of steps) {
      const here = ran.out.indexOf(step)
      expect(here, step).toBeGreaterThan(at)
      at = here
    }
    expect(ran.out).toContain('next.tade.example serves it too')
    expect(readFileSync(caddyfile, 'utf8')).toBe(CADDY)
    expect(existsSync(`${caddyfile}.before-switch`)).toBe(false)
    expect(readFileSync(join(ran.root, 'etc/tade-server/install.env'), 'utf8')).toBe(BESIDE_AT_NEXT)
    // Without it, Caddy and the unit are not touched.
    const named = caddied()
    const itsUnit = join(named, 'var/lib/tade-server/.config/systemd/user/tade-server.service')
    mkdirSync(join(itsUnit, '..'), { recursive: true })
    writeFileSync(itsUnit, 'ExecStart=tade server run --origin https://next.tade.example\n')
    expect(run(['--go', '--dry-run', '--origin', 'https://tade.example'], named).status).toBe(0)
    const plain = run(['--go', '--dry-run'], caddied())
    expect(plain.out).not.toContain('Caddyfile')
    expect(plain.out).not.toContain('owner-link')
  })

  it('tells the node beside the server the name it moved to, so it is not refused every session after (TADE-16)', () => {
    // ipax, 2026-12-11: the switch moved the server to tade.mujacic.com and left its node
    // signing for next.…, so every session was refused, no node was ever linked again, and the
    // handed-over queue found none to start anything on.
    const root = caddied()
    const device = join(root, 'var/lib/tade-node/master/device.json')
    mkdirSync(join(device, '..'), { recursive: true })
    writeFileSync(device, 'x')
    const ran = run(['--go', '--dry-run', '--origin', 'https://tade.example'], root)
    expect(ran.err).toBe('')
    expect(ran.status).toBe(0)
    const steps = [
      `+ sed -i s#^TADE_SERVER_ORIGIN=.*#TADE_SERVER_ORIGIN=https://tade.example# ${root}/etc/tade-server/install.env`,
      `+ cp -p ${device} ${device}.before-switch`,
      '+ runuser -u tade-server -- /opt/tade-server/node/bin/node -e const fs = ',
      ' /var/lib/tade-node/master/device.json https://next.tade.example https://tade.example\n',
      '+ systemctl --user -M tade-server@ start tade-server tade-node',
    ]
    let at = -1
    for (const step of steps) {
      const here = ran.out.indexOf(step)
      expect(here, step).toBeGreaterThan(at)
      at = here
    }
    expect(readFileSync(device, 'utf8')).toBe('x')
    // Without a move, or without a linked node, the node is not touched.
    expect(run(['--go', '--dry-run'], root).out).not.toContain('device.json')
    expect(
      run(['--go', '--dry-run', '--origin', 'https://tade.example'], caddied()).out,
    ).not.toContain('device.json')

    // What it runs, run here on a device file of each kind.
    const resign = /^ {2}resign='(.+)'$/m.exec(text)?.[1]
    expect(resign).toBeDefined()
    const dir = mkdtempSync(join(scratch, 'device-'))
    const tell = (linked: object) => {
      const file = join(dir, 'device.json')
      writeFileSync(file, JSON.stringify(linked), { mode: 0o600 })
      const done = spawnSync(
        process.execPath,
        ['-e', String(resign), file, 'https://next.tade.example', 'https://tade.example'],
        { encoding: 'utf8' },
      )
      expect(done.stderr).toBe('')
      return {
        said: done.stdout,
        device: JSON.parse(readFileSync(file, 'utf8')),
        mode: statSync(file).mode & 0o777,
      }
    }
    const linked = { url: 'http://127.0.0.1:7480', device: 'd1', key: { privateKey: 'k' } }
    const moved = tell({ ...linked, origin: 'https://next.tade.example' })
    expect(moved.device).toEqual({ ...linked, origin: 'https://tade.example' })
    expect(moved.said).toContain('signs for https://tade.example now')
    expect(moved.mode).toBe(0o600)
    // Signing for anything else: left as it is, and said.
    const elsewhere = { ...linked, origin: 'https://other.example' }
    expect(tell(elsewhere)).toMatchObject({ device: elsewhere })
    expect(tell(elsewhere).said).toContain('left as it is')
  })

  it('refuses before the first change where the move cannot be made', () => {
    const refusals: [string, ReturnType<typeof caddied>, RegExp][] = [
      ['http://tade.example', caddied(), /--origin is https:\/\/<name>/],
      ['https://tade.example/desk', caddied(), /nothing after the name/],
      [
        'https://tade.example',
        caddied({ record: 'TADE_SERVER_BESIDE=yes\n' }),
        /names no https origin/,
      ],
      ['https://next.tade.example', caddied(), /at https:\/\/next\.tade\.example already/],
      ['https://tade.example', caddied({ caddy: null }), /no \S+\/etc\/caddy\/Caddyfile/],
      [
        'https://tade.example',
        caddied({ caddy: 'tade.example {\n}\n' }),
        /Caddy has no site for next\.tade\.example/,
      ],
    ]
    const elsewhere = caddied()
    const unit = join(elsewhere, 'var/lib/tade-server/.config/systemd/user/tade-server.service')
    mkdirSync(join(unit, '..'), { recursive: true })
    writeFileSync(unit, 'ExecStart=tade server run --origin https://other.example\n')
    refusals.push([
      'https://tade.example',
      elsewhere,
      /does not name https:\/\/next\.tade\.example/,
    ])
    const begun = caddied()
    writeFileSync(join(begun, 'etc/caddy/Caddyfile.before-switch'), CADDY)
    refusals.push(['https://tade.example', begun, /Caddyfile\.before-switch is there already/])
    for (const [origin, root, said] of refusals) {
      const ran = run(['--go', '--dry-run', '--origin', origin], root)
      expect(ran.status, String(said)).not.toBe(0)
      expect(ran.err).toMatch(said)
      expect(ran.out).not.toContain('+ ')
    }
  })

  it('--back puts Caddy’s file back and reloads it, and the unit with the server’s home', () => {
    const root = caddied({
      dirs: ['home/tade/.tade.before-server', 'var/lib/tade-server.before-migrate'],
    })
    rmSync(join(root, 'home/tade/.tade'), { recursive: true })
    writeFileSync(join(root, 'etc/caddy/Caddyfile.before-switch'), CADDY)
    const device = join(root, 'var/lib/tade-node/master/device.json')
    mkdirSync(join(device, '..'), { recursive: true })
    writeFileSync(`${device}.before-switch`, 'x')
    const ran = run(['--back', '--dry-run'], root)
    expect(ran.err).toBe('')
    expect(ran.status).toBe(0)
    const steps = [
      `+ mv ${root}/var/lib/tade-server.before-migrate ${root}/var/lib/tade-server`,
      `+ mv ${root}/etc/caddy/Caddyfile.before-switch ${root}/etc/caddy/Caddyfile`,
      '+ systemctl reload caddy',
      '+ systemctl --user -M tade-server@ daemon-reload',
      `+ mv ${device}.before-switch ${device}`,
      '+ systemctl --user -M tade-server@ start tade-server tade-node',
    ]
    let at = -1
    for (const step of steps) {
      const here = ran.out.indexOf(step)
      expect(here, step).toBeGreaterThan(at)
      at = here
    }
    // A Caddy file kept aside is enough to go back from.
    const only = caddied()
    writeFileSync(join(only, 'etc/caddy/Caddyfile.before-switch'), CADDY)
    expect(run(['--back', '--dry-run'], only).status).toBe(0)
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
