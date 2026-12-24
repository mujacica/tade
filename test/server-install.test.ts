import { spawnSync } from 'node:child_process'
import {
  chmodSync,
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
import { CADDY_ADMIN } from '../packages/core/src/public-listener.ts'
import { signInsOf } from '../packages/node/src/harnesses.ts'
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
/** A Linux machine: systemd, CPUs, memory and disk enough, and whatever else is asked for. */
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
  // A Linux machine wherever the suite runs: the script dies on any other
  // `uname -s`, and macOS has no `getent`, which here finds nothing, as on a
  // machine nothing was installed on.
  writeFileSync(
    join(bin, 'uname'),
    '#!/bin/sh\ncase "$1" in -s) echo Linux ;; -m) echo x86_64 ;; *) echo Linux ;; esac\n',
  )
  writeFileSync(join(bin, 'getent'), '#!/bin/sh\nexit 2\n')
  for (const one of ['df', 'caddy', 'uname', 'getent']) chmodSync(join(bin, one), 0o755)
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
      '+ systemctl --user -M tade-server@ restart --no-block tade-server.service',
      'node link --local /var/lib/tade-server --home /var/lib/tade-node',
      '+ systemctl --user -M tade-server@ restart --no-block tade-node.service',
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

  it('tells a node an older install linked the origin its server checks, and leaves one linked elsewhere', () => {
    // ipax: the node signed for http://127.0.0.1:7480, the server checked https://next…, and every
    // session was refused. Installing again is what moves a server, so it is what repairs its node.
    const here = machine({ files: ['var/lib/tade-node/master/device.json'] })
    const ran = run([...ORIGIN, '--dry-run'], here)
    expect(ran.status).toBe(0)
    expect(ran.out).toContain('The node is linked to its server already.')
    expect(ran.out).toMatch(
      /\+ runuser -u tade-server -- .* -e const fs = .* \/var\/lib\/tade-node\/master\/device\.json https:\/\/next\.tade\.example http:\/\/127\.0\.0\.1:7480\n/,
    )
    expect(ran.out).not.toContain('node link --local')
    // Installing again restarts the node before its server, so what the server
    // brings back at boot finds it linked rather than about to be restarted.
    const node = ran.out.indexOf('restart --no-block tade-node.service')
    const server = ran.out.indexOf('restart --no-block tade-server.service')
    expect(node).toBeGreaterThan(-1)
    expect(server).toBeGreaterThan(node)
    // What it runs, run here on a device file of each kind.
    const kept = /^ {4}kept='(.+)'$/m.exec(text)?.[1]
    expect(kept).toBeDefined()
    const dir = mkdtempSync(join(scratch, 'device-'))
    const tell = (device: object, origin: string) => {
      const file = join(dir, 'device.json')
      writeFileSync(file, JSON.stringify(device), { mode: 0o600 })
      const done = spawnSync(
        process.execPath,
        ['-e', String(kept), file, origin, 'http://127.0.0.1:7480'],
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
    const told = tell(linked, 'https://next.tade.example')
    expect(told.device).toEqual({ ...linked, origin: 'https://next.tade.example' })
    expect(told.said).toContain('signs for https://next.tade.example now')
    expect(told.mode).toBe(0o600)
    // Told already: nothing written, nothing said.
    expect(
      tell({ ...linked, origin: 'https://next.tade.example' }, 'https://next.tade.example').said,
    ).toBe('')
    // Its server moved: told the new one.
    expect(
      tell({ ...linked, origin: 'https://old.example' }, 'https://tade.example').device.origin,
    ).toBe('https://tade.example')
    // A server on loopback alone checks the address it is dialled at.
    expect(
      tell({ ...linked, origin: 'https://old.example' }, 'http://127.0.0.1:7480').device,
    ).toEqual(linked)
    // Linked to another server: left as it is.
    const elsewhere = { ...linked, url: 'https://ipax.example' }
    expect(tell(elsewhere, 'https://next.tade.example')).toMatchObject({
      said: '',
      device: elsewhere,
    })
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

  it('installs again on a machine that switched, past the Tade the switch stopped and kept for --back', () => {
    // ipax after its switch: today's Tade is disabled, its unit file kept, its home renamed, and
    // the record says so. A reinstall that took that unit for a second Tade needed --beside, which
    // wrote "beside" back into the record and made the server yield to a Tade that is stopped.
    const here = machine({ files: ['home/tade/.config/systemd/user/tade.service'] })
    mkdirSync(join(here.root, 'etc/tade-server'), { recursive: true })
    writeFileSync(
      join(here.root, 'etc/tade-server/install.env'),
      'TADE_SERVER_CHANNEL=dev\nTADE_SERVER_BESIDE=no\nTADE_SERVER_ORIGIN=https://next.tade.example\nTADE_SERVER_SWITCHED=20261211T151639Z\n',
    )
    const again = run([...ORIGIN, '--channel', 'dev', '--dry-run'], here)
    expect(again.err).toBe('')
    expect(again.status).toBe(0)
    expect(again.out).not.toContain('Beside another Tade')
    expect(again.out).not.toContain('tade.slice')
    // Its Tade holding a home again is another Tade, switched or not.
    mkdirSync(join(here.root, 'home/tade/.tade'), { recursive: true })
    writeFileSync(join(here.root, 'home/tade/.tade/tade.lock'), '')
    expect(run([...ORIGIN, '--channel', 'dev', '--dry-run'], here).err).toContain(
      'Another Tade is on this machine (a Tade home at',
    )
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
      [[...ORIGIN, '--mode', 'solo', '--dry-run'], '--mode is personal or team, not solo'],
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

  it('makes the server a team’s with --mode team, as `tade server mode team` does, and keeps a mode unasked', () => {
    const team = run([...ORIGIN, '--mode', 'team', '--dry-run'])
    expect(team.err).toBe('')
    expect(team.status).toBe(0)
    expect(team.out).toContain('Tade Server, team, for https://next.tade.example')
    expect(team.out).toContain("It makes the server a team's once it is up (tade server mode team)")
    // Asked of the running server over its socket, as its own user, once the node is linked.
    const plan = team.out.split('\n')
    const switched = plan.findIndex((line) =>
      /^\+ runuser -u tade-server -- \S+ server mode team --home \/var\/lib\/tade-server$/.test(
        line,
      ),
    )
    expect(switched).toBeGreaterThan(
      plan.findIndex((line) => line.includes('restart --no-block tade-node.service')),
    )
    expect(text).toContain('"$tade" server mode "$mode" --home /var/lib/tade-server 2>&1)"; do')
    // A new server is personal, so asking for that switches nothing.
    const personal = run([...ORIGIN, '--mode', 'personal', '--dry-run'])
    expect(personal.out).toContain('Tade Server, personal, for')
    expect(personal.out).not.toContain('server mode')

    // Installed again: the mode the server is in is kept without --mode, and switched only when asked.
    const here = machine()
    mkdirSync(join(here.root, 'var/lib/tade-server'), { recursive: true })
    writeFileSync(
      join(here.root, 'var/lib/tade-server/server.json'),
      `${JSON.stringify({ id: '0123456789abcdef', mode: 'team' }, null, 2)}\n`,
    )
    const kept = run([...ORIGIN, '--dry-run'], here)
    expect(kept.out).toContain('Tade Server, team, for')
    expect(kept.out).not.toContain('server mode')
    expect(run([...ORIGIN, '--mode', 'team', '--dry-run'], here).out).not.toContain('server mode')
    const back = run([...ORIGIN, '--mode', 'personal', '--dry-run'], here)
    expect(back.out).toContain('Tade Server, personal, for')
    expect(back.out).toContain('It makes the server personal once it is up')
    expect(back.out).toMatch(/\+ runuser -u tade-server -- \S+ server mode personal --home/)
  })

  it('asks for root to install, and never reaches for sudo itself', () => {
    if (process.getuid?.() === 0) return
    const ran = run(ORIGIN)
    expect(ran.status).not.toBe(0)
    expect(ran.err).toContain('Run it as root')
    expect(ran.out).not.toContain('+ ')
    expect(text).not.toMatch(/^\s*sudo /m)
  })

  it('runs the tunnel the desk made for its name, and refuses one that is not there', () => {
    const here = machine({ files: ['var/lib/tade-server/tunnel.env'] })
    writeFileSync(join(here.root, 'var/lib/tade-server/tunnel.env'), 'TUNNEL_TOKEN=fake\n')
    writeFileSync(
      join(here.root, 'var/lib/tade-server/tunnel.json'),
      `${JSON.stringify({ name: 'next.tade.example', tunnel: 't', account: 'a', zone: 'z' }, null, 2)}\n`,
    )
    const ran = run([...ORIGIN, '--tunnel', '--dry-run'], here)
    expect(ran.err).toBe('')
    expect(ran.status).toBe(0)
    for (const step of [
      'It runs the Cloudflare tunnel made on the desk for next.tade.example, as the unit tade-tunnel.',
      '/releases/download/2026.11.2/cloudflared-linux-',
      '| sha256sum -c -',
      '+ ln -sfn /usr/local/lib/cloudflared-2026.11.2/cloudflared /usr/local/bin/cloudflared',
      'tade-tunnel.service, which runs /usr/local/bin/cloudflared tunnel --no-autoupdate run',
      '+ systemctl --user -M tade-server@ restart --no-block tade-tunnel.service',
    ])
      expect(ran.out).toContain(step)
    // Its token is read from the file the desk kept, never put on a line.
    expect(ran.out).not.toContain('fake')
    // The tunnel is up before the server, which is written with the same origin.
    expect(ran.out.indexOf('tade-tunnel.service')).toBeLessThan(
      ran.out.indexOf('tade-server.service'),
    )
    expect(ran.out).toContain('server unit --origin https://next.tade.example')

    const refusals: Array<[string[], string, ReturnType<typeof machine>]> = [
      [
        [...ORIGIN, '--tunnel', '--dry-run'],
        'none is made here yet: make it there (Setup, step 3)',
        machine(),
      ],
      [
        ['--origin', 'https://other.tade.example', '--tunnel', '--dry-run'],
        'is not for other.tade.example',
        here,
      ],
      [[...ORIGIN, '--tunnel', '--caddy', '--dry-run'], 'two ways to one name', here],
      [['--tunnel', '--dry-run'], '--tunnel serves an https --origin', here],
      [[...ORIGIN, '--quick-tunnel', '--dry-run'], 'give no --origin', machine()],
    ]
    for (const [args, says, on] of refusals) {
      const refused = run(args, on)
      expect(refused.status, args.join(' ')).not.toBe(0)
      expect(refused.err, args.join(' ')).toContain(says)
      expect(refused.out, args.join(' ')).not.toContain('+ ')
    }
  })

  it('gives a server with no name a quick tunnel’s, and says it will not stay', () => {
    const ran = run(['--quick-tunnel', '--dry-run'])
    expect(ran.err).toBe('')
    expect(ran.status).toBe(0)
    expect(ran.out).toContain('for a quick tunnel’s trycloudflare.com name'.replace('’', "'"))
    expect(ran.out).toContain('its name lasts until cloudflared starts again')
    expect(ran.out).toContain(
      'tade-tunnel.service, which runs /usr/local/bin/cloudflared tunnel --no-autoupdate --url http://127.0.0.1:7480',
    )
    // The server is written with the tunnel's name, read once cloudflared has said it.
    expect(ran.out).toContain('server unit --origin https://<quick-tunnel>.trycloudflare.com')
    // Without a tunnel, nothing of cloudflared is installed.
    expect(run([...ORIGIN, '--dry-run']).out).not.toContain('cloudflared')
  })

  it('appends its site to Caddy’s file rather than rewriting it', () => {
    const here = machine({ files: ['etc/caddy/Caddyfile'] })
    mkdirSync(join(here.root, 'var/lib/caddy'))
    const ran = run([...ORIGIN, '--caddy', '--dry-run'], here)
    expect(ran.err).toBe('')
    expect(ran.out).toContain('+ cp /etc/caddy/Caddyfile /etc/caddy/Caddyfile.before-tade-server')
    expect(ran.out).toContain('+ append the site next.tade.example to /etc/caddy/Caddyfile')
    expect(ran.out).toContain(
      '+ caddy reload --adapter caddyfile --config /etc/caddy/Caddyfile --address localhost:2019',
    )
    // It reaches the server at a socket only Caddy can open, with each client's address in front.
    expect(ran.out).toContain(
      "+ write /etc/tmpfiles.d/tade-server.conf: /run/tade-server, tade-server's and caddy's, 2750",
    )
    expect(ran.out).toContain('+ systemd-tmpfiles --create /etc/tmpfiles.d/tade-server.conf')
    expect(run([...ORIGIN, '--dry-run'], here).out).not.toContain('tmpfiles')
    writeFileSync(
      join(here.root, 'etc/caddy/Caddyfile'),
      'next.tade.example {\n\treverse_proxy unix//run/tade-server/caddy.sock {\n\t}\n}\n',
    )
    const again = run([...ORIGIN, '--caddy', '--dry-run'], here).out
    expect(again).toContain('Caddy serves next.tade.example already.\n')
    expect(again).not.toContain('+ append the site')
    // A site somebody wrote, or an older install's edited by hand: kept, and said to count everybody as one.
    writeFileSync(join(here.root, 'etc/caddy/Caddyfile'), 'next.tade.example {\n}\n')
    expect(run([...ORIGIN, '--caddy', '--dry-run'], here).out).toContain(
      'Caddy serves next.tade.example already, and not through /run/tade-server/caddy.sock',
    )
  })

  it('moves an older install’s untouched site onto the socket, and nobody else’s', () => {
    const here = machine({ files: ['etc/caddy/Caddyfile'] })
    mkdirSync(join(here.root, 'var/lib/caddy'))
    const older =
      'next.tade.example {\n\theader Strict-Transport-Security "max-age=31536000"\n\theader -Server\n\treverse_proxy 127.0.0.1:7480\n}\n'
    const theirs = 'other.example {\n\treverse_proxy 127.0.0.1:9000\n}\n'
    const file = join(here.root, 'etc/caddy/Caddyfile')
    writeFileSync(file, `${theirs}\n${older}\nlast.example {\n}\n`)
    const ran = run([...ORIGIN, '--caddy', '--dry-run'], here)
    expect(ran.err).toBe('')
    expect(ran.out).toContain('+ cp /etc/caddy/Caddyfile /etc/caddy/Caddyfile.before-tade-server')
    expect(ran.out).toContain(
      '+ move the site next.tade.example in /etc/caddy/Caddyfile from 127.0.0.1 to /run/tade-server/caddy.sock',
    )
    expect(ran.out).toContain('+ caddy reload --adapter caddyfile --config /etc/caddy/Caddyfile')
    expect(ran.out).not.toContain('not through /run/tade-server/caddy.sock')
    // What it would write, asked of the script's own functions: that one site, and every other byte as it was.
    const functions = text.match(
      /^caddy_site\(\) \{[\s\S]*?\n\}\n[\s\S]*?^caddy_moved\(\) \{[\s\S]*?\n\}\n/m,
    )?.[0]
    const moved = (path: string) =>
      spawnSync('/bin/sh', ['-c', `${functions}\ncaddy_moved "$1"`, 'sh', path], {
        encoding: 'utf8',
        env: {
          ...process.env,
          name: 'next.tade.example',
          CADDY_SOCKET: '/run/tade-server/caddy.sock',
        },
      })
    const now = moved(file)
    expect(now.status).toBe(0)
    expect(now.stdout).toBe(
      `${theirs}\nnext.tade.example {\n\theader Strict-Transport-Security "max-age=31536000"\n\theader -Server\n\treverse_proxy unix//run/tade-server/caddy.sock {\n\t\ttransport http {\n\t\t\tproxy_protocol v2\n\t\t}\n\t}\n}\n\nlast.example {\n}\n`,
    )
    // Changed by hand — a line added — it is somebody's now.
    writeFileSync(file, older.replace('\theader -Server\n', '\theader -Server\n\tencode gzip\n'))
    expect(moved(file).status).not.toBe(0)
    expect(run([...ORIGIN, '--caddy', '--dry-run'], here).out).toContain(
      'Caddy serves next.tade.example already, and not through /run/tade-server/caddy.sock',
    )
  })

  it('moves Caddy’s admin API off localhost:2019, and leaves one the file already places', () => {
    // The address is the one `tade host caddy` writes, and says why.
    expect(text).toContain(`CADDY_ADMIN='${CADDY_ADMIN}'`)
    const here = machine({ files: ['etc/caddy/Caddyfile'] })
    const file = join(here.root, 'etc/caddy/Caddyfile')
    const site = 'next.tade.example {\n\treverse_proxy unix//run/tade-server/caddy.sock {\n\t}\n}\n'
    writeFileSync(file, site)
    // Moved into Caddy's own home, which its package makes: refused, before any change, where there is none.
    const none = run([...ORIGIN, '--caddy', '--dry-run'], here)
    expect(none.status).toBe(1)
    expect(none.err).toContain('moves Caddy’s admin API into /var/lib/caddy'.replace('’', "'"))
    expect(none.out).not.toContain('+ ')
    mkdirSync(join(here.root, 'var/lib/caddy'))
    // With its site there already, the admin API is still moved, and the running Caddy, still on
    // localhost:2019, is told the new file there: `systemctl reload` would ask the new address.
    const ran = run([...ORIGIN, '--caddy', '--dry-run'], here)
    expect(ran.err).toBe('')
    expect(ran.out).toContain('moves Caddy’s admin API off localhost:2019'.replace('’', "'"))
    expect(ran.out).toContain('+ cp /etc/caddy/Caddyfile /etc/caddy/Caddyfile.before-tade-server')
    expect(ran.out).toContain(
      '+ move Caddy’s admin API in /etc/caddy/Caddyfile off localhost:2019, to /var/lib/caddy/admin.sock'.replace(
        '’',
        "'",
      ),
    )
    expect(ran.out).toContain(
      '+ caddy reload --adapter caddyfile --config /etc/caddy/Caddyfile --address localhost:2019',
    )
    expect(ran.out).not.toContain('+ systemctl reload caddy')
    expect(ran.out).not.toContain('+ append the site')

    // What it would write, asked of the script's own functions, on a file of each shape.
    const functions = text.match(
      /^caddy_admin\(\) \{[\s\S]*?^move_caddy_admin\(\) \{[\s\S]*?\n\}\n/m,
    )?.[0]
    const sh = (call: string) =>
      spawnSync('/bin/sh', ['-c', `${functions}\n${call} "$1"`, 'sh', file], {
        encoding: 'utf8',
        env: { ...process.env, CADDY_ADMIN },
      })
    expect(sh('caddy_admin').stdout).toBe('')
    expect(sh('move_caddy_admin').status).toBe(0)
    expect(readFileSync(file, 'utf8')).toBe(`{\n\tadmin ${CADDY_ADMIN}\n}\n\n${site}`)
    expect(sh('caddy_admin').stdout).toBe(`admin ${CADDY_ADMIN}\n`)
    // A global block of somebody's own: the line goes first in it, and nothing else moves.
    const theirs = '# mine\n{\n\temail me@example.com\n\tservers {\n\t\tprotocols h1\n\t}\n}\n\n'
    writeFileSync(file, theirs + site)
    expect(sh('caddy_admin').stdout).toBe('')
    sh('move_caddy_admin')
    expect(readFileSync(file, 'utf8')).toBe(
      theirs.replace('{\n', `{\n\tadmin ${CADDY_ADMIN}\n`) + site,
    )

    // Where the file already says, it is somebody's choice: left, and a port said to be open to all.
    writeFileSync(file, `{\n\tlog {\n\t}\n\tadmin localhost:2020 # mine\n}\n\n${site}`)
    const placed = run([...ORIGIN, '--caddy', '--dry-run'], here).out
    expect(placed).toContain(
      'Caddy’s file says where its admin API is (admin localhost:2020)'.replace('’', "'"),
    )
    expect(placed).not.toContain('+ cp /etc/caddy/Caddyfile')
    expect(placed).not.toContain('+ move Caddy')
    writeFileSync(file, `{\n\tadmin off\n}\n\nother.example {\n}\n`)
    rmSync(join(here.root, 'var/lib/caddy'), { recursive: true })
    const off = run([...ORIGIN, '--caddy', '--dry-run'], here)
    expect(off.err).toBe('')
    expect(off.out).not.toContain('says where its admin API is')
    expect(off.out).toContain('+ append the site next.tade.example to /etc/caddy/Caddyfile')
    expect(off.out).toContain('+ systemctl reload caddy')
  })

  it('says a reinstall at another name moves the server, and ends with an owner link for the new one', () => {
    const here = machine()
    mkdirSync(join(here.root, 'etc/tade-server'), { recursive: true })
    writeFileSync(
      join(here.root, 'etc/tade-server/install.env'),
      'TADE_SERVER_CHANNEL=stable\nTADE_SERVER_ORIGIN=https://old.tade.example\nTADE_SERVER_TUNNEL=\n',
    )
    const moved = run([...ORIGIN, '--dry-run'], here)
    expect(moved.err).toBe('')
    expect(moved.out).toContain('It moves the server from https://old.tade.example.')
    expect(moved.out).toContain('(tade server owner-link); the old ones are kept.')
    // The same name again moves nothing; a quick tunnel's is new every time.
    expect(run(['--origin', 'https://old.tade.example', '--dry-run'], here).out).not.toContain(
      'It moves the server',
    )
    expect(run(['--quick-tunnel', '--dry-run'], here).out).toContain('It moves the server')
    // A first install has nowhere it was.
    expect(run([...ORIGIN, '--dry-run']).out).not.toContain('It moves the server')
    // The link is asked of the running server as its own user, never made by the script.
    expect(text).toContain('until said="$(runuser -u "$USER_NAME" -- env HOME=/var/lib/tade-server')
    expect(text).toContain('"$tade" server owner-link --home /var/lib/tade-server 2>&1)"; do')
  })

  it('installs, pinned, every program the node signs a person in with, and nothing of pi or tmux', () => {
    const ran = run([...ORIGIN, '--dry-run'])
    expect(ran.status).toBe(0)
    const install = ran.out.split('\n').find((line) => line.includes('install --global'))
    for (const way of Object.values(signInsOf())) {
      const pkg = way.program.install?.npm
      expect(pkg, way.program.command).toBeDefined()
      // A version pinned in the script, and that pin in the plan said and the npm line run.
      const pin = new RegExp(`='(${pkg}@\\d+\\.\\d+\\.\\d+)'$`, 'm').exec(text)?.[1]
      expect(pin, `${pkg} is pinned`).toBeDefined()
      expect(ran.out).toContain(`${pin}`)
      expect(install).toContain(` ${pin} `)
    }
    // Pi Durable comes with tade-sh: no harness of its own beside it, and no tmux to hold lanes.
    expect(text).not.toContain('pi-coding-agent')
    expect(text).not.toMatch(/\btmux\b/)
    expect(ran.out).not.toMatch(/\btmux\b|pi-coding-agent/)
  })

  // So the server updates itself with its install's own npm line, with no root
  // (`self-update.ts`): its Node, and what npm put in it, is its own user's —
  // after the user exists, and never anything outside its own folder.
  it('gives the server’s user its own Node, so it updates itself without root', () => {
    const ran = run([...ORIGIN, '--dry-run'])
    expect(ran.status).toBe(0)
    const lines = ran.out.split('\n')
    const owned = lines.indexOf('+ chown -R tade-server:tade-server /opt/tade-server/node')
    expect(owned).toBeGreaterThan(-1)
    expect(owned).toBeGreaterThan(lines.findIndex((line) => line.includes('install --global')))
    expect(lines.filter((line) => line.startsWith('+ chown -R'))).toHaveLength(1)
  })
})
