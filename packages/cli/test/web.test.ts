import { spawn } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { PUSH_IS_WHILE_OPEN } from '@tade/core'
import {
  appendDevice,
  CONNECT_OFF,
  CONNECT_ON_LAN,
  connectTicketHolds,
  FOR_AN_OLDER_WINDOW,
  localNameHere,
  writeDevices,
} from '@tade/web'
import { lockHome } from '@tade/workbench/lock'
import { beforeEach, describe, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { LINK_IS_THE_ACCESS } from '../src/commands/web.ts'
import { listening } from '../src/web-doors.ts'

const bin = fileURLToPath(new URL('../src/bin.ts', import.meta.url))

// `tade web`, spawned for real.
//
// The two claims only a real invocation can make: that **none of these opens
// the workbench** — every one of them runs with no window and answers, which
// is the rule that questions never need the window — and that `off` is two
// acts rather than one word, because a setting turned back on next week must
// not let every phone that was ever paired straight back in.

describe('tade web', () => {
  let home: string
  let env: Record<string, string>

  interface Result {
    code: number | null
    stdout: string
    stderr: string
  }

  const tade = (...args: string[]): Promise<Result> =>
    new Promise((resolve) => {
      const child = spawn(process.execPath, [bin, ...args], { env: { ...process.env, ...env } })
      let stdout = ''
      let stderr = ''
      child.stdout.setEncoding('utf8')
      child.stderr.setEncoding('utf8')
      child.stdout.on('data', (d: string) => {
        stdout += d
      })
      child.stderr.on('data', (d: string) => {
        stderr += d
      })
      child.on('exit', (code) => resolve({ code, stdout: stdout.trim(), stderr: stderr.trim() }))
    })

  const config = (): string => {
    try {
      return readFileSync(join(home, 'config.yaml'), 'utf8')
    } catch {
      return ''
    }
  }

  const paired = async (over: { device: string; label: string }) =>
    writeDevices(home, [
      {
        kind: 'paired',
        device: over.device,
        at: new Date(Date.now() - 2 * 86_400_000).toISOString(),
        label: over.label,
        digest: 'a'.repeat(64),
        host: '127.0.0.1:7654',
        csrf: 'x'.repeat(43),
        until: new Date(Date.now() + 86_400_000).toISOString(),
        from: '192.168.1.42',
      },
    ])

  beforeEach(() => {
    home = tmp('tade-cli-web-')
    // Not this machine's Tailscale: where it serves the away view, its name
    // would take every pairing link and close the `.local` door asked about.
    env = { TADE_HOME: home, TADE_NO_GH: '1', TADE_NO_TAILNET: '1', HOME: home }
  })

  it('is off before anybody turns it on, and says what would turn it on', async () => {
    const said = await tade('web')
    expect(said.code).toBe(0)
    expect(said.stdout).toContain('off — nothing is listening')
    expect(said.stdout).toContain('tade web on')
  })

  it('says the away view dies with the window, rather than papering over it', async () => {
    await tade('web', 'on')
    const said = await tade('web', 'status')
    // The honest half: the setting says yes and nothing is listening, because
    // there is no window. A phone that taps its bookmark now gets the
    // browser's own error, which it cannot tell from a sleeping laptop.
    expect(said.stdout).toContain('no window is open')
    expect(said.stdout).toContain('dies with it')
  })

  it('turns on, on this machine alone, and says when it takes effect', async () => {
    // The home network's door turned off: what is left is this machine alone.
    writeFileSync(join(home, 'config.yaml'), 'surfaces:\n  web:\n    network: false\n')
    const said = await tade('web', 'on')
    expect(said.code).toBe(0)
    expect(said.stdout).toContain('on this machine alone')
    expect(said.stdout).toContain('takes effect the next time Tade starts')
    expect(config()).toContain('enabled: true')
    // **`--lan` is a second act and was not asked for**, so it did not happen.
    expect(said.stdout).not.toContain('same wifi')
  })

  it('says a public name is the internet through Caddy, first among where a phone goes', async () => {
    writeFileSync(
      join(home, 'config.yaml'),
      'surfaces:\n  web:\n    enabled: true\n    network: false\n    public: tade.example.com\n',
    )
    const said = await tade('web', 'status')
    const lines = said.stdout.split('\n')
    expect(lines.indexOf('https://tade.example.com/')).toBeLessThan(
      lines.indexOf('http://localhost:7654/'),
    )
    // Not "alone": Caddy's listener is a second one, on the internet.
    expect(lines[0]).toBe('on, on this machine and on the internet as tade.example.com')
    expect(said.stdout).not.toContain('alone')
    expect(said.stdout).toContain('tade.example.com comes in through Caddy at /run/tade/away.sock')
    const json = JSON.parse((await tade('web', 'status', '--json')).stdout) as {
      publicName: string
    }
    expect(json.publicName).toBe('tade.example.com')
  })

  it('says a public name is where a device installs it, rather than how to get an https name', async () => {
    writeFileSync(
      join(home, 'config.yaml'),
      'surfaces:\n  web:\n    enabled: true\n    public: tade.example.com\n    install: true\n',
    )
    const said = await tade('web', 'status')
    expect(said.stdout).toContain('https://tade.example.com/ is a secure origin')
    // It already has the https name `tailscale serve` would be the way to.
    expect(said.stdout).not.toContain('tailscale serve')
  })

  it('says where it is installed from without a public name', async () => {
    writeFileSync(
      join(home, 'config.yaml'),
      'surfaces:\n  web:\n    enabled: true\n    network: false\n    install: true\n',
    )
    const said = await tade('web', 'status')
    expect(said.stdout).toContain('on, on this machine alone')
    expect(said.stdout).toContain('tailscale serve')
  })

  it('turns on where a public name is set, and does not call it alone', async () => {
    writeFileSync(
      join(home, 'config.yaml'),
      'surfaces:\n  web:\n    network: false\n    public: tade.example.com\n',
    )
    const said = await tade('web', 'on')
    expect(said.stdout.split('\n')[0]).toBe(
      'on, on this machine and on the internet as tade.example.com',
    )
  })

  it('turns on by default on the home network’s https name too, and never calls that alone', async () => {
    const said = await tade('web', 'on')
    expect(said.code).toBe(0)
    // The same name the window's listener asks for: on a machine with none a
    // certificate can carry, there is no door and "alone" is the truth.
    const name = await localNameHere()
    if (name === null) {
      expect(said.stdout.split('\n')[0]).toBe('on, on this machine alone')
      return
    }
    expect(said.stdout.split('\n')[0]).toBe(
      `on, on this machine and on your home network over https as ${name}`,
    )
    expect(said.stdout).not.toContain('alone')
    const status = await tade('web', 'status')
    const lines = status.stdout.split('\n')
    expect(lines).toContain(`https://${name}:7655/`)
    expect(lines).toContain(`first time on a phone? Trust this machine: http://${name}:7655/ca`)
    const json = JSON.parse((await tade('web', 'status', '--json')).stdout) as {
      network: { name: string; port: number; url: string; ca: string } | null
      urls: string[]
    }
    expect(json.network).toEqual({
      name,
      port: 7655,
      url: `https://${name}:7655/`,
      ca: `http://${name}:7655/ca`,
    })
    expect(json.urls).toEqual([`https://${name}:7655/`, 'http://localhost:7654/'])
  })

  it('names every door it listens at, and says alone only where there is one', () => {
    const network = {
      name: 'studio.local',
      port: 7655,
      url: 'https://studio.local:7655/',
      ca: 'http://studio.local:7655/ca',
    }
    const at = (over: Partial<Parameters<typeof listening>[0]>) =>
      listening({ bind: 'loopback', publicName: null, network: null, ...over })
    expect(at({})).toBe('on, on this machine alone')
    expect(at({ network })).toBe(
      'on, on this machine and on your home network over https as studio.local',
    )
    expect(at({ publicName: 'tade.example.com' })).toBe(
      'on, on this machine and on the internet as tade.example.com',
    )
    expect(at({ network, publicName: 'tade.example.com' })).toBe(
      'on, on this machine, on your home network over https as studio.local and on the internet as tade.example.com',
    )
    expect(at({ bind: 'lan' })).toBe('on, listening on the network')
    expect(at({ bind: 'lan', network })).toBe(
      'on, listening on the network and on your home network over https as studio.local',
    )
  })

  it('says what a LAN bind means on the act that turns one on', async () => {
    const said = await tade('web', 'on', '--lan')
    expect(said.stdout).toContain('listening on the network')
    expect(said.stdout).toContain('plain HTTP')
    expect(said.stdout).toContain('same wifi')
    // And the way out, in the same breath: a warning with nothing to do about
    // it is one people learn to scroll past.
    expect(said.stdout).toContain('tailscale serve')
  })

  it('off is two acts: the setting, and every credential', async () => {
    await tade('web', 'on')
    await paired({ device: '00112233445566aa', label: 'iPhone' })
    const said = await tade('web', 'off')
    expect(said.stdout).toContain('off')
    expect(said.stdout).toContain('1 device(s) disconnected')
    expect(config()).toContain('enabled: false')
    const after = await tade('web', 'devices')
    expect(after.stdout).toBe('no device is paired')
  })

  it('lists devices with what each is, and says an agent could add one', async () => {
    await paired({ device: '00112233445566aa', label: 'iPhone' })
    const said = await tade('web', 'devices')
    expect(said.stdout).toContain('iPhone')
    expect(said.stdout).toContain('00112233445566aa')
    // Every paired device is the person's own: what it is, never what it may read.
    expect(said.stdout).toContain('phone')
    expect(said.stdout).not.toContain('names and counts')
    expect(said.stdout).toContain('2d ago')
    // Said where somebody is reading the list, because the list is the
    // mitigation: an agent on this machine can append a line to that file.
    expect(said.stdout).toContain('an agent is not another person')
    expect(said.stdout).toContain('Disconnect everything')
  })

  it('says when a device last used its passkey, and nothing of the key', async () => {
    await paired({ device: '00112233445566aa', label: 'iPhone' })
    const key = 'k'.repeat(120)
    await appendDevice(home, {
      kind: 'passkey',
      device: '00112233445566aa',
      at: new Date(Date.now() - 3 * 3_600_000).toISOString(),
      id: 'c'.repeat(43),
      key,
      alg: -7,
      counter: 0,
      synced: true,
      transports: ['internal'],
    })
    expect((await tade('web', 'devices')).stdout).toContain('passkey, used 3h ago')
    const json = (await tade('web', 'devices', '--json')).stdout
    const listed = JSON.parse(json) as { passkey: { synced: boolean } | null }[]
    expect(listed[0]?.passkey?.synced).toBe(true)
    expect(json).not.toContain(key)
    expect(json).not.toContain('c'.repeat(43))
  })

  it('answers --json with the same facts the lines are made of', async () => {
    await tade('web', 'on')
    await paired({ device: '00112233445566aa', label: 'iPhone' })
    const said = await tade('web', 'status', '--json')
    const got = JSON.parse(said.stdout) as Record<string, unknown>
    expect(got.enabled).toBe(true)
    expect(got.bind).toBe('loopback')
    expect(got.port).toBe(7654)
    expect(got.windowOpen).toBe(false)
    expect(got.devices).toHaveLength(1)
  })

  it('revokes one device by its id, with no network and no window', async () => {
    await paired({ device: '00112233445566aa', label: 'iPhone' })
    const said = await tade('web', 'revoke', '00112233445566aa')
    expect(said.code).toBe(0)
    expect(said.stdout).toContain('iPhone disconnected')
    expect((await tade('web', 'devices')).stdout).toBe('no device is paired')
  })

  it('says the list could not be read, and never that nobody is paired', async () => {
    await tade('web', 'on')
    mkdirSync(join(home, 'web-devices.jsonl'))
    const asked = [
      ['devices'],
      ['devices', '--json'],
      ['revoke', '00112233445566aa'],
      ['revoke', '--all'],
      ['pair'],
    ]
    for (const args of asked) {
      const got = await tade('web', ...args)
      expect(got.code, args.join(' ')).not.toBe(0)
      expect(got.stderr, args.join(' ')).toContain('the paired-device list could not be read')
      expect(got.stdout, args.join(' ')).toBe('')
    }
    const status = await tade('web', 'status')
    expect(status.stdout).toContain('cannot say which devices are paired')
    expect(status.stdout).not.toContain('no device is paired')
    const json = JSON.parse((await tade('web', 'status', '--json')).stdout)
    expect(json).toMatchObject({ devices: null, codes: null })
    expect(json.unread).toContain('could not be read')
    // Off still turns it off, and says nobody was disconnected.
    const off = await tade('web', 'off')
    expect(off.code).not.toBe(0)
    expect(off.stdout).toContain('off')
    expect(off.stdout).not.toContain('no device was paired')
    expect(off.stderr).toContain('no device was disconnected')
    expect(config()).toContain('enabled: false')
    // Nine real spawns: no budget of its own, which went red at sixty seconds
    // on a loaded laptop; `vitest.config.ts`'s three minutes say stuck.
  })

  it('refuses a device it has never heard of, rather than writing a line about it', async () => {
    const said = await tade('web', 'revoke', 'ffffffffffffffff')
    expect(said.code).toBe(2)
    expect(said.stderr).toContain('no paired device')
  })

  it('asks which device, rather than guessing, when none is named', async () => {
    const said = await tade('web', 'revoke')
    expect(said.code).toBe(2)
    expect(said.stderr).toContain('--all')
  })

  describe('pair, from a shell on this machine', () => {
    // On a box with no screen the shell is the machine, so `pair` writes a
    // code itself. It needs no window to write, and says nothing answers until
    // one is.

    const lines = async (): Promise<Record<string, unknown>[]> =>
      readFileSync(join(home, 'web-devices.jsonl'), 'utf8')
        .trim()
        .split('\n')
        .map((line) => JSON.parse(line) as Record<string, unknown>)

    it('refuses while the away view is off, because nothing would ever claim it', async () => {
      const said = await tade('web', 'pair')
      expect(said.code).toBe(1)
      expect(said.stderr).toContain('tade web on')
    })

    it('writes a code to the home network’s https name where it is on, which a phone follows', async () => {
      await tade('web', 'on')
      const said = await tade('web', 'pair')
      expect(said.code).toBe(0)
      const name = await localNameHere()
      if (name === null) return
      expect(said.stdout).toContain(`https://${name}:7655/pair#t=`)
      expect(said.stdout).toContain('█')
      const written = await lines()
      expect(written[0]).toMatchObject({ kind: 'pending', host: `${name}:7655` })
    })

    it('writes a code with no window, and says nothing answers until one is open', async () => {
      // On this machine alone: the home network turned off.
      writeFileSync(
        join(home, 'config.yaml'),
        'surfaces:\n  web:\n    enabled: true\n    network: false\n',
      )
      const said = await tade('web', 'pair')
      expect(said.code).toBe(0)
      const link = /http:\/\/localhost:7654\/pair#t=([A-Za-z0-9_-]{27})/.exec(said.stdout)
      expect(link).not.toBeNull()
      // A link to `localhost` is for this machine or an SSH forward: no QR a
      // phone would follow to its own nothing.
      expect(said.stdout).not.toContain('█')
      expect(said.stdout).toContain('ssh -L 7654:localhost:7654')
      expect(said.stderr).toContain('no window is open')
      const written = await lines()
      expect(written).toHaveLength(1)
      expect(written[0]).toMatchObject({ kind: 'pending', host: 'localhost:7654' })
      // The digest, never the secret.
      expect(JSON.stringify(written)).not.toContain(link?.[1] ?? '?')
    })

    it('draws the code where a phone could follow it, and answers --json', async () => {
      writeFileSync(
        join(home, 'config.yaml'),
        'surfaces:\n  web:\n    enabled: true\n    public: tade.example.com\n',
      )
      const drawn = await tade('web', 'pair', '--label', 'my phone')
      expect(drawn.code).toBe(0)
      expect(drawn.stdout).toContain('█')
      expect(drawn.stdout).toContain('https://tade.example.com/pair#t=')
      // Full access by default, and the link is that access: nobody is asked at the claim.
      expect(drawn.stdout).toContain('full access')
      expect(drawn.stdout).toContain(LINK_IS_THE_ACCESS)
      const full = await tade('web', 'pair', '--json')
      expect((JSON.parse(full.stdout) as Record<string, unknown>).access).toBe('full')
      // Every paired device is the person's own: there is no narrower code.
      expect((await tade('web', 'pair', '--read-only')).code).not.toBe(0)
      const json = await tade('web', 'pair', '--json')
      const got = JSON.parse(json.stdout) as Record<string, unknown>
      expect(got.access).toBe('full')
      expect(got.host).toBe('tade.example.com')
      expect(String(got.url)).toMatch(/^https:\/\/tade\.example\.com\/pair#t=/)
      expect(got.answering).toBe(false)
      // A second code takes the first back: only the one just printed is
      // claimable, as the window's panel has it.
      const written = await lines()
      expect(written.map((line) => line.kind)).toEqual([
        'pending',
        'revoked',
        'pending',
        'revoked',
        'pending',
      ])
      expect(written[0]).toMatchObject({ label: 'my phone' })
      // Every device is the person's own, so nothing here reads what a code may
      // have — but a window opened by older code keeps its strict schema, which
      // requires `scopes`, `projects` and `granted`, and would skip a line
      // without them and refuse the code (TADE-Y). So the shell writes that
      // window's own default words on purpose (older-window.test.ts).
      expect(written[4]).toMatchObject({
        host: 'tade.example.com',
        scopes: FOR_AN_OLDER_WINDOW.scopes,
        projects: null,
        granted: FOR_AN_OLDER_WINDOW.granted,
      })
      const devices = await tade('web', 'devices')
      expect(devices.stdout).toContain(`a code from the terminal  ${String(got.device)}  unclaimed`)
      const status = JSON.parse((await tade('web', 'status', '--json')).stdout) as {
        codes: unknown[]
      }
      expect(status.codes).toHaveLength(1)
      // And `revoke` takes it back by the id it printed, with no window.
      const revoked = await tade('web', 'revoke', String(got.device))
      expect(revoked.code).toBe(0)
      expect(revoked.stdout).toContain('can no longer be used')
      expect((await tade('web', 'devices')).stdout).toBe('no device is paired')
    })

    it('mints no machine link any more, and lists an old one as doing nothing', async () => {
      await tade('web', 'on')
      expect((await tade('web', 'pair', '--owner')).code).not.toBe(0)
      await writeDevices(home, [
        {
          kind: 'paired',
          device: '00112233445566aa',
          at: new Date().toISOString(),
          label: 'mac',
          digest: 'a'.repeat(64),
          host: 'localhost:7654',
          csrf: 'x'.repeat(43),
          until: new Date(Date.now() + 86_400_000).toISOString(),
          from: '203.0.113.9',
          owner: true,
        },
      ])
      const devices = await tade('web', 'devices')
      expect(devices.stdout).toContain('an old machine link, which does nothing now')
      const listed = JSON.parse((await tade('web', 'devices', '--json')).stdout) as {
        owner: boolean
      }[]
      expect(listed[0]?.owner).toBe(true)
    })
  })

  it('says it could not read the config rather than printing the defaults as answers', async () => {
    // A broken file is not a reason to refuse to answer — the device list is
    // still readable and `revoke` still works — but "off" read off a file
    // nothing could parse is a guess, and somebody whose config is broken
    // would otherwise be told the away view is off while a window serves it.
    writeFileSync(join(home, 'config.yaml'), 'surfaces:\n  web:\n    port: "not a port"\n')
    const said = await tade('web', 'status')
    expect(said.code).toBe(0)
    expect(said.stdout).toContain('could not be read')
    expect(said.stdout).toContain('cannot say what is set')
    expect(said.stdout).toContain('tade config --check')
    const json = JSON.parse((await tade('web', 'status', '--json')).stdout) as { read: boolean }
    expect(json.read).toBe(false)
  })

  it('says it read the config when it could', async () => {
    await tade('web', 'on')
    const json = JSON.parse((await tade('web', 'status', '--json')).stdout) as { read: boolean }
    expect(json.read).toBe(true)
    expect((await tade('web', 'status')).stdout).not.toContain('could not be read')
  })

  it('says what notifications need of a phone, where they are turned on', async () => {
    // **The half this command can see, and the half it cannot.** The machine
    // being willing is a setting; the permission is on a phone and nothing
    // here can press it or read it back — so somebody who turned it on and
    // heard nothing has to be told which of the two this answer is about.
    writeFileSync(
      join(home, 'config.yaml'),
      'surfaces:\n  web:\n    enabled: true\n    install: true\n    push: true\n',
    )
    const said = await tade('web', 'status')
    expect(said.code).toBe(0)
    expect(said.stdout).toContain('told when work wants you')
    expect(said.stdout).toContain('allow notifications')
    expect(said.stdout).toContain('home screen')
    // And the honest half about the laptop: no background service, nothing
    // caught up.
    expect(said.stdout).toContain('caught up')
    const json = JSON.parse((await tade('web', 'status', '--json')).stdout) as {
      notifies: boolean
    }
    expect(json.notifies).toBe(true)
  })

  it('says nothing about notifications where they are off', async () => {
    // Off by its own key: notifications are on by default now, with the rest.
    const off = 'surfaces:\n  web:\n    enabled: true\n    push: false\n'
    writeFileSync(join(home, 'config.yaml'), off)
    const said = await tade('web', 'status')
    expect(said.stdout).not.toContain('notification')
    const json = JSON.parse((await tade('web', 'status', '--json')).stdout) as {
      notifies: boolean
    }
    expect(json.notifies).toBe(false)
  })

  it('says the window is always open only where a service it can see keeps it so', async () => {
    // Settings says so after PUSH_IS_WHILE_OPEN on a box systemd keeps the
    // window open on. A shell over SSH has no INVOCATION_ID to tell it, so
    // this asks linger and the unit `tade host service` wrote
    // (`keptByServiceHere`) — and with no unit in this home, no machine this
    // runs on may claim it, whatever a window open here says.
    writeFileSync(
      join(home, 'config.yaml'),
      'surfaces:\n  web:\n    enabled: true\n    push: true\n',
    )
    env.XDG_CONFIG_HOME = join(home, '.config')
    const held = await lockHome(home)
    try {
      const json = JSON.parse((await tade('web', 'status', '--json')).stdout) as {
        windowOpen: boolean
        keptBy: string | null
      }
      expect(json).toMatchObject({ windowOpen: true, keptBy: null })
      const said = await tade('web', 'status')
      expect(said.stdout).toContain(PUSH_IS_WHILE_OPEN)
      expect(said.stdout).not.toContain('always open')
    } finally {
      await held.release()
    }
  })

  it('skips a damaged line of the device list rather than throwing it over', async () => {
    await paired({ device: '00112233445566aa', label: 'iPhone' })
    const path = join(home, 'web-devices.jsonl')
    writeFileSync(path, `${readFileSync(path, 'utf8')}{"kind":"pai\n`)
    const said = await tade('web', 'devices')
    expect(said.stdout).toContain('iPhone')
    expect(said.stderr).toContain('could not be read')
  })
})

describe('tade web connect', () => {
  // Where the guided pages that connect a source answer, said from the box
  // itself: the only door they answer on is this machine's own, so a surface
  // that is off or listens on the network gets a reason rather than a link.
  let home: string
  const env = () => ({ ...process.env, TADE_HOME: home, TADE_NO_GH: '1', HOME: home })
  const tade = (...args: string[]) =>
    new Promise<{ code: number | null; stdout: string; stderr: string }>((resolve) => {
      const child = spawn(process.execPath, [bin, 'web', 'connect', ...args], { env: env() })
      let stdout = ''
      let stderr = ''
      child.stdout.setEncoding('utf8')
      child.stderr.setEncoding('utf8')
      child.stdout.on('data', (d: string) => {
        stdout += d
      })
      child.stderr.on('data', (d: string) => {
        stderr += d
      })
      child.on('exit', (code) => resolve({ code, stdout: stdout.trim(), stderr: stderr.trim() }))
    })
  const web = (yaml: string) =>
    writeFileSync(join(home, 'config.yaml'), `surfaces:\n  web:\n${yaml}`)

  beforeEach(() => {
    home = tmp('tade-cli-connect-')
  })

  it('prints this machine’s own address for them, and the forward from anywhere else', async () => {
    web('    enabled: true\n    port: 7711\n    public: tade.example.com\n')
    const said = await tade()
    expect(said.code).toBe(0)
    // Never the public name, where they are the 404 of a path nobody built.
    const [url, how, ...rest] = said.stdout.split('\n')
    // A ticket on it, in the fragment, which every press carries: one held here.
    expect(url).toMatch(/^http:\/\/localhost:7711\/connect#ticket=[A-Za-z0-9_-]{27}$/)
    expect(how).toBe(
      'open it here, or from another machine through `ssh -L 7711:localhost:7711`, within the hour its ticket is good for',
    )
    expect(rest).toEqual([])
    const ticket = url?.split('#ticket=')[1] ?? ''
    expect(await connectTicketHolds(home, ticket, Date.now())).toBe(true)
    expect(said.stdout).not.toContain('tade.example.com')
    expect(said.stderr).toContain('no window is open on this home, so nothing answers')
  })

  it('says nothing answers only where no window is open', async () => {
    web('    enabled: true\n')
    const held = await lockHome(home)
    try {
      const said = await tade('--json')
      expect(said.code).toBe(0)
      expect(JSON.parse(said.stdout)).toEqual({
        url: expect.stringMatching(/^http:\/\/localhost:7654\/connect#ticket=[A-Za-z0-9_-]{27}$/),
        how: 'here, or from another machine through `ssh -L 7654:localhost:7654`',
        answering: true,
      })
      expect(said.stderr).toBe('')
    } finally {
      await held.release()
    }
  })

  it('says why there is no address where the away view is off, and fails', async () => {
    const said = await tade()
    expect(said.code).toBe(1)
    expect(said.stdout).toBe('')
    expect(said.stderr).toBe(CONNECT_OFF)
    const json = await tade('--json')
    expect(json.code).toBe(1)
    expect(JSON.parse(json.stdout)).toEqual({ url: null, why: CONNECT_OFF, answering: false })
  })

  it('gives no LAN address, where nothing listening is this machine', async () => {
    web('    enabled: true\n    bind: lan\n')
    const said = await tade()
    expect(said.code).toBe(1)
    expect(said.stdout).toBe('')
    expect(said.stderr).toBe(CONNECT_ON_LAN)
  })

  it('says it could not read the config rather than guessing a port', async () => {
    writeFileSync(join(home, 'config.yaml'), 'surfaces: [not, a, map\n')
    const said = await tade()
    expect(said.code).toBe(1)
    expect(said.stdout).toBe('')
    expect(said.stderr).toContain('could not be read, so this cannot say where they answer')
  })
})
