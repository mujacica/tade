import { spawnSync } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, describe, expect, it } from 'vitest'
import { rootManifest } from '../scripts/release/repo.ts'

// What has to be true of `curl -fsSL https://tade.sh/server | sudo sh` (design
// §10.1). It runs as root on somebody's machine, so what is held here is what
// it says first and what it refuses before it touches anything — never an
// install: the suite makes no network call and runs nothing as root. Each run
// is a dry run (or a refusal) against a machine of its own, a folder standing
// for `/` (`TADE_SERVER_ROOT`), with `df` answering for its disk.

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const SCRIPT = join(ROOT, 'scripts/server-install.sh')
const text = readFileSync(SCRIPT, 'utf8')

const scratch = mkdtempSync(join(tmpdir(), 'tade-server-install-'))
afterAll(() => rmSync(scratch, { recursive: true, force: true }))

let machines = 0
/** A machine: systemd, CPUs, memory and disk enough, and whatever else is asked for. */
function machine(
  opts: { cpus?: number; memKib?: number; freeKib?: number; files?: string[] } = {},
) {
  const root = join(scratch, `machine-${++machines}`)
  mkdirSync(join(root, 'run/systemd/system'), { recursive: true })
  mkdirSync(join(root, 'proc'), { recursive: true })
  mkdirSync(join(root, 'var/lib'), { recursive: true })
  writeFileSync(
    join(root, 'proc/cpuinfo'),
    Array.from({ length: opts.cpus ?? 8 }, (_, i) => `processor\t: ${i}\n`).join('\n'),
  )
  writeFileSync(join(root, 'proc/meminfo'), `MemTotal:       ${opts.memKib ?? 32_000_000} kB\n`)
  for (const file of opts.files ?? []) {
    mkdirSync(join(root, file, '..'), { recursive: true })
    writeFileSync(join(root, file), '')
  }
  // Its disk, as `df -Pk` says it, and a `caddy` for the runs that ask for one.
  const bin = join(root, 'fake-bin')
  mkdirSync(bin)
  writeFileSync(
    join(bin, 'df'),
    `#!/bin/sh\necho 'Filesystem 1024-blocks Used Available Capacity Mounted on'\necho "/dev/x 999999999 1 ${opts.freeKib ?? 500_000_000} 1% /"\n`,
  )
  writeFileSync(join(bin, 'caddy'), '#!/bin/sh\nexit 0\n')
  for (const one of ['df', 'caddy']) chmodSync(join(bin, one), 0o755)
  return { root, bin }
}

function run(args: string[], on = machine()) {
  const done = spawnSync('/bin/sh', [SCRIPT, ...args], {
    encoding: 'utf8',
    env: { ...process.env, TADE_SERVER_ROOT: on.root, PATH: `${on.bin}:${process.env.PATH}` },
    timeout: 30_000,
  })
  return { status: done.status, out: done.stdout, err: done.stderr }
}

const ORIGIN = ['--origin', 'https://next.tade.example']

