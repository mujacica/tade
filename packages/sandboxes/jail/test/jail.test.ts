import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { endJailed, JailProvider, lineMark, markOf } from '../src/index.ts'

// What the shared suite does not ask: the probe's three ways of saying no, the
// names a box's processes carry, where a box may be read and written from
// here, and the line a program is run with. A fake `jail` stands in where the
// real one is not the point.
const base = mkdtempSync(join(tmpdir(), 'tade-sandboxes-jail-own-'))
afterAll(() => rmSync(base, { recursive: true, force: true }))

/** A `jail` that runs `body` as sh, for a probe or an end that answers as it is told. */
function fakeJail(name: string, body: string): string {
  const at = join(base, name)
  writeFileSync(at, `#!/bin/sh\n${body}\n`)
  chmodSync(at, 0o755)
  return at
}

describe('the probe', () => {
  it('says the jail is not installed where there is none', async () => {
    const said = await new JailProvider({ root: base, jail: join(base, 'no-such-jail') }).probe()
    expect(said).toMatchObject({ ok: false, why: 'not installed' })
  })

  it('says it failed, in its own words, where it answers with an error', async () => {
    const jail = fakeJail('broken', 'echo "cannot start" >&2; exit 3')
    const said = await new JailProvider({ root: base, jail }).probe()
    expect(said).toEqual({
      ok: false,
      why: 'failed',
      reason: `${jail} --version ended 3: cannot start`,
    })
  })

  it('says what it is where it answers', async () => {
    const jail = fakeJail('fine', 'echo "jail 0.2.0 (J2)"')
    expect(await new JailProvider({ root: base, jail }).probe()).toEqual({
      ok: true,
      detail: 'jail 0.2.0 (J2)',
    })
  })
})

describe('names', () => {
  it('mark a box by its id and when it was made', () => {
    expect(markOf('box-1', '2026-12-26T10:00:00.000Z')).toBe(
      `tade.box-1.${Date.parse('2026-12-26T10:00:00.000Z').toString(36)}`,
    )
  })

  it('mark a run by its mark where that is a plain name, and by its hash otherwise', () => {
    expect(lineMark('box-1', 'run-7')).toBe('line.box-1.run-7')
    const hashed = lineMark('box-1', 'a run/with spaces')
    expect(hashed).toMatch(/^line\.[0-9a-f]{40}$/)
    expect(lineMark('box-1', 'a run/with spaces')).toBe(hashed)
    expect(lineMark('box-2', 'a run/with spaces')).not.toBe(hashed)
    expect(lineMark('box-1', 'x'.repeat(80))).toMatch(/^line\.[0-9a-f]{40}$/)
  })
})

describe('ending what a box left', () => {
  it('says so, in the jail’s words, where some could not be ended', async () => {
    const jail = fakeJail('end-fails', 'echo "jail: kill: errno 1" >&2; exit 1')
    await expect(endJailed('tade.box.1', jail)).rejects.toThrow(
      'what the box marked tade.box.1 left running could not all be ended: jail: kill: errno 1',
    )
  })

  it('asks the jail to end that mark, and nothing else', async () => {
    const asked = join(base, 'asked')
    const jail = fakeJail('end-records', `echo "$@" > ${asked}`)
    await endJailed('tade.box.1', jail)
    expect(readFileSync(asked, 'utf8')).toBe('end tade.box.1\n')
  })
})

