import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { composePrompt } from '../src/compose.ts'
import { ConfigSchema } from '../src/config.ts'
import { TadeEvent } from '../src/events.ts'
import { PERSONALITY_PREAMBLE, personalitySection } from '../src/personality.ts'
import {
  distilYou,
  isProfile,
  PHRASE_MIN_DAYS,
  renderYou,
  type SaidLine,
  YOU_MIN_DAYS,
  YOU_MIN_LINES,
  YouProfile,
} from '../src/personality-you.ts'
import {
  keepYou,
  readYouProfile,
  saidLinesOf,
  youProfilePath,
} from '../src/personality-you-file.ts'
import { settingReach } from '../src/reach.ts'
import { settingsOf } from '../src/settings.ts'

// The "you" personality: counted from what the person said, and never a
// sentence of theirs. The property that matters most is the last describe —
// nothing specific survives into what the orchestrator is told.

const DAY = 86_400_000
const NOW = Date.parse('2026-12-16T12:00:00.000Z')

/** `count` lines, one word-shape each, spread over `days` days before NOW. */
function said(texts: readonly string[], days = 30, count = 150): SaidLine[] {
  return Array.from({ length: count }, (_, i) => ({
    text: texts[i % texts.length] ?? '',
    at: new Date(NOW - (i % days) * DAY - 3_600_000).toISOString(),
  }))
}

const AMIRISH = [
  'you decide - just do it',
  '1. Yes 2. Yes 3. you decide',
  'just merge it and stop running everything again',
  'makes sense, go ahead',
  'push the ipax-server branch to 10.0.4.2 when klaimo is green',
]

describe('distilYou', () => {
  it('says how far it is from a profile until there is enough to sound like anybody', () => {
    const few = distilYou(said(AMIRISH, 30, YOU_MIN_LINES - 1), NOW)
    expect(isProfile(few)).toBe(false)
    expect(!isProfile(few) && few.short).toEqual({
      lines: YOU_MIN_LINES - 1,
      days: 30,
      needs: { lines: YOU_MIN_LINES, days: YOU_MIN_DAYS },
    })
    // Plenty of lines on one long evening is not a person either.
    expect(isProfile(distilYou(said(AMIRISH, 1, 500), NOW))).toBe(false)
  })

  it('reads only the last ninety days', () => {
    const old = said(AMIRISH).map((line) => ({
      ...line,
      at: new Date(Date.parse(line.at) - 200 * DAY).toISOString(),
    }))
    expect(isProfile(distilYou(old, NOW))).toBe(false)
  })

  it('counts the habits that are there', () => {
    const profile = distilYou(said(AMIRISH), NOW)
    if (!isProfile(profile)) throw new Error('expected a profile')
    expect(YouProfile.parse(profile)).toEqual(profile)
    expect(profile.length).toBe('tight')
    expect(profile.directness).toBe(3)
    expect(profile.formality).toBe('casual')
    expect(profile.numbered).toBe(true)
    expect(profile.delegates).toBe('often')
    expect(profile.languages).toEqual(['en'])
    expect(profile.phrases).toContain('you decide')
    // A shorter habit inside a longer one already kept is the same habit.
    expect(profile.phrases).toContain('makes sense go ahead')
    expect(profile.phrases).not.toContain('makes sense')
  })

  it('hears a second language when enough of the lines are in it', () => {
    const mixed = [...AMIRISH, 'ovo nije dobro, samo treba da se popravi', 'kako je ovo sad']
    const profile = distilYou(said(mixed, 30, 140), NOW)
    expect(isProfile(profile) && profile.languages).toEqual(['en', 'bs'])
  })

  it('keeps a correction about how it answers as a label, never as the words', () => {
    const profile = distilYou(said([...AMIRISH, 'way too long, shorter please']), NOW)
    if (!isProfile(profile)) throw new Error('expected a profile')
    expect(profile.dislikes).toContain('long-answers')
    expect(JSON.stringify(profile)).not.toContain('way too long')
  })
})