describe('the server install', () => {
  it('is a shell script every sh can read, and does nothing before its last line', () => {
    expect(spawnSync('/bin/sh', ['-n', SCRIPT]).status).toBe(0)
    const lines = text.split('\n').filter((line) => line.trim() !== '')
    expect(lines.at(-1)).toBe('main "$@"')
    // Outside a function there are only comments, `set`, and names given values.
    let depth = 0
    for (const line of lines.slice(0, -1)) {
      if (/^[a-z_]+\(\) \{/.test(line) && !line.endsWith('}')) depth++
      else if (/^[a-z_]+\(\) \{.*\}$/.test(line)) continue
      else if (line === '}') depth--
      else if (depth === 0) expect(line, line).toMatch(/^(#|set -eu$|[A-Z0-9_]+=|[A-Z0-9_]+="\$\{)/)
    }
    expect(depth).toBe(0)
  })

  it('prints the whole plan and changes nothing on a dry run, which needs no root', () => {
    const ran = run([...ORIGIN, '--dry-run'])
    expect(ran.err).toBe('')
    expect(ran.status).toBe(0)
    expect(ran.out).toContain('Tade Server, personal, for https://next.tade.example')
    for (const step of [
      '+ loginctl enable-linger tade-server',
      '+ systemctl --user -M tade-server@ enable --now --no-block tade-server.service',
      'node link --local /var/lib/tade-server --home /var/lib/tade-node',
      '+ systemctl --user -M tade-server@ enable --now --no-block tade-node.service',
      '+ write /etc/tade-server/install.env',
    ])
      expect(ran.out).toContain(step)
    // Made unless it is here already, which on the machine it was built on it is.
    expect(ran.out).toMatch(
      /\+ useradd --system --user-group --home-dir \/var\/lib\/tade-server|The tade-server user is here already/,
    )
    expect(ran.out.trimEnd().split('\n').at(-1)).toBe('Dry run: nothing was changed.')
    // Alone on its machine it yields to nothing in particular.
    expect(ran.out).not.toContain('tade.slice')
  })

  it('checks everything it downloads against a digest written in it', () => {
    const downloads = text.match(/curl -fsSL -o/g) ?? []
    const checks = text.match(/sha(256|512)sum -c -/g) ?? []
    expect(downloads.length).toBeGreaterThan(0)
    // Each download is checked, and the check is said before it is made.
    expect(checks.length).toBe(downloads.length * 2)
    for (const pin of text.matchAll(/^[A-Z0-9_]+_SHA(256|512)[A-Z0-9_]*='([0-9a-f]+)'$/gm))
      expect(pin[2]?.length).toBe(pin[1] === '256' ? 64 : 128)
  })

  it('pins a Node the package will run on', () => {
    const pinned = /^NODE_VERSION='(\d+)\.(\d+)\.(\d+)'$/m.exec(text)
    const floor = /(\d+)\.(\d+)/.exec(String(rootManifest().engines?.node ?? ''))
    expect(pinned).not.toBeNull()
    expect(floor).not.toBeNull()
    const [major, minor] = [Number(pinned?.[1]), Number(pinned?.[2])]
    expect(major * 1000 + minor).toBeGreaterThanOrEqual(
      Number(floor?.[1]) * 1000 + Number(floor?.[2]),
    )
  })

  it('refuses a second Tade on the machine, and says how to move it into a server', () => {
    const here = machine({ files: ['home/amir/.tade/tade.lock'] })
    const ran = run([...ORIGIN, '--dry-run'], here)
    expect(ran.status).not.toBe(0)
    expect(ran.err).toContain('Another Tade is on this machine (a Tade home at')
    expect(ran.err).toContain('tade server migrate')
    expect(ran.out).not.toContain('+ ')
    const unit = run(
      [...ORIGIN, '--dry-run'],
      machine({ files: ['etc/systemd/system/tade.service'] }),
    )
    expect(unit.err).toContain('a Tade unit at /etc/systemd/system/tade.service')
  })

  it('goes beside another Tade on the dev channel alone, yielding to it', () => {
    const here = machine({ files: ['home/tade/.config/systemd/user/tade.service'] })
    const stable = run([...ORIGIN, '--beside', '--dry-run'], here)
    expect(stable.status).not.toBe(0)
    expect(stable.err).toContain('--beside is the dev channel only')
    const dev = run([...ORIGIN, '--beside', '--channel', 'dev', '--dry-run'], here)
    expect(dev.err).toBe('')
    expect(dev.status).toBe(0)
    expect(dev.out).toContain(
      'Beside another Tade (a Tade unit at /home/tade/.config/systemd/user/tade.service)',
    )
    expect(dev.out).toContain('+ write /etc/systemd/system/tade.slice')
  })

  it('refuses what it cannot honour before it changes anything', () => {
    const refusals: Array<[string[], string, Parameters<typeof machine>[0]?]> = [
      [[...ORIGIN, '--mode', 'team', '--dry-run'], 'team mode is phase 6'],
      [['--origin', 'http://next.tade.example', '--dry-run'], 'a passkey needs a secure address'],
      [['--origin', 'https://next.tade.example/desk', '--dry-run'], 'nothing after its name'],
      [
        ['--origin', 'http://localhost:7480', '--caddy', '--dry-run'],
        '--caddy serves an https --origin',
      ],
      [[...ORIGIN, '--from', '/nowhere/tade-sh.tgz', '--dry-run'], 'no such file to read'],
      [[...ORIGIN, '--from', SCRIPT, '--version', '1.0.0', '--dry-run'], 'give one'],
      [[...ORIGIN, '--port', 'x', '--dry-run'], '--port is a number'],
      [[...ORIGIN, '--dry-run'], 'needs 2 CPUs', { cpus: 1 }],
      [[...ORIGIN, '--dry-run'], 'needs 4 GiB of memory', { memKib: 2_000_000 }],
      [[...ORIGIN, '--dry-run'], 'needs 10 GiB free', { freeKib: 1_000_000 }],
      [[...ORIGIN, '--wat'], 'no such option: --wat'],
    ]
    for (const [args, says, on] of refusals) {
      const ran = run(args, machine(on))
      expect(ran.status, args.join(' ')).not.toBe(0)
      expect(ran.err, args.join(' ')).toContain(says)
      expect(ran.out, args.join(' ')).not.toContain('+ ')
    }
  })

  it('asks for root to install, and never reaches for sudo itself', () => {
    if (process.getuid?.() === 0) return
    const ran = run(ORIGIN)
    expect(ran.status).not.toBe(0)
    expect(ran.err).toContain('Run it as root')
    expect(ran.out).not.toContain('+ ')
    expect(text).not.toMatch(/^\s*sudo /m)
  })

  it('appends its site to Caddy’s file rather than rewriting it', () => {
    const here = machine({ files: ['etc/caddy/Caddyfile'] })
    const ran = run([...ORIGIN, '--caddy', '--dry-run'], here)
    expect(ran.err).toBe('')
    expect(ran.out).toContain('+ cp /etc/caddy/Caddyfile /etc/caddy/Caddyfile.before-tade-server')
    expect(ran.out).toContain('+ append the site next.tade.example to /etc/caddy/Caddyfile')
    expect(ran.out).toContain('+ systemctl reload caddy')
    writeFileSync(join(here.root, 'etc/caddy/Caddyfile'), 'next.tade.example {\n}\n')
    expect(run([...ORIGIN, '--caddy', '--dry-run'], here).out).toContain(
      'Caddy serves next.tade.example already.',
    )
  })
})
