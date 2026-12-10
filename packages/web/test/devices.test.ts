import { mkdtemp, readFile, stat, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { countReads } from '../../../test/fixtures/reads.ts'
import {
  appendDevice,
  DEVICES_FILE,
  devicesIn,
  devicesPath,
  disconnectedSaid,
  readDevices,
  revokeAll,
  writeDevices,
} from '../src/devices.ts'
import { mintOwner } from '../src/owner.ts'
import { mint, SESSION_MS } from '../src/sessions.ts'
import { DEVICES_AND_AGENTS, DEVICES_SEEN_BY_AGENTS } from '../src/surface.ts'

const NOW = Date.parse('2026-10-08T12:00:00Z')
const HOUR = 3_600_000
const homes: string[] = []

async function home(): Promise<string> {
  const made = await mkdtemp(join(tmpdir(), 'tade-devices-'))
  homes.push(made)
  return made
}

afterEach(() => {
  homes.length = 0
})

function pairedLine(over: Record<string, unknown> = {}): Record<string, unknown> {
  const minted = mint()
  return {
    kind: 'paired',
    device: minted.device,
    at: new Date(NOW).toISOString(),
    label: 'iPhone',
    digest: minted.digest,
    host: '192.168.1.10:7654',
    csrf: minted.csrf,
    until: new Date(NOW + SESSION_MS).toISOString(),
    from: '192.168.1.42',
    ...over,
  }
}

describe('the file', () => {
  it('is under the home and never inside a project', async () => {
    const at = await home()
    expect(devicesPath(at)).toBe(join(at, DEVICES_FILE))
    expect(devicesPath(at)).not.toContain('.tade/projects')
  })

  it('is 0600 from the moment it exists', async () => {
    const at = await home()
    await appendDevice(at, pairedLine() as never)
    const mode = (await stat(devicesPath(at))).mode & 0o777
    // Created with the mode rather than created and then narrowed: the gap
    // between the two is a window in which the digests are world-readable.
    expect(mode.toString(8)).toBe('600')
  })

  it('narrows the mode again on every write, not only at creation', async () => {
    const at = await home()
    await appendDevice(at, pairedLine() as never)
    await writeFile(devicesPath(at), await readFile(devicesPath(at)), { mode: 0o644 })
    await appendDevice(at, pairedLine() as never)
    expect(((await stat(devicesPath(at))).mode & 0o777).toString(8)).toBe('600')
  })

  it('is no devices at all where there is no file', async () => {
    expect(await readDevices(await home())).toEqual({ devices: [], skipped: 0, pending: [] })
  })

  it('appends rather than rewriting, so the file is the record', async () => {
    const at = await home()
    const one = pairedLine()
    await appendDevice(at, one as never)
    await appendDevice(at, {
      kind: 'revoked',
      device: one.device as string,
      at: new Date(NOW + 1).toISOString(),
      why: 'signed out',
    })
    const lines = (await readFile(devicesPath(at), 'utf8')).trim().split('\n')
    expect(lines).toHaveLength(2)
    expect(JSON.parse(lines[0] ?? '{}').kind).toBe('paired')
  })
})

describe('the fold', () => {
  it('reads a paired device', () => {
    const { devices, skipped } = devicesIn(`${JSON.stringify(pairedLine())}\n`)
    expect(skipped).toBe(0)
    expect(devices).toHaveLength(1)
    expect(devices[0]?.label).toBe('iPhone')
    expect(devices[0]?.revoked).toBeNull()
  })

  it('skips a bad line rather than throwing it over', () => {
    // A file one truncated write has damaged must still be the list of your
    // other devices. The alternative is a window that will not open because
    // of a half-written line about a phone somebody sold.
    const text = [
      JSON.stringify(pairedLine()),
      'not json at all',
      '{"kind":"paired"}',
      '{"kind":"nothing-of-the-sort","device":"0011223344556677"}',
      // A row of another kind: a machine credential is not a device, and the
      // strict schema is what keeps this file holding one kind of thing.
      '{"kind":"paired","device":"0011223344556677","token":"sk-live-whatever"}',
      '',
      JSON.stringify(pairedLine()),
    ].join('\n')
    const { devices, skipped } = devicesIn(text)
    expect(devices).toHaveLength(2)
    expect(skipped).toBe(4)
  })

  it('refuses a device id that is not one, so nothing builds a path from it', () => {
    for (const device of ['../../etc/passwd', '', 'NOTHEX0123456789', 'a'.repeat(17)]) {
      const { devices, skipped } = devicesIn(`${JSON.stringify(pairedLine({ device }))}\n`)
      expect(devices, device).toHaveLength(0)
      expect(skipped, device).toBe(1)
    }
  })

  it('bounds a label, which is text a phone claimed', () => {
    const { skipped } = devicesIn(`${JSON.stringify(pairedLine({ label: 'x'.repeat(121) }))}\n`)
    expect(skipped).toBe(1)
  })

  it('ends a device on a revoked line, and says why', () => {
    const one = pairedLine()
    const text = [
      JSON.stringify(one),
      JSON.stringify({
        kind: 'revoked',
        device: one.device,
        at: new Date(NOW + 1).toISOString(),
        why: 'revoked at the machine',
      }),
    ].join('\n')
    expect(devicesIn(text).devices[0]?.revoked).toBe('revoked at the machine')
  })

  it('moves an expiry on a renewed line, and nothing else', () => {
    const one = pairedLine()
    const later = new Date(NOW + SESSION_MS * 2).toISOString()
    const text = [
      JSON.stringify(one),
      JSON.stringify({
        kind: 'renewed',
        device: one.device,
        at: new Date(NOW + 1).toISOString(),
        until: later,
      }),
    ].join('\n')
    const found = devicesIn(text).devices[0]
    expect(found?.until).toBe(Date.parse(later))
    expect(found?.digest).toBe(one.digest)
    expect(found?.revoked).toBeNull()
  })

  it('renames a device on a named line, in a label’s grammar, and nothing else', () => {
    const one = pairedLine({ label: 'LAPTOP-A1B2C3' })
    const named = { kind: 'named', device: one.device, at: new Date(NOW + 1).toISOString() }
    const text = [JSON.stringify(one), JSON.stringify({ ...named, label: 'laptop' })].join('\n')
    const found = devicesIn(text).devices[0]
    expect(found?.label).toBe('laptop')
    expect(found?.digest).toBe(one.digest)
    expect(found?.until).toBe(Date.parse(String(one.until)))
    // A name that is not a label's is skipped, and the device keeps the one it had.
    for (const label of ['', 'x'.repeat(61), 'mac\u202e', '<b>mac</b>', 'a/b']) {
      const read = devicesIn([JSON.stringify(one), JSON.stringify({ ...named, label })].join('\n'))
      expect(read.skipped, label).toBe(1)
      expect(read.devices[0]?.label).toBe('LAPTOP-A1B2C3')
    }
  })

  it('reads a name a machine gave itself, from when machines linked to each other', async () => {
    const dir = await home()
    const one = pairedLine({ label: 'LAPTOP-A1B2C3' })
    await writeDevices(dir, [one as never])
    const [device] = (await readDevices(dir)).devices
    if (device === undefined) throw new Error('no device')
    // As a machine's word that it was up once wrote it.
    const named = {
      kind: 'named',
      device: device.id,
      at: new Date(NOW).toISOString(),
      label: 'laptop',
    }
    await appendDevice(dir, named as never)
    const [renamed] = (await readDevices(dir)).devices
    expect(renamed?.label).toBe('laptop')
    const lines = (await readFile(devicesPath(dir), 'utf8')).trim().split('\n')
    expect(lines).toHaveLength(2)
    // Pairing again is a new label, whatever the device called itself since.
    await appendDevice(dir, { ...one, label: 'studio' } as never)
    expect((await readDevices(dir)).devices[0]?.label).toBe('studio')
  })

  it('ignores a revoked line for a device nothing introduced', () => {
    // It parsed and says something true; there is just nothing to disconnect.
    // Not a skip, and not a device.
    const text = JSON.stringify({
      kind: 'revoked',
      device: '0011223344556677',
      at: new Date(NOW).toISOString(),
      why: 'signed out',
    })
    expect(devicesIn(text)).toEqual({ devices: [], skipped: 0, pending: [] })
  })

  it('lets pairing the same phone again replace the old credential', () => {
    const first = pairedLine()
    const second = pairedLine({ device: first.device, label: 'iPhone again' })
    const { devices } = devicesIn(`${JSON.stringify(first)}\n${JSON.stringify(second)}\n`)
    expect(devices).toHaveLength(1)
    expect(devices[0]?.label).toBe('iPhone again')
    // The old secret is then unusable, which is the whole point of replacing
    // rather than keeping two rows for one phone.
    expect(devices[0]?.digest).not.toBe(first.digest)
  })
})

describe('a line a newer Tade wrote', () => {
  // A window keeps the code it opened with for days, while `tade web revoke`
  // runs what is installed now. A line that gives nothing reads past a key it
  // does not know; one that gives something does not, because the key may be
  // a newer Tade narrowing what it gives.
  const at = (ms: number) => new Date(NOW + ms).toISOString()
  const fold = (...lines: unknown[]) =>
    devicesIn(lines.map((line) => `${JSON.stringify(line)}\n`).join(''))
  const newer = { reason: 'lost on a train' }

  it('is read where it takes away or renames, its known keys kept', () => {
    const one = pairedLine()
    const two = pairedLine()
    const code = { kind: 'pending', device: '00112233445566cc', at: at(0), until: at(HOUR) }
    const read = fold(
      one,
      two,
      { ...code, digest: 'c'.repeat(64), host: 'tade.example.com', label: '' },
      { kind: 'revoked', device: one.device, at: at(1), why: 'revoked at the machine', ...newer },
      { kind: 'named', device: two.device, at: at(2), label: 'laptop', ...newer },
      { kind: 'claimed', device: code.device, at: at(3), from: '10.0.0.2', ...newer },
    )
    expect(read.skipped).toBe(0)
    expect(read.devices.find((d) => d.id === one.device)?.revoked).toBe('revoked at the machine')
    expect(read.devices.find((d) => d.id === two.device)?.label).toBe('laptop')
    expect(read.pending).toEqual([])
  })

  it('ends a device whose revoke gives a reason this Tade does not know', () => {
    // Skipping it would leave the device live in an older window.
    const one = pairedLine()
    const read = fold(one, {
      kind: 'revoked',
      device: one.device,
      at: at(1),
      why: 'lost on a train',
    })
    expect(read.skipped).toBe(0)
    expect(read.devices[0]?.revoked).toBe('lost on a train')
  })

  it('is still skipped where a key it needs is missing or of the wrong type', () => {
    const one = pairedLine()
    const revoked = { kind: 'revoked', device: one.device, at: at(1), ...newer }
    for (const bad of [
      revoked,
      { ...revoked, why: 7 },
      { ...revoked, why: '' },
      { ...revoked, why: 'x'.repeat(121) },
      { kind: 'named', device: one.device, at: at(1), ...newer },
      { kind: 'claimed', device: one.device, at: at(1), from: 7, ...newer },
    ]) {
      const read = fold(one, bad)
      expect(read.skipped, JSON.stringify(bad)).toBe(1)
      expect(read.devices[0]?.revoked).toBeNull()
      expect(read.devices[0]?.label).toBe('iPhone')
    }
  })

  it('is skipped where it gives a session, a code, an expiry or a passkey', () => {
    const one = pairedLine()
    const passkey = {
      kind: 'passkey',
      device: one.device,
      at: at(1),
      id: 'a'.repeat(43),
      key: 'b'.repeat(120),
      alg: -7,
      counter: 0,
      synced: true,
      transports: ['internal'],
    }
    for (const giving of [
      { kind: 'renewed', device: one.device, at: at(1), until: at(HOUR * 48), ...newer },
      { ...passkey, ...newer },
      { kind: 'proved', device: one.device, at: at(2), counter: 1, ...newer },
      {
        kind: 'pending',
        device: '00112233445566cc',
        at: at(0),
        until: at(HOUR),
        digest: 'c'.repeat(64),
        host: 'tade.example.com',
        label: '',
        ...newer,
      },
    ]) {
      const read = fold(one, giving)
      expect(read.skipped, giving.kind).toBe(1)
      expect(read.devices[0]?.until).toBe(Date.parse(String(one.until)))
      expect(read.devices[0]?.passkey).toBeNull()
      expect(read.pending).toEqual([])
    }
    expect(fold(pairedLine(newer)).skipped).toBe(1)
  })
})

describe('a passkey, in the file', () => {
  const at = (ms: number) => new Date(NOW + ms).toISOString()
  const passkeyLine = (device: string, over: Record<string, unknown> = {}) => ({
    kind: 'passkey',
    device,
    at: at(60_000),
    id: 'a'.repeat(43),
    key: 'b'.repeat(120),
    alg: -7,
    counter: 0,
    synced: true,
    transports: ['internal'],
    ...over,
  })
  const fold = (...lines: unknown[]) =>
    devicesIn(lines.map((line) => `${JSON.stringify(line)}\n`).join(''))

  it('is no passkey for a device that made none', () => {
    expect(fold(pairedLine()).devices[0]?.passkey).toBeNull()
  })

  it('is the one it made, proved at the moment it was made', () => {
    const paired = pairedLine()
    const device = String(paired.device)
    const passkey = fold(paired, passkeyLine(device)).devices[0]?.passkey
    expect(passkey).toMatchObject({ alg: -7, synced: true, counter: 0, transports: ['internal'] })
    expect(passkey?.proved).toBe(NOW + 60_000)
    expect(passkey?.at).toBe(NOW + 60_000)
  })

  it('moves its proof and its counter on a proved line, and nothing else', () => {
    const paired = pairedLine()
    const device = String(paired.device)
    const proved = { kind: 'proved', device, at: at(HOUR), counter: 3 }
    const after = fold(paired, passkeyLine(device), proved).devices[0]?.passkey
    expect(after).toMatchObject({ proved: NOW + HOUR, counter: 3, at: NOW + 60_000 })
  })

  it('proves nothing for a device with no passkey, and makes none for a device nobody paired', () => {
    const paired = pairedLine()
    const device = String(paired.device)
    const lone = fold(paired, { kind: 'proved', device, at: at(HOUR), counter: 0 })
    expect(lone.devices[0]?.passkey).toBeNull()
    expect(lone.skipped).toBe(0)
    const nobody = fold(passkeyLine('ffeeddccbbaa9988'))
    expect(nobody.devices).toEqual([])
    expect(nobody.skipped).toBe(0)
  })

  it('skips a line whose key is not base64url or whose kind of key Tade never asked for', () => {
    const paired = pairedLine()
    const device = String(paired.device)
    expect(fold(paired, passkeyLine(device, { key: 'not base64url!' })).skipped).toBe(1)
    expect(fold(paired, passkeyLine(device, { alg: -35 })).skipped).toBe(1)
    expect(fold(paired, passkeyLine(device, { secret: 'x' })).skipped).toBe(1)
  })

  it('is gone with a device that pairs again, which is a new device with none', () => {
    const paired = pairedLine()
    const device = String(paired.device)
    const again = { ...pairedLine(), device }
    expect(fold(paired, passkeyLine(device), again).devices[0]?.passkey).toBeNull()
  })
})

describe('every paired device is the person’s own', () => {
  it('reads a line with nothing about what it may do as a device that may do everything', () => {
    const { devices, skipped } = devicesIn(`${JSON.stringify(pairedLine())}\n`)
    expect(skipped).toBe(0)
    expect(devices[0]).toMatchObject({ clear: false, owner: false })
  })

  it('reads a device paired in the clear as one that never acts', () => {
    const { devices } = devicesIn(`${JSON.stringify(pairedLine({ clear: true }))}\n`)
    expect(devices[0]?.clear).toBe(true)
  })
})

describe('what an older Tade wrote', () => {
  it('still parses its scopes, projects and grants, words this Tade no longer has included', () => {
    const line = pairedLine({
      scopes: ['read', 'answer', 'steer'],
      projects: ['tade'],
      granted: ['titles', 'everything'],
    })
    const { devices, skipped } = devicesIn(`${JSON.stringify(line)}\n`)
    expect(skipped).toBe(0)
    expect(devices[0]).toMatchObject({ id: line.device, clear: false })
  })

  it('reads a line it cut to reading alone, off this machine, as paired in the clear', () => {
    // That Tade wrote no `clear`: it wrote `read` alone where the origin was
    // not trusted. Read in the direction that takes authority away.
    const lan = devicesIn(`${JSON.stringify(pairedLine({ scopes: ['read'] }))}\n`)
    expect(lan.devices[0]?.clear).toBe(true)
    const here = pairedLine({ scopes: ['read'], host: 'localhost:7654' })
    expect(devicesIn(`${JSON.stringify(here)}\n`).devices[0]?.clear).toBe(false)
  })

  it('parses its allowed and granted lines, and folds them into nothing', () => {
    const one = pairedLine()
    const text = [
      JSON.stringify(one),
      JSON.stringify({ kind: 'allowed', device: one.device, at: 'x', scopes: ['read'] }),
      JSON.stringify({ kind: 'granted', device: one.device, at: 'x', granted: [] }),
    ].join('\n')
    const { devices, skipped } = devicesIn(text)
    expect(skipped).toBe(0)
    expect(devices[0]).toMatchObject({ clear: false, digest: one.digest, revoked: null })
  })
})

describe('disconnect everything', () => {
  it('revokes every live device, and needs no network', async () => {
    const at = await home()
    const a = pairedLine()
    const b = pairedLine()
    await writeDevices(at, [a, b] as never)
    const { gone, kept } = await revokeAll(at, new Date(NOW + 1))
    expect(gone.sort()).toEqual([a.device, b.device].sort())
    expect(kept).toBe(0)
    const after = await readDevices(at)
    expect(after.devices.every((one) => one.revoked === 'everything disconnected')).toBe(true)
  })

  it('leaves the file there, and revokes nothing twice', async () => {
    const at = await home()
    await writeDevices(at, [pairedLine()] as never)
    await revokeAll(at, new Date(NOW + 1))
    expect(await revokeAll(at, new Date(NOW + 2))).toEqual({ gone: [], kept: 0 })
    expect((await readFile(devicesPath(at), 'utf8')).trim().split('\n')).toHaveLength(2)
  })

  it('leaves a linked machine paired, and says how many it disconnected and that links stay', async () => {
    // Pressed on ipax, it once revoked the laptop's link too: `tade remote add`
    // pairs a machine as an owner device (`mintOwner`), and Disconnect
    // everything is about phones and browsers away from here, never about
    // another of the person's machines driving this one.
    const at = await home()
    const phone = pairedLine()
    const browser = pairedLine({ label: 'Firefox' })
    await writeDevices(at, [phone, browser] as never)
    const link = await mintOwner(at, { port: 7654, label: 'laptop', from: '' }, NOW)
    const done = await revokeAll(at, new Date(NOW + 1))
    expect(done.gone.sort()).toEqual([phone.device, browser.device].sort())
    expect(done.kept).toBe(1)
    const after = await readDevices(at)
    const linked = after.devices.find((one) => one.id === link.device)
    expect(linked).toMatchObject({ owner: true, revoked: null, label: 'laptop' })
    expect(after.devices.filter((one) => !one.owner).map((one) => one.revoked)).toEqual([
      'everything disconnected',
      'everything disconnected',
    ])
    expect(disconnectedSaid(done)).toBe(
      '2 device(s) disconnected; 1 machine link(s) stay — `tade web revoke <id>` ends one',
    )
    // Pressed again, it has nothing left to end, and says the link is still there.
    const again = await revokeAll(at, new Date(NOW + 2))
    expect(again).toEqual({ gone: [], kept: 1 })
    expect(disconnectedSaid(again)).toMatch(/^no phone or browser was paired; 1 machine link/)
    expect(disconnectedSaid({ gone: [], kept: 0 })).toBe('no device was paired')
  })
})

describe('the sentence nothing in the file can answer', () => {
  it('says an agent could pair itself, and says the way out in the same breath', () => {
    // The same treatment `KEYS_AND_AGENTS` gets in `@tade/core`: the fact, and
    // what stands against it, in one sentence, so no control can quietly say
    // the comfortable half.
    expect(DEVICES_AND_AGENTS).toContain('0600')
    expect(DEVICES_AND_AGENTS).toContain('an agent is not another person')
    expect(DEVICES_AND_AGENTS).toContain('pair')
    expect(DEVICES_AND_AGENTS).toContain('Disconnect everything')
    expect(DEVICES_SEEN_BY_AGENTS).toBe('an agent on this machine could pair itself')
  })

  it('never says the file is one only you can read', () => {
    for (const word of ['only you', 'nobody else', 'cannot be read', 'private to you'])
      expect(DEVICES_AND_AGENTS.toLowerCase()).not.toContain(word)
  })
})

describe('reading it again', () => {
  it('reads an unchanged list not at all, and a revoke as the one line it added', async () => {
    const at = await home()
    const phone = pairedLine()
    await appendDevice(at, phone as never)
    await appendDevice(at, pairedLine({ label: 'iPad' }) as never)
    // Dated back, so the list read is past the racy rule however fast this runs.
    const then = new Date(Date.now() - 60_000)
    await utimes(devicesPath(at), then, then)
    expect((await readDevices(at)).devices).toHaveLength(2)
    const reads = await countReads()
    try {
      expect((await readDevices(at)).devices).toHaveLength(2)
      expect(reads.bytes).toBe(0)
      const revoke = { kind: 'revoked', device: phone.device, at: then.toISOString(), why: 'lost' }
      await appendDevice(at, revoke as never)
      const after = await readDevices(at)
      expect(after.devices.find((one) => one.id === phone.device)?.revoked).toBe('lost')
      expect(reads.bytes).toBeLessThanOrEqual(JSON.stringify(revoke).length + 1 + 2 * 256)
    } finally {
      reads.stop()
    }
  })
})
