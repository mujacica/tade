import type { SettingGroup } from '@tade/core'
import { SETTINGS_READ_PATHS, settingsSaid } from '@tade/protocol/settings'
import type { WebSettingsReads } from '@tade/web/reads'
import { settingRev } from './web-plain-settings.ts'

// The few settings a device draws, as `tade/1` reads them (`settings`,
// `@tade/protocol`'s `settings.ts`): **the rows this machine's own Settings
// draws** (`Settings.reachable`), each with the revision its `set` checks
// (`settingRev`), so a phone writes one through the very path the window's
// Settings writes and a stale screen is refused there. Only that file's closed
// list is ever said — none of it a key — and a row this machine does not have
// is left out rather than guessed.

/**
 * The protocol's `settings` read over this machine's own settings, and — where
 * it is given `happenings` and a device asked — which transitions that device
 * chose to be told about (`web-push.ts`'s `happeningsOf`): its own, never
 * another's.
 */
export function settingReads(
  rows: () => readonly SettingGroup[],
  happenings?: (device: string) => readonly string[],
): WebSettingsReads {
  return {
    async said(device) {
      const wanted = new Set<string>(SETTINGS_READ_PATHS)
      const found = rows().flatMap((group) =>
        group.settings
          .filter((one) => wanted.has(one.path) && one.scope === undefined)
          .map((one) => ({
            path: one.path,
            value: one.value,
            fallback: one.fallback,
            was: settingRev(group, one),
          })),
      )
      const chose =
        happenings === undefined || device === undefined ? undefined : happenings(device)
      return JSON.stringify(settingsSaid(found, chose))
    },
  }
}
