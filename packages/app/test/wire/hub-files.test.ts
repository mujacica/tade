import { spawn } from 'node:child_process'
import { appendFileSync, existsSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { tmp } from '../../../../test/fixtures/mkrepo.ts'
import { HubInbox, HubOutbox, INBOX_FILE, OUTBOX_FILE } from '../../src/wire/hub-files.ts'

// What is on its way to the machine that owns the conversation, on disk at both
// ends: nothing that was said to be kept is lost, whatever is killed, and
// nothing is kept twice.

const message = (key: string, text = `words of ${key}`) => ({
  key,
  hub: 'vps',
  at: 1,
  what: 'line' as const,
  text,
  above: '',
  typed: true,
})

const taken = (key: string, text = `words of ${key}`) => ({
  key,
  device: '00000000000000aa',
  machine: 'mac',
  at: Date.now(),
  what: 'line' as const,
  text,
  above: '',
  typed: true,
  files: [],
})

describe('the outbox', () => {
  it('keeps the order, its files, and what may have arrived, across being opened again', async () => {
    const home = tmp('tade-hub-out-')
    const picture = join(tmp('tade-hub-pic-'), 'a picture.png')
    writeFileSync(picture, 'bytes')
    const outbox = new HubOutbox(home)
    await Promise.all([
      outbox.put(message('key-00000001'), [picture]),
      outbox.put(message('key-00000002'), []),
      outbox.put(message('key-00000003'), []),
    ])
    await outbox.tried('key-00000001')
    const again = new HubOutbox(home)
    await again.open()
    expect(again.waiting().map((one) => [one.key, one.tried])).toEqual([
      ['key-00000001', true],
      ['key-00000002', false],
      ['key-00000003', false],
    ])
    const [file] = again.waiting()[0]?.files ?? []
    expect(file?.name).toBe('a picture.png')
    expect(readFileSync(file?.path ?? '', 'utf8')).toBe('bytes')
    expect(statSync(join(home, OUTBOX_FILE)).mode & 0o777).toBe(0o600)
    // Gone: neither its words nor its files are kept, and one added meanwhile is.
    await Promise.all([again.gone('key-00000001'), again.put(message('key-00000004'), [])])
    expect(existsSync(file?.path ?? '')).toBe(false)
    expect(readFileSync(join(home, OUTBOX_FILE), 'utf8')).not.toContain('words of key-00000001')
    const last = new HubOutbox(home)
    await last.open()
    expect(last.waiting().map((one) => one.key)).toEqual([
      'key-00000002',
      'key-00000003',
      'key-00000004',
    ])
  })

  it('says so where a file that came with a message cannot be kept, and keeps no such message', async () => {
    const outbox = new HubOutbox(tmp('tade-hub-out-'))
    await expect(outbox.put(message('key-00000001'), ['/nowhere/at/all.png'])).rejects.toThrow()
    expect(outbox.waiting()).toEqual([])
  })
})

describe('the inbox', () => {
  it('takes a message once, at once, later, and as the next one opened', async () => {
    const home = tmp('tade-hub-in-')
    const inbox = new HubInbox(home)
    const both = await Promise.all([
      inbox.take(taken('key-00000001')),
      inbox.take(taken('key-00000001')),
    ])
    expect(both.sort()).toEqual(['had', 'taken'])
    expect(await inbox.take(taken('key-00000001', 'other words'))).toBe('other')
    await inbox.take(taken('key-00000002'))
    await inbox.begun(['key-00000001'])
    const next = new HubInbox(home)
    await next.open()
    expect(next.waiting().map((one) => [one.key, one.begun])).toEqual([
      ['key-00000001', true],
      ['key-00000002', false],
    ])
    await next.over(['key-00000001', 'key-00000002'])
    const last = new HubInbox(home)
    await last.open()
    expect(last.waiting()).toEqual([])
    expect(await last.take(taken('key-00000001'))).toBe('had')
    // Only the key of what is over is kept, never its words.
    expect(readFileSync(join(home, INBOX_FILE), 'utf8')).not.toContain('words of')
  })

  it('reads past half a line a killed Tade left, and loses nothing written after it', async () => {
    const home = tmp('tade-hub-in-')
    const inbox = new HubInbox(home)
    await inbox.take(taken('key-00000001'))
    appendFileSync(join(home, INBOX_FILE), '{"kind":"taken","key":"key-0000')
    const next = new HubInbox(home)
    await next.take(taken('key-00000002'))
    const last = new HubInbox(home)
    await last.open()
    expect(last.waiting().map((one) => one.key)).toEqual(['key-00000001', 'key-00000002'])
  })
})

describe('killed with no warning', () => {
  const source = fileURLToPath(new URL('../../src/wire/hub-files.ts', import.meta.url))

  /** A real process that keeps messages and says each one it kept, killed after so many. */
  function killedAfter(home: string, kind: 'outbox' | 'inbox', many: number): Promise<string[]> {
    const program = `
      const { HubInbox, HubOutbox } = await import(${JSON.stringify(source)})
      const kind = ${JSON.stringify(kind)}
      const box = kind === 'inbox' ? new HubInbox(${JSON.stringify(home)}) : new HubOutbox(${JSON.stringify(home)})
      await box.open()
      for (let n = box.waiting().length; ; n++) {
        const key = 'key-' + String(n).padStart(8, '0')
        const one = { key, hub: 'vps', device: 'd', machine: 'mac', at: 1, what: 'line', text: 'x'.repeat(2000), above: '', typed: true, files: [] }
        if (kind === 'inbox') await box.take(one)
        else { const { files, device, machine, ...out } = one; await box.put(out, []) }
        process.stdout.write(key + '\\n')
      }`
    return new Promise((done) => {
      const child = spawn(process.execPath, ['--input-type=module', '-e', program], {
        stdio: ['ignore', 'pipe', 'inherit'],
      })
      let out = ''
      child.stdout.on('data', (bytes: Buffer) => {
        out += bytes.toString('utf8')
        if (out.split('\n').length > many) child.kill('SIGKILL')
      })
      child.on('close', () => done(out.split('\n').filter((line) => line.length === 12)))
    })
  }

  for (const kind of ['outbox', 'inbox'] as const) {
    it(`the ${kind} has every message it said it had, once, after three kills`, {
      timeout: 60_000,
    }, async () => {
      const home = tmp(`tade-hub-kill-${kind}-`)
      const said: string[] = []
      for (const many of [7, 12, 5]) said.push(...(await killedAfter(home, kind, many)))
      expect(said.length).toBeGreaterThan(20)
      const box = kind === 'inbox' ? new HubInbox(home) : new HubOutbox(home)
      await box.open()
      const kept = box.waiting().map((one) => one.key)
      expect(new Set(kept).size).toBe(kept.length)
      for (const key of said) expect(kept).toContain(key)
    })
  }
})
