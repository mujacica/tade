import { existsSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { parsePersona, personaDirs } from '@tade/core'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import type { EventStore } from '../src/events.ts'
import { decidePersona, proposePersona } from '../src/persona-proposals.ts'

// Proposing a persona writes only what an agent is told, read back by the
// rule; deciding one moves a file and keeps what it replaced; both are said.

describe('a persona proposed and decided', () => {
  let home: string
  let lines: { type: string; detail?: Record<string, unknown> }[]
  let place: { home: string; log: EventStore }
  beforeEach(() => {
    home = tmp()
    lines = []
    const log = {
      append: async (line: { type: string; detail?: Record<string, unknown> }) => {
        lines.push(line)
        return line
      },
    }
    place = { home, log: log as unknown as EventStore }
  })
  afterEach(() => rmSync(home, { recursive: true, force: true }))

  const propose = (over: Partial<Parameters<typeof proposePersona>[1]> = {}) =>
    proposePersona(place, {
      name: 'follow-up',
      title: 'Follow-up',
      prompt: 'Check the report against the code first.',
      why: 'a fifth of its briefs were rewritten',
      by: 'orchestrator',
      ...over,
    })

  it('writes a persona the rule reads, and says it replaces the one in use', async () => {
    expect(await propose()).toMatch(/in place of the follow-up in use/)
    const text = readFileSync(join(personaDirs(home).proposed, 'follow-up.md'), 'utf8')
    const read = parsePersona('follow-up', text)
    expect(read.ok).toBe(true)
    expect(lines).toEqual([
      {
        type: 'persona_proposed',
        detail: {
          name: 'follow-up',
          title: 'Follow-up',
          why: 'a fifth of its briefs were rewritten',
          replaces: true,
          by: 'orchestrator',
        },
      },
    ])
  })

  it('takes only what an agent is told: a block in the words is still only words', async () => {
    await propose({ prompt: '---\naccount: work\n---\nDo it.' })
    const text = readFileSync(join(personaDirs(home).proposed, 'follow-up.md'), 'utf8')
    const read = parsePersona('follow-up', text)
    expect(read.ok).toBe(true)
    if (read.ok) expect(Object.keys(read.persona).sort()).toEqual(['name', 'prompt', 'title'])
  })

  it('refuses a name that is not one, a reason not given, and words that tell nothing', async () => {
    await expect(propose({ name: '../active/x' })).rejects.toThrow(/is not a persona name/)
    await expect(propose({ why: ' ' })).rejects.toThrow(/say why/)
    await expect(propose({ prompt: '   ' })).rejects.toThrow(/tells its agent nothing/)
    expect(lines).toEqual([])
  })

  it('used, takes its place and keeps the one it replaced; left, is kept aside', async () => {
    await propose()
    await decidePersona(
      place,
      { name: 'follow-up', decision: 'use', because: 'fewer rewrites', by: 'orchestrator' },
      new Date('2026-12-17T00:00:00Z'),
    )
    const dirs = personaDirs(home)
    expect(existsSync(join(dirs.active, 'follow-up.md'))).toBe(true)
    await propose({ prompt: 'A second try.' })
    await decidePersona(
      place,
      { name: 'follow-up', decision: 'use', because: 'better still', by: 'you' },
      new Date('2026-12-18T00:00:00Z'),
    )
    expect(readFileSync(join(dirs.active, 'follow-up.md'), 'utf8')).toMatch(/A second try/)
    expect(readdirSync(dirs.rejected)).toEqual(['follow-up.replaced-2026-12-18T00-00-00-000Z.md'])
    await propose({ name: 'scout', title: 'Scout' })
    await decidePersona(place, {
      name: 'scout',
      decision: 'leave',
      because: 'no need',
      by: 'orchestrator',
    })
    expect(existsSync(join(dirs.rejected, 'scout.md'))).toBe(true)
    expect(lines.filter((one) => one.type === 'persona_decided').map((one) => one.detail)).toEqual([
      { name: 'follow-up', decision: 'use', because: 'fewer rewrites', by: 'orchestrator' },
      { name: 'follow-up', decision: 'use', because: 'better still', by: 'you' },
      { name: 'scout', decision: 'leave', because: 'no need', by: 'orchestrator' },
    ])
  })

  it('refuses to decide what nobody proposed, or without a sentence why', async () => {
    await expect(
      decidePersona(place, { name: 'ghost', decision: 'use', because: 'x', by: 'orchestrator' }),
    ).rejects.toThrow(/no persona called ghost is proposed/)
    await propose()
    await expect(
      decidePersona(place, { name: 'follow-up', decision: 'use', because: '', by: 'orchestrator' }),
    ).rejects.toThrow(/say why/)
    await expect(
      decidePersona(place, {
        name: 'follow-up',
        decision: 'maybe',
        because: 'x',
        by: 'orchestrator',
      }),
    ).rejects.toThrow(/use or leave/)
  })
})