describe('what is never kept', () => {
  it('keeps no name, number, path, project or swear, however often it is said', () => {
    const profile = distilYou(said(AMIRISH, 60, 600), NOW)
    if (!isProfile(profile)) throw new Error('expected a profile')
    const kept = JSON.stringify(profile)
    for (const specific of ['ipax', 'klaimo', '10.0.4.2', 'server branch', 'merge it']) {
      expect(kept).not.toContain(specific)
    }
  })

  it('keeps no phrase said on fewer days than a habit is', () => {
    // Said a hundred times, all on four days: a subject of the week, not a habit.
    const lines = [
      ...said(['let us look at the auth flow again'], PHRASE_MIN_DAYS - 1, 100),
      ...said(['ok'], 30, 100),
    ]
    const profile = distilYou(lines, NOW)
    expect(isProfile(profile) && profile.phrases).toEqual([])
  })

  it('keeps no sentence of theirs in what the orchestrator is told', () => {
    const lines = said(AMIRISH, 60, 600)
    const profile = distilYou(lines, NOW)
    if (!isProfile(profile)) throw new Error('expected a profile')
    const told = renderYou(profile)
    for (const line of AMIRISH) expect(told).not.toContain(line)
    // And no run of five of their words, which is where a sentence starts.
    const words = AMIRISH.join(' ').toLowerCase().split(/\s+/)
    for (let at = 0; at + 5 <= words.length; at++) {
      expect(told.toLowerCase()).not.toContain(words.slice(at, at + 5).join(' '))
    }
    expect(told).toContain('Never quote them')
  })
})

describe('what the orchestrator is told', () => {
  const profile = distilYou(said(AMIRISH), NOW) as YouProfile

  it('sounds like vanilla until there is a profile', () => {
    expect(personalitySection('you', null)).toBe('')
    const config = ConfigSchema.parse({ orchestrator: { personality: 'you', learn_you: true } })
    expect(composePrompt({ config })).toBe(composePrompt({ config: ConfigSchema.parse({}) }))
  })

  it('opens with the same preamble as every other personality', () => {
    const section = personalitySection('you', profile)
    expect(section.startsWith(PERSONALITY_PREAMBLE)).toBe(true)
    expect(section).toContain('number what you ask them')
    expect(section).toContain('say which you would pick')
  })
})

describe('orchestrator.learn_you', () => {
  it('is off unless the person turns it on', () => {
    expect(ConfigSchema.parse({}).orchestrator.learn_you).toBe(false)
  })

  it('is never the orchestrator’s to turn on, whatever anybody says', () => {
    expect(settingReach('orchestrator.learn_you').reach).toBe('never')
    // Which personality it sounds like stays theirs to ask for.
    expect(settingReach('orchestrator.personality').reach).toBe('asked')
  })

  it('is a flag on the Settings page that names where the profile is kept', () => {
    const row = settingsOf(ConfigSchema.parse({ orchestrator: { learn_you: true } }))
      .find((group) => group.id === 'orchestrator')
      ?.settings.find((one) => one.path === 'orchestrator.learn_you')
    expect(row?.value).toBe('true')
    expect(row?.type.kind).toBe('flag')
    expect(row?.means).toContain('personality/you.json')
    expect(row?.means).toContain('never a sentence of yours')
  })
})

