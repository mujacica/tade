import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import {
  configRefused,
  describeSetting,
  effectsSaid,
  type GroupWrite,
  groupWrites,
  leftOnOwn,
  loadConfig,
  orchestratorsRefused,
  parseSetting,
  refusedSays,
  type Setting,
  type SettingValue,
  settingsOf,
  writeSetting,
} from '@tade/core'
import { heldIn } from '@tade/workbench/config-changes'

export { writeSetting }

import type { Ui } from './screen.ts'

// Changing what Tade has been told, on whatever screen is in front of you.
//
// Lives here rather than in the CLI because the window has to be able to open
// it too: needing to close Tade to change a Tade setting is the kind of
// thing that makes people keep a second terminal open forever.

const DONE = 'done'

/** The rows whose change is the workbench's own act: agents may be running in what they name. */
export const ACTED = /^(?:accounts\.[a-z0-9-]+\.folder|workers\.own_sign_in)$/

/**
 * How a change made here is written down as `config_changed`: by its caller,
 * who knows who is asking and whether it holds the journal — the window into
 * its own, a terminal by the spool (`recordFromShell`). `before` is the config
 * as data before the write (`heldIn`).
 */
export type Written = (
  before: unknown,
  key: string,
  value: SettingValue | undefined,
) => Promise<void>

/**
 * Choose a setting, change it, repeat. Every change is written immediately,
 * and written down (`written`).
 */
export async function editSettings(
  ui: Ui,
  path: string,
  written: Written,
  /** Does a change that is more than a write (`ACTED`), and says what it did. */
  act?: (key: string, value: SettingValue | undefined) => Promise<string>,
): Promise<void> {
  for (;;) {
    const loaded = await loadConfig(path)
    if (!loaded.ok) throw new Error(configRefused(loaded))
    const groups = settingsOf(loaded.config)
    const flat = groups.flatMap((group) =>
      group.settings.map((setting) => ({ group: group.title, setting })),
    )

    const options = [
      ...flat.map(({ group, setting }) => `${group.padEnd(20)} ${describeSetting(setting)}`),
      DONE,
    ]
    const picked = await ui.choose('What would you like to change?', options)
    const chosen = flat[picked]
    if (!chosen) return

    const changed = await change(ui, chosen.setting)
    if (changed === null) continue
    if (ACTED.test(chosen.setting.path)) {
      try {
        if (!act) throw new Error('only this Tade’s own config can have that changed')
        ui.say(await act(chosen.setting.path, changed))
      } catch (err) {
        ui.say(`  ${(err as Error).message}`)
      }
      continue
    }
    const before = heldIn(path)
    const text = existsSync(path) ? readFileSync(path, 'utf8') : ''
    const typed = changed === undefined ? '' : String(changed)
    let shared: GroupWrite[] | null
    try {
      shared = groupWrites(loaded.config, chosen.setting.path, typed)
    } catch (err) {
      ui.say(`  ${err instanceof Error ? err.message : String(err)}`)
      continue
    }
    if (shared !== null) {
      if (shared.length === 0) {
        ui.say('  It is so already.')
        continue
      }
      // Said before anything is written, since what a group change moves is elsewhere.
      const changes = effectsSaid(loaded.config, chosen.setting.path, typed)
      ui.say(changes.length === 0 ? '  No value changes.' : '  What changes:')
      for (const line of changes) ui.say(`    ${line}`)
      if (!(await ui.confirm('Go ahead?', true))) continue
      for (const one of shared) write(path, one.path, one.value)
      const then = await loadConfig(path)
      const stays = then.ok ? leftOnOwn(loaded.config, then.config) : null
      if (stays) {
        writeFileSync(path, text, { mode: 0o600 })
        ui.say(`  ${stays}`)
        continue
      }
      for (const one of shared) await written(before, one.path, one.value)
      ui.say(`${chosen.setting.title}: done`)
      continue
    }
    write(path, chosen.setting.path, changed)
    const now = await loadConfig(path)
    const left = now.ok
      ? (leftOnOwn(loaded.config, now.config) ?? orchestratorsRefused(loaded.config, now.config))
      : null
    if (left) {
      writeFileSync(path, text, { mode: 0o600 })
      ui.say(`  ${left}`)
      continue
    }
    await written(before, chosen.setting.path, changed)
    ui.say(
      changed === undefined
        ? `${chosen.setting.title} back to its default (${chosen.setting.fallback})`
        : `${chosen.setting.title} is now ${String(changed)}`,
    )
  }
}

/** Ask for the new value in whatever way suits it. `null` means never mind. */
async function change(ui: Ui, setting: Setting): Promise<SettingValue | null> {
  ui.say('')
  ui.say(`${setting.title}: ${setting.means}`)

  if (setting.type.kind === 'act')
    return (await ui.confirm(setting.type.press, false)) ? undefined : null
  if (setting.type.kind === 'choice') {
    const options = [...setting.type.options, `leave it (${setting.value || setting.fallback})`]
    const picked = await ui.choose(setting.title, options)
    return picked < setting.type.options.length ? (setting.type.options[picked] ?? null) : null
  }
  if (setting.type.kind === 'flag') {
    return ui.confirm(setting.title, setting.value !== 'false')
  }
  const placeholder = setting.type.kind === 'text' ? setting.type.placeholder : setting.fallback
  const said = await ui.ask(`${setting.title} (blank for ${setting.fallback})`, '')
  if (said === '' && setting.value === '') return null
  const parsed = parseSetting(setting, said)
  if (said !== '' && parsed === undefined) {
    ui.say(`  ${refusedSays(setting, said)} ${placeholder} is the shape of one.`)
    return null
  }
  return parsed
}

/**
 * Add a project to the config, keeping everything else as it was.
 *
 * Its own function rather than a `write` of a dotted path, because a project
 * is two values that only mean something together, and half of one written
 * down is a config that fails to load.
 */
export function addProject(path: string, name: string, root: string): void {
  writeSetting(path, `projects.${name}.root`, root)
}

/**
 * Write one setting back, keeping everything else exactly as it was.
 *
 * Read, change, write: the file belongs to whoever wrote it, so comments and
 * key order survive everything this touches except the one line it changed.
 */
function write(path: string, key: string, value: SettingValue): void {
  writeSetting(path, key, value)
}
