import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { serversForgottenSpool, type TadeEvent } from '@tade/core'
import { afterEach, describe, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { EventLog } from '../src/events.ts'
import { type HomeLock, lockHome } from '../src/lock.ts'
import { type Forgotten, foldForgotten, recordForgotten } from '../src/servers-forgotten.ts'

// A linked server forgotten from a terminal, written down as `server_unlinked`
// by whoever holds the journal: the terminal where nobody does, and otherwise
// the window on its beat, which is also how that window learns to drop it.

const NEXT: Forgotten = {
  server: 'next',
  url: 'https://next.example.com',
  device: 'd_0123456789abcdef',
  by: 'cli',
  letGo: 'unsure',
  why: 'it did not answer in 8 s',
  at: Date.UTC(2026, 11, 11, 16),
}

const held: { lock: HomeLock; log: EventLog }[] = []
afterEach(async () => {
  for (const one of held.splice(0)) {
    await one.log.close()
    await one.lock.release()
  }
})

function journal(home: string): TadeEvent[] {
  const path = join(home, 'events.jsonl')
  if (!existsSync(path)) return []
  return readFileSync(path, 'utf8')
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => JSON.parse(line) as TadeEvent)
}

const spooled = (home: string) =>
  existsSync(serversForgottenSpool(home)) ? readdirSync(serversForgottenSpool(home)) : []

describe('a linked server forgotten from a terminal', () => {
  it('is written down at once where nobody holds the home, and leaves nothing spooled', async () => {
    const home = tmp('tade-forgotten-')
    expect(await recordForgotten(home, NEXT)).toBe('journal')
    const lines = journal(home).filter((line) => line.type === 'server_unlinked')
    expect(lines.map((line) => line.detail)).toEqual([
      {
        server: 'next',
        url: 'https://next.example.com',
        device: 'd_0123456789abcdef',
        by: 'cli',
        letGo: 'unsure',
        why: 'it did not answer in 8 s',
        at: NEXT.at,
      },
    ])
    expect(lines[0]?.urgency).toBe('notable')
    expect(spooled(home)).toEqual([])
  })

  it('waits for the window that holds the home, which writes it down and hands it back to drop', async () => {
    const home = tmp('tade-forgotten-')
    const lock = await lockHome(home)
    const log = await EventLog.open({ path: join(home, 'events.jsonl') })
    held.push({ lock, log })
    expect(await recordForgotten(home, NEXT)).toBe('spool')
    expect(journal(home).some((line) => line.type === 'server_unlinked')).toBe(false)
    const { taken, trouble } = await foldForgotten(home, (line) => log.append(line))
    expect(trouble).toBeNull()
    expect(taken.map((one) => one.server)).toEqual(['next'])
    expect(journal(home).filter((line) => line.type === 'server_unlinked')).toHaveLength(1)
    expect(spooled(home)).toEqual([])
    // Folded again, nothing is written twice.
    expect((await foldForgotten(home, (line) => log.append(line))).taken).toEqual([])
  })

  it('sets aside a file it did not write, saying so, and costs nothing with no spool', async () => {
    const home = tmp('tade-forgotten-')
    const lines: unknown[] = []
    expect(await foldForgotten(home, async (line) => lines.push(line))).toEqual({
      taken: [],
      trouble: null,
    })
    mkdirSync(serversForgottenSpool(home), { recursive: true })
    writeFileSync(join(serversForgottenSpool(home), '1-x.json'), '{"server":1}')
    const { taken } = await foldForgotten(home, async (line) => lines.push(line))
    expect(taken).toEqual([])
    expect(JSON.stringify(lines)).toContain('is not a forgotten server Tade spooled')
    expect(spooled(home)).toEqual(['1-x.json.unread'])
  })
})
