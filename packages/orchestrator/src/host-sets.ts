import {
  type Config,
  changeReach,
  clearedByHarness,
  credentialAt,
  modelChosen,
  openedGroup,
  ownProviderMoved,
  parseSetting,
  providerBeside,
  refusedSays,
  SETS_MOST,
  type SetChange,
  type Setting,
  settingsOf,
  WATCH_REACH,
  watchPath,
} from '@tade/core'

// What an option of `tade_ask` changes when the person presses it (`sets`),
// resolved when the question is asked: each change against the row Tade
// offers for it, with its label, what it is now and what it reaches, so the
// card draws exactly what a press applies (`@tade/core`'s `inbox-sets.ts`).
//
// **Refused here, in words, rather than drawn and refused at the press.** A
// change no words reach — a key's value, the machine's name, backups, a
// server's boxes, a project's commands — is never put on a card at all: a
// button that cannot do what it says is worse than no button. And so is one
// whose write would change more than it shows (a model that moves the
// provider beside it, a harness that clears its model): those are said in
// words and changed with `tade_setting_change`, where the person names each.
//
// The window checks every change again at the press (`wire/inbox-sets.ts`):
// what was decided here may have changed by then, and this file runs where
// the model's tools do.

/** One change as the tool takes it: a setting's path and value, a project's setting, or a watch. */
type Asked = Record<string, unknown>

/** Every row a change may name, as `tade_settings` lists them without the extensions' own. */
function rowsOf(config: Config): Setting[] {
  return [...settingsOf(config), openedGroup(config)].flatMap((group) => group.settings)
}

/** What a watch is now in a project: `on`, or `off` where nothing watches or it is paused. */
type WatchState = (watch: string, project: string) => 'on' | 'off'

/**
 * Whether a row takes this value as it will be written: a choice one of its
 * options, a flag a yes or a no. Stricter than `parseSetting`, which leaves a
 * choice to the config's own check at the write — a button on a card must be
 * able to do what it says when it is pressed.
 */
function takes(row: Setting, value: string): boolean {
  const said = value.trim()
  if (said === '') return true
  if (row.type.kind === 'choice') return row.type.options.includes(said)
  if (row.type.kind === 'flag') return /^(?:y|yes|true|on|n|no|false|off)$/i.test(said)
  return parseSetting(row, value) !== undefined
}

/** One change, resolved, or why it cannot be on a card. */
function changeOf(
  one: Asked,
  rows: readonly Setting[],
  config: Config,
  watching: WatchState,
): SetChange {
  if (typeof one.watch === 'string') {
    const watch = one.watch.trim()
    const project = typeof one.project === 'string' ? one.project.trim() : ''
    if (!watch) throw new Error('a watch change names its watch, as tade_watches gives it')
    if (!Object.hasOwn(config.projects, project))
      throw new Error(`${project || 'no project'} is not a project Tade has open: say which`)
    if (typeof one.on !== 'boolean') throw new Error(`say whether ${watch} goes on or off`)
    return {
      path: watchPath(project, watch),
      value: one.on ? 'on' : 'off',
      was: watching(watch, project),
      title: `${watch} watch in ${project}`,
      reach: WATCH_REACH.because,
    }
  }
  const project = typeof one.project === 'string' ? one.project.trim() : ''
  const named = typeof one.setting === 'string' ? one.setting.trim() : ''
  const path = project
    ? `projects.${project}.${named.replace(/^projects\.[a-z0-9-]+\./, '')}`
    : typeof one.path === 'string'
      ? one.path.trim()
      : ''
  if (!path || (project && !named)) throw new Error('a change names a setting by its path')
  const value = typeof one.value === 'string' ? one.value : String(one.value ?? '')
  const row = rows.find((each) => each.path === path)
  const { reach, because } = changeReach(path, row?.value ?? '', value)
  if (credentialAt(path))
    throw new Error(`${row?.title ?? path} is a key's value: no press of an option writes one`)
  if (reach === 'never')
    throw new Error(`${row?.title ?? path} is not mine to change, pressed or said: ${because}`)
  if (!row)
    throw new Error(
      `Tade has no setting called ${path} to put on an option: tade_settings lists them, and an extension's own is changed with tade_setting_change on their words`,
    )
  if (!takes(row, value)) throw new Error(refusedSays(row, value))
  // A write that changes more than the one row shown is said in words instead.
  const beside =
    providerBeside(config, path, value) ??
    (path === 'orchestrator.model' ? ownProviderMoved(config, modelChosen(value).provider) : null)
  if (beside !== null || (row.value !== value && clearedByHarness(path).length > 0))
    throw new Error(
      `${row.title} set to ${value || 'unset'} changes more than itself, so it is not put on an option: ask in words, and change it with tade_setting_change`,
    )
  return { path, value, was: row.value, title: row.title, reach: because }
}

/**
 * The changes on each option, resolved (`question_asked`'s `sets`), or null
 * where the call gave none. Throws, naming the option, for anything that
 * cannot be on a card — never a card with part of what was asked.
 */
export function setsAsked(
  sets: unknown,
  options: readonly string[],
  tade: { config?: Config; schedules?(): readonly SchedulesOf[] },
): SetChange[][] | null {
  if (sets === undefined || sets === null) return null
  if (!Array.isArray(sets) || sets.length !== options.length)
    throw new Error(
      'sets is a list for each option, in the options’ order — an empty list for one that changes nothing',
    )
  const config = tade.config
  if (!config) throw new Error('nothing here holds the settings, so no option may change one')
  const rows = rowsOf(config)
  const watching: WatchState = (watch, project) =>
    (tade.schedules?.() ?? []).some(
      (one) =>
        one.project === project &&
        one.does.kind === 'watch' &&
        one.does.watch === watch &&
        !one.paused,
    )
      ? 'on'
      : 'off'
  const out = sets.map((each, at) => {
    if (!Array.isArray(each)) throw new Error(`sets for option ${at} is a list of changes`)
    if (each.length > SETS_MOST)
      throw new Error(`option ${at} changes more than ${SETS_MOST} settings: split the question`)
    try {
      const changes = each.map((one) => changeOf((one ?? {}) as Asked, rows, config, watching))
      const paths = changes.map((one) => one.path)
      if (new Set(paths).size !== paths.length) throw new Error('it names one setting twice')
      return changes
    } catch (err) {
      throw new Error(
        `Option ${at} (“${options[at]}”): ${err instanceof Error ? err.message : String(err)}`,
      )
    }
  })
  return out.some((one) => one.length > 0) ? out : null
}

/** A schedule as far as whether a watch is on reads one. */
interface SchedulesOf {
  project: string
  paused: boolean
  does: { kind: string; watch?: string }
}
