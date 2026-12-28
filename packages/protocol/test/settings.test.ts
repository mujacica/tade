import { expect, it } from 'vitest'
import { SETTINGS_READ_PATHS, SettingsSaid, settingsAsked, settingsSaid } from '../src/settings.ts'

// The few settings a device reads: the closed list, in its order, each once,
// and nothing a machine holds beside them.

const row = (path: string, value = 'v', was = 's1') => ({ path, value, fallback: '', was })

it('says only the list’s paths, in its order, each once, and drops every other row', () => {
  const said = settingsSaid([
    row('surfaces.web.apns_key', 'MIGTAgEAMBMGByqGSM49'),
    row('surfaces.voice.attention.quiet', '22:00-08:00', 's2'),
    row('surfaces.web.push_details', 'false', 's3'),
    row('surfaces.web.push_details', 'true', 's4'),
  ])
  expect(SettingsSaid.parse(said)).toEqual(said)
  expect(said.settings.map((one) => one.path)).toEqual([...SETTINGS_READ_PATHS])
  expect(said.settings[0]).toMatchObject({ kind: 'flag', value: 'false', was: 's3' })
  expect(said.settings[1]).toMatchObject({ kind: 'hours', value: '22:00-08:00', was: 's2' })
  expect(JSON.stringify(said)).not.toContain('MIGT')
})

it('leaves out a path the machine has not, rather than guessing it', () => {
  expect(settingsSaid([row('surfaces.web.push_details', 'true')]).settings).toHaveLength(1)
  expect(settingsSaid([])).toEqual({ settings: [], why: null })
})

it('leaves out a row it could not say whole, never a longer one cut into it', () => {
  expect(settingsSaid([row('surfaces.web.push_details', 'true', '')]).settings).toEqual([])
})

it('is asked of the machine with nothing in the query, and of nothing else', () => {
  expect(settingsAsked({ task: 'here', query: '', n: null })).toBe(true)
  expect(settingsAsked({ task: 'here', query: 'path=x', n: null })).toBe(false)
  expect(settingsAsked({ task: 'shop/a', query: '', n: null })).toBe(false)
  expect(settingsAsked({ task: 'here', query: '', n: 1 })).toBe(false)
})

it('says the asking device’s happenings in the protocol’s order, and only where it is given them', () => {
  expect(settingsSaid([]).happenings).toBeUndefined()
  const said = settingsSaid([], ['done', 'nonsense', 'wants', 'wants'])
  expect(said.happenings).toEqual(['wants', 'done'])
  expect(SettingsSaid.parse(said)).toEqual(said)
})
