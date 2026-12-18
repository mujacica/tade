import { describe, expect, it } from 'vitest'
import { composePrompt } from '../src/compose.ts'
import { ConfigSchema } from '../src/config.ts'
import { parseConfig } from '../src/config-file.ts'
import {
  PERSONALITIES,
  PERSONALITY_ABOUT,
  PERSONALITY_PREAMBLE,
  type Personality,
  personalitySection,
} from '../src/personality.ts'
import { namedBy, settingReach } from '../src/reach.ts'
import { settingsOf } from '../src/settings.ts'
import { speakable, spokenSummary } from '../src/speech.ts'

// How the orchestrator sounds, and that it is only that. What a personality
// may never move is held where it is enforced — reach in the window, the
// person's words by `namedBy`, the spoken clamp in `spokenSummary` — and
// which tool each reaches for is the live test's (`live.test.ts`); here is
// what the instructions say and where.

const configWith = (personality?: Personality) =>
  ConfigSchema.parse(personality ? { orchestrator: { personality } } : {})

describe('the personality section', () => {
  it('is nothing for vanilla, so choosing none changes no byte of the instructions', () => {
    expect(personalitySection('vanilla')).toBe('')
    expect(composePrompt({ config: configWith('vanilla') })).toBe(
      composePrompt({ config: configWith() }),
    )
  })

  it('always opens with what may not move, said by Tade and not by the personality', () => {
    // `you` is the same, once it has a profile (`personality-you.test.ts`).
    for (const name of PERSONALITIES.filter((one) => one !== 'vanilla' && one !== 'you')) {
      const section = personalitySection(name)
      expect(section.startsWith(PERSONALITY_PREAMBLE)).toBe(true)
      // The first sentence is the one read out loud.
      expect(section).toContain('Your first sentence is always the plain finding')
      // What it writes for anybody else is never in its voice.
      expect(section).toContain('a task, its words, a note')
      // The person's decision: no swearing, a censored one at most.
      expect(section).toContain('Never swear')
    }
  })

  it('sits before the rules, so the rules have the last word', () => {
    const prompt = composePrompt({ config: configWith('grumpy-senior') })
    const voice = prompt.indexOf(PERSONALITY_PREAMBLE)
    expect(voice).toBeGreaterThan(prompt.indexOf('You are Tade'))
    expect(voice).toBeLessThan(prompt.indexOf('Answer "where are we" by calling tade_status'))
    expect(voice).toBeLessThan(prompt.indexOf('Be terse.'))
    expect(voice).toBeLessThan(prompt.indexOf('Record what somebody asks for in their own words'))
  })

  it('is different for each, and names each for choosing', () => {
    const built = PERSONALITIES.filter((one) => one !== 'you')
    const sections = built.map((one) => personalitySection(one))
    expect(new Set(sections).size).toBe(built.length)
    for (const name of PERSONALITIES) expect(PERSONALITY_ABOUT[name].label).not.toBe('')
  })
})

describe('orchestrator.personality', () => {
  it('is vanilla unless somebody says otherwise', () => {
    const r = parseConfig('')
    expect(r.ok && r.config.orchestrator.personality).toBe('vanilla')
  })

  it('takes one that exists', () => {
    const r = parseConfig('orchestrator:\n  personality: mission-control\n')
    expect(r.ok && r.config.orchestrator.personality).toBe('mission-control')
  })

  it('refuses one that does not, rather than sounding like nothing in particular', () => {
    const r = parseConfig('orchestrator:\n  personality: pirate\n')
    expect(!r.ok && r.issues[0]?.path).toBe('orchestrator.personality')
  })

  it('is a choice on the Settings page among the orchestrator’s own, applied live', () => {
    const row = settingsOf(configWith('grumpy-senior'))
      .find((group) => group.id === 'orchestrator')
      ?.settings.find((one) => one.path === 'orchestrator.personality')
    expect(row?.value).toBe('grumpy-senior')
    expect(row?.live).toBe(true)
    expect(row?.type.kind === 'choice' && row.type.options).toEqual([...PERSONALITIES])
  })

  it('is changed on the person’s own words, and only on words that name it', () => {
    expect(settingReach('orchestrator.personality').reach).toBe('asked')
    const row = settingsOf(configWith())
      .find((group) => group.id === 'orchestrator')
      ?.settings.find((one) => one.path === 'orchestrator.personality')
    if (!row) throw new Error('no personality row')
    expect(namedBy(row, ['switch to mission control'])).toBe('switch to mission control')
    expect(namedBy(row, ['give yourself a grumpy personality'])).not.toBeNull()
    expect(namedBy(row, ['the deploy is red again'])).toBeNull()
  })
})

describe('a censored swear is never read out loud', () => {
  it('drops a starred word and a grawlix from what is said', () => {
    expect(speakable('Systemd hit its start limit. Classic f***ing systemd.')).toBe(
      'Systemd hit its start limit. Classic systemd.',
    )
    expect(speakable('The deploy is down again, #$%!.')).toBe('The deploy is down again,.')
    expect(spokenSummary('It failed. #$%@ systemd.')).not.toMatch(/[#$%@*]/)
  })

  it('leaves what only looks like one alone', () => {
    expect(speakable('Three agents are working!')).toBe('Three agents are working!')
    expect(speakable('Use `**/*.ts` as the glob.')).not.toBe('')
  })
})
