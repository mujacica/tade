// A setting's value put into a config held as data: apart from `settings.ts`, so the rows
// that ask what a change would do (`settings-projects.ts`) need nothing of the list they are in.

/**
 * Put a value where it belongs in a config object, making the objects on the
 * way. Empty means "unset", which is how a setting goes back to its default
 * rather than being written down as an empty string.
 */
export function applySetting(config: object, path: string, value: SettingValue): void {
  const parts = path.split('.')
  const last = parts.pop()
  if (!last) return
  let here = config as Record<string, unknown>
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i]!
    const next = here[part]
    if (typeof next === 'string' && i === 2 && parts[0] === 'workers' && parts[1] === 'sizes') {
      here[part] = { model: next }
    } else if (typeof next !== 'object' || next === null) {
      here[part] = {}
    }
    here = here[part] as Record<string, unknown>
  }
  if (value === undefined || value === '') delete here[last]
  else here[last] = value
}

/** What a setting can be written down as. */
export type SettingValue =
  | string
  | number
  | boolean
  | readonly string[]
  | Readonly<Record<string, string | string[]>>
  | undefined