describe('a box', () => {
  const recorded = join(base, 'line')
  const jail = fakeJail('records', `printf '%s\\n' "$@" > ${recorded}`)
  const root = join(base, 'boxes')

  it('runs every program through jail run, with only its folders and its egress socket', async () => {
    const shared = join(base, 'shared')
    mkdirSync(shared, { recursive: true })
    mkdirSync(join(base, 'way'), { recursive: true })
    const egress = join(base, 'way', 'egress.sock')
    writeFileSync(egress, '')
    const box = await new JailProvider({ root, jail }).create({
      id: 'line',
      task: 'suite/box',
      env: { SAID: 'yes' },
      secrets: { HELD: 'never-on-a-line' },
      egress: { socket: egress },
      shared: [{ path: shared, writable: true }],
    })
    await box.exec(['true'])
    const line = readFileSync(recorded, 'utf8').trim().split('\n')
    expect(line.slice(0, 5)).toEqual(['run', '--net', 'off', '--cwd', box.info.workdir])
    expect(line).toContain(box.info.workdir)
    expect(line).toContain(box.info.user.home)
    expect(line[line.indexOf(realpathSync(shared)) - 1]).toBe('--rw')
    expect(line[line.indexOf('--socket') + 1]).toBe(realpathSync(egress))
    // Variables by name: no value, and no secret, is on the line.
    expect(line).toContain('HELD')
    expect(line).toContain('SAID')
    expect(line.join(' ')).not.toContain('never-on-a-line')
    expect(line.slice(-2)).toEqual(['--', 'true'])
    await box.destroy()
  })

  it('is read and written from here only in its own folders and those shown it', async () => {
    const box = await new JailProvider({ root, jail }).create({
      id: 'owned',
      task: 'suite/box',
      env: {},
      egress: null,
    })
    await box.write('in-work.txt', 'ok')
    expect(new TextDecoder().decode(await box.read('in-work.txt'))).toBe('ok')
    await expect(box.read('/etc/hosts')).rejects.toThrow('/etc/hosts is outside the box’s folders')
    await expect(box.write(join(base, 'outside.txt'), 'no')).rejects.toThrow(
      'is outside the box’s folders',
    )
    await box.destroy()
  })

  it('cannot be started again once its folder is gone', async () => {
    const provider = new JailProvider({ root, jail })
    const box = await provider.create({ id: 'gone', task: 'suite/box', env: {}, egress: null })
    rmSync(join(root, 'gone'), { recursive: true, force: true })
    await expect(box.restart()).rejects.toThrow(/cannot be started again: its folder .* is gone/)
  })

  it('stops a marked run from outside on macOS, and leaves it to the box on Linux', async () => {
    const box = await new JailProvider({ root, jail }).create({
      id: 'stops',
      task: 'suite/box',
      env: {},
      egress: null,
    })
    if (process.platform === 'darwin') {
      expect(box.stopMarked).toBeTypeOf('function')
      await box.exec(['true'], { env: { TADE_LINE: 'run-7' } })
      const line = readFileSync(recorded, 'utf8').trim().split('\n')
      expect(line).toContain('line.stops.run-7')
    } else {
      expect(box.stopMarked).toBeUndefined()
    }
    await box.destroy()
  })

  it('marks a run and ends that run and its box by those marks, against a fake jail on any OS', async () => {
    const asked = join(base, 'marked-lines')
    const marked = fakeJail(
      'marked-records',
      `printf '%s ' "$@" >> ${asked}; printf '\\n' >> ${asked}`,
    )
    const box = await new JailProvider({ root, jail: marked }).create({
      id: 'marked',
      task: 'suite/box',
      env: {},
      egress: null,
    })
    const platform = Object.getOwnPropertyDescriptor(process, 'platform') as PropertyDescriptor
    let lines: string[][] = []
    try {
      // The branch is macOS's, but the executable is the same fake on every OS.
      Object.defineProperty(process, 'platform', { ...platform, value: 'darwin' })
      await box.exec(['true'], { env: { TADE_LINE: 'run-7' } })
      const stop = box.stopMarked
      expect(stop).toBeTypeOf('function')
      await stop!('run-7')
      await box.destroy()
      lines = readFileSync(asked, 'utf8')
        .trim()
        .split('\n')
        .map((line) => line.trim().split(' '))
    } finally {
      Object.defineProperty(process, 'platform', platform)
      await box.destroy().catch(() => {})
    }
    const boxMark = markOf(box.info.id, box.info.created)
    const marks = lines[0]!.flatMap((arg, at) => (arg === '--mark' ? [lines[0]![at + 1]] : []))
    expect(marks).toEqual([boxMark, 'line.marked.run-7'])
    expect(lines[1]).toEqual(['end', 'line.marked.run-7'])
    expect(lines[2]).toEqual(['end', boxMark])
  })

  it('refuses a duplicate name, an empty program, and a pause or resume it cannot do', async () => {
    const provider = new JailProvider({ root, jail })
    const box = await provider.create({
      id: 'refused',
      task: 'suite/box',
      env: {},
      egress: null,
    })
    await expect(
      provider.create({ id: 'refused', task: 'suite/box', env: {}, egress: null }),
    ).rejects.toThrow('there is already a box called refused')
    expect(() => box.program([])).toThrow('there is no program to run')
    expect(() => box.terminal([], { cols: 80, rows: 24 })).toThrow('there is no program to run')
    await expect(box.pause()).rejects.toThrow(/pause a box/)
    await expect(box.resume()).rejects.toThrow(/resume a box/)
    await box.destroy()
  })
})
