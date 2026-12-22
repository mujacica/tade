import type { Wiring } from '../../src/wire/context.ts'
import { Settings, type SettingsDeps } from '../../src/wire/settings.ts'
import type { AwayDeps } from '../../src/wire/web.ts'

// The settings half of the away harness: the window's own `Settings` subject
// behind the away view, and the home's file it writes.
//
// **Its own file for the reason `away-lifecycle.ts` is**: a different subject,
// and the harness at the length a file is allowed to be.
//
// **The door is the real one.** A carry from another machine or a page that
// connects a source writes through `Settings.write`, which writes the home's
// `config.yaml`, reads it back, hands the new config to the window and writes
// `config_changed` — a stand-in that answered *saved* would be the kindest
// fixture there is.

/**
 * What the Settings subject asks of the rest of the window, and nothing of it
 * here: no accounts, no models, no microphone.
 */
const NOTHING_ELSE: SettingsDeps = {
  loadAccounts: () => {},
  refreshModels: () => Promise.resolve(),
  lookAtWhatIsInstalled: () => {},
  tellThinking: () => Promise.resolve(null),
  moveThinker: () => {},
  setupChanged: () => {},
  openSetup: () => false,
  silence: () => {},
  ask: () => {},
  accountAction: () => Promise.resolve(),
  updateAction: () => Promise.resolve(),
  testMicrophone: () => Promise.resolve(),
  openFile: () => Promise.resolve(),
  copy: () => Promise.resolve(false),
  releases: () => false,
  holdSleep: () => {},
  // Nothing to follow: the harness builds the listener itself, so a setting
  // written through this door does not bring it up or down.
  away: () => ({ follow: () => {}, carry: () => Promise.resolve() }),
}

/**
 * The window's settings, as the away subject is handed them.
 *
 * `writeKey` is the harness's own, and deliberately **not** `Settings.writeKey`:
 * the notification tests depend on a key written to the file and not handed to
 * the window, which is the direction that makes such a test fail rather than
 * pass (`away-harness.ts` has the argument).
 */
export function settingsDoor(wire: Wiring, writeKey: AwayDeps['settings']['writeKey']) {
  const door = new Settings(wire, NOTHING_ELSE)
  return {
    rows: () => door.rows(),
    reachable: () => door.reachable(),
    write: (path: string, value: string, by?: string) => door.write(path, value, by),
    writeKey,
    changed: () => door.changed(),
    history: (path: string) => door.history(path),
  }
}

/**
 * The window's own `Settings.writeKey`, as a carry from another machine is
 * written through it: read back, handed to the window and written down.
 */
export function realWriteKey(wire: Wiring): AwayDeps['settings']['writeKey'] {
  const door = new Settings(wire, NOTHING_ELSE)
  return (key, value, was, how) => door.writeKey(key, value, was, how)
}
