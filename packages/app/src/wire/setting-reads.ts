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

/** The protocol's `settings` read over this machine's own settings. */
export function settingReads(rows: () => readonly SettingGroup[]): WebSettingsReads {
  return {
    async said() {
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
      return JSON.stringify(settingsSaid(found))
    },
  }
}