describe('keepYou', () => {
  const home = () => tmp('tade-you-')
  const lines = said(AMIRISH)

  it('counts a profile the first time learning is on, and reads it back', async () => {
    const at = home()
    const kept = await keepYou({
      home: at,
      learn: true,
      fresh: false,
      said: async () => lines,
      now: NOW,
    })
    expect(kept && isProfile(kept)).toBe(true)
    expect(readYouProfile(at)).toEqual(kept)
  })

  it('does not count again until a fresh conversation, so what it is told holds still', async () => {
    const at = home()
    await keepYou({ home: at, learn: true, fresh: false, said: async () => lines, now: NOW })
    let asked = 0
    const again = async () => {
      asked += 1
      return said(['completely different words here now'])
    }
    const before = readFileSync(youProfilePath(at), 'utf8')
    await keepYou({ home: at, learn: true, fresh: false, said: again, now: NOW + DAY })
    expect(asked).toBe(0)
    expect(readFileSync(youProfilePath(at), 'utf8')).toBe(before)
    await keepYou({ home: at, learn: true, fresh: true, said: again, now: NOW + DAY })
    expect(asked).toBe(1)
    expect(readFileSync(youProfilePath(at), 'utf8')).not.toBe(before)
  })

  it('keeps the profile it had when a fresh recount falls short', async () => {
    const at = home()
    const first = await keepYou({
      home: at,
      learn: true,
      fresh: false,
      said: async () => lines,
      now: NOW,
    })
    const after = await keepYou({
      home: at,
      learn: true,
      fresh: true,
      said: async () => [],
      now: NOW,
    })
    expect(after).toEqual(first)
  })

  it('deletes it when learning is turned off', async () => {
    const at = home()
    await keepYou({ home: at, learn: true, fresh: false, said: async () => lines, now: NOW })
    expect(existsSync(youProfilePath(at))).toBe(true)
    expect(
      await keepYou({ home: at, learn: false, fresh: false, said: async () => lines, now: NOW }),
    ).toBeNull()
    expect(existsSync(youProfilePath(at))).toBe(false)
  })

  it('reads a file that is not a profile as no profile', () => {
    const at = home()
    mkdirSync(join(at, 'personality'), { recursive: true })
    writeFileSync(youProfilePath(at), '{"directness": 9, "phrases": ["anything at all"]}')
    expect(readYouProfile(at)).toBeNull()
  })
})

describe('on a Tade Server, one profile is one person', () => {
  const home = () => tmp('tade-you-')
  const line = (text: string, who?: string | null): TadeEvent =>
    TadeEvent.parse({
      seq: 1,
      ts: new Date(NOW).toISOString(),
      type: 'said',
      task: null,
      lane: null,
      urgency: 'routine',
      detail: { text },
      ...(who !== undefined ? { for: who } : {}),
    })
  const journal = [
    line('the owner, from the server', 'u_owner'),
    line('the owner, from a laptop before'),
    line('also nobody named', null),
    line('a member, in their own words', 'u_member'),
  ]

  it("counts the owner's Tade from the owner's lines, never a member's", () => {
    expect(saidLinesOf(journal, { user: 'u_owner', owner: true }).map((one) => one.text)).toEqual([
      'the owner, from the server',
      'the owner, from a laptop before',
      'also nobody named',
    ])
  })

  it("counts a member's Tade from that member's lines alone", () => {
    expect(saidLinesOf(journal, { user: 'u_member', owner: false }).map((one) => one.text)).toEqual(
      ['a member, in their own words'],
    )
  })

  it('counts every line in a home with one person in it, and only said lines', () => {
    expect(saidLinesOf([...journal, { ...line('x'), type: 'warning' as const }])).toHaveLength(4)
  })

  it("keeps a member's profile apart from the owner's, and forgets only theirs", async () => {
    const at = home()
    await keepYou({
      home: at,
      learn: true,
      fresh: false,
      said: async () => said(AMIRISH),
      now: NOW,
    })
    const member = await keepYou({
      home: at,
      person: 'u_member',
      learn: true,
      fresh: false,
      said: async () => said(['Could you please look at this when you have a moment?']),
      now: NOW,
    })
    expect(youProfilePath(at, 'u_member')).not.toBe(youProfilePath(at))
    expect(readYouProfile(at, 'u_member')).toEqual(member)
    expect(readYouProfile(at)).not.toEqual(member)
    await keepYou({
      home: at,
      person: 'u_member',
      learn: false,
      fresh: false,
      said: async () => [],
      now: NOW,
    })
    expect(existsSync(youProfilePath(at, 'u_member'))).toBe(false)
    expect(existsSync(youProfilePath(at))).toBe(true)
  })

  it('never names a file outside the folder, whatever the user is called', () => {
    expect(youProfilePath('/h', '../../etc/x')).toBe(
      '/h/personality/you-%2E%2E%2F%2E%2E%2Fetc%2Fx.json',
    )
  })
})
