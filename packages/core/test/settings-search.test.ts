import { describe, expect, it } from 'vitest'
import { ConfigSchema } from '../src/config.ts'
import { type SettingGroup, settingFound, settingsOf } from '../src/settings.ts'
import { searchWords, settingsSearched } from '../src/settings-search.ts'

// The Settings search ranks rows by how many words each matches, where it
// used to show only rows matching every word — which found nothing for a
// question, because a question has words no row says.

const config = (over: Record<string, unknown> = {}) => ConfigSchema.parse(over)
const paths = (text: string, over: Record<string, unknown> = {}, secrets = []) =>
  settingsSearched(settingsOf(config(over), secrets), text).map((one) => one.setting.path)

describe('what a search looks for', () => {
  it('drops the words every question has, and reads "how long" as days', () => {
    expect(searchWords('how long are conversations kept').map((one) => one.said)).toEqual([
      'conversations',
      'kept',
      'days',
    ])
    expect(searchWords('how long are conversations kept').map((one) => one.stem)).toEqual([
      'conversation',
      'keep',
      'day',
    ])
  })

  it('keeps the stop words when they are all there is', () => {
    expect(searchWords('what is this').map((one) => one.said)).toEqual(['what', 'is', 'this'])
    expect(searchWords('   ')).toEqual([])
  })

  it('looks for a word once, however it was spelled', () => {
    expect(searchWords('push pushing pushes').map((one) => one.stem)).toEqual(['push'])
  })
})

describe('the rows it finds', () => {
  it('answers a question no row says every word of', () => {
    const found = paths('how long are conversations kept')
    // Every word of it was needed before, and no row says "how" or "are".
    expect(found.slice(0, 2).sort()).toEqual(['conversations.keep_days', 'disk.transcripts_days'])
    expect(found).toContain('disk.transcripts')
  })

  it('finds a row by what it is set to', () => {
    const found = paths('opus', { orchestrator: { model: 'claude-opus-5-5' } })
    expect(found[0]).toBe('orchestrator.model')
    expect(paths('opus', { orchestrator: { model: 'gpt-6' } })).not.toContain('orchestrator.model')
  })

  it('finds a row by what a person says it as', () => {
    expect(paths('branch-and-review')).toContain('agents.push')
  })

  it('ranks the rows that match most first, and lets a one-word miss through a long question', () => {
    const matched = settingsSearched(settingsOf(config()), 'how long are conversations kept')
    const scores = matched.map((one) => one.score)
    expect(scores).toEqual([...scores].sort((a, b) => b - a))
    expect(matched[0]?.matched).toEqual(['conversations', 'kept', 'days'])
    // Two of three is enough for a question.
    expect(scores.at(-1)).toBe(2)
  })

  it('wants every word of a short search where some row has them all', () => {
    // "give way" is one row's name; a row with "way" alone is not it.
    for (const one of settingsSearched(settingsOf(config()), 'give way')) {
      expect(one.score).toBe(2)
    }
    expect(paths('give way')).toContain('agents.give_way')
  })

  it('falls back to the best it has rather than to nothing', () => {
    const found = paths('disk zzzunheardof')
    expect(found.length).toBeGreaterThan(0)
    expect(paths('zzzunheardof')).toEqual([])
  })

  it('shows a row that is in two groups once', () => {
    const found = paths('talk key')
    expect(found.filter((path) => path === 'surfaces.voice.talk.key')).toHaveLength(1)
  })

  it('never finds a credential by what it is set to', () => {
    const secret = {
      path: 'extensions.weather.key',
      title: 'Weather API key',
      means: 'the weather service key',
      value: 'wk_0123456789abcdef',
      from: null,
    }
    const groups = settingsOf(config(), [secret])
    expect(settingsSearched(groups, 'wk_0123456789abcdef')).toEqual([])
    expect(settingsSearched(groups, 'weather').map((one) => one.setting.path)).toContain(
      'extensions.weather.key',
    )
  })
})

describe('settingFound', () => {
  it('stays all or nothing', () => {
    const groups: SettingGroup[] = settingsOf(config())
    const group = groups.find((one) => one.settings.some((s) => s.path === 'agents.give_way'))!
    const setting = group.settings.find((one) => one.path === 'agents.give_way')!
    expect(settingFound(group, setting, ['give', 'way'])).toBe(true)
    expect(settingFound(group, setting, ['give', 'zzzunheardof'])).toBe(false)
  })
})
