import type { Setting, SettingGroup } from '@tade/core'
import { SettingsSaid } from '@tade/protocol/settings'
import { expect, it } from 'vitest'
import { settingReads } from '../../src/wire/setting-reads.ts'
import { settingRev } from '../../src/wire/web-plain-settings.ts'

// The laptop's `settings` read: the rows its own Settings draws, each with the
// revision `set` checks, kept to the protocol's list.

const one = (path: string, value: string, over: Partial<Setting> = {}): Setting => ({
  path,
  title: path,
  means: '',
  value,
  fallback: 'true',
  type: { kind: 'flag' },
  live: true,
  ...over,
})

const groups: SettingGroup[] = [
  {
    id: 'away',
    title: 'Away',
    about: '',
    settings: [
      one('surfaces.web.apns_key', 'MIGTAgEAMBMGByqGSM49AgEGCCqGSM49', {
        type: { kind: 'text', placeholder: '' },
      }),
      one('surfaces.web.push_details', 'false'),
    ],
  } as SettingGroup,
  {
    id: 'voice',
    title: 'Voice',
    about: '',
    settings: [
      one('surfaces.voice.attention.quiet', '23:00-07:00', {
        type: { kind: 'hours' },
        fallback: 'none',
      }),
      // A project's override of the same path is never the machine's own.
      one('surfaces.voice.attention.quiet', '01:00-02:00', { scope: 'shop' }),
    ],
  } as SettingGroup,
]

it('says the list’s rows with the was set checks, and nothing else the machine holds', async () => {
  const body = await settingReads(() => groups).said()
  const said = SettingsSaid.parse(JSON.parse(body))
  expect(said.settings).toEqual([
    {
      path: 'surfaces.web.push_details',
      kind: 'flag',
      value: 'false',
      fallback: 'true',
      was: settingRev(
        groups[0] as SettingGroup,
        (groups[0] as SettingGroup).settings[1] as Setting,
      ),
    },
    {
      path: 'surfaces.voice.attention.quiet',
      kind: 'hours',
      value: '23:00-07:00',
      fallback: 'none',
      was: settingRev(
        groups[1] as SettingGroup,
        (groups[1] as SettingGroup).settings[0] as Setting,
      ),
    },
  ])
  expect(body).not.toContain('MIGT')
  expect(body).not.toContain('apns')
  expect(body).not.toContain('01:00')
})
