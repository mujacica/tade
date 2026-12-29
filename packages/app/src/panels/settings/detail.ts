import type { SettingChange, SettingGroup } from '@tade/core'
import { machinePathOf, printable, settingReach } from '@tade/core/pure'
import { Row } from '../../ui.ts'
import { padTo, wrapTo } from '../cells.ts'
import type { PanelContext } from '../context.ts'
import type { Line } from '../frame.ts'
import { pagesOf } from './page.ts'

// One setting in full, opened with `?` (settings redesign §4, "what one
// setting's detail shows"): its control and every project's own answer are
// the page's rows; under them, what it means, its default, when it takes
// effect, who may change it, what was done to it and where it is in the file.

/** Where a detail lives and what it is called: `['Projects', 'What agents push']`. */
export function detailTitle(path: string, groups: readonly SettingGroup[]): [string, string] {
  const all = groups.flatMap((group) => group.settings)
  const setting = all.find((one) => one.path === path)
  const machine = setting ? (machinePathOf(setting) ?? setting.path) : path
  const base = all.find((one) => one.path === machine) ?? setting
  const page = pagesOf(groups).find((one) =>
    one.sections.some((section) => section.settings.some((row) => row.path === machine)),
  )
  return [page?.title ?? '', base?.title ?? path]
}

/** What the journal says was done to the setting a detail is open on, once it has been read. */
export type HistoryShown = readonly SettingChange[] | 'reading' | 'unavailable'

/** Who may change it, as `settingReach` says, in words. */
const REACH_SAID = {
  open: 'you · Tade, whenever it is asked',
  asked: 'you · Tade on your words',
  never: 'you, and only you',
} as const

/** One change, as the history line says it: `by Tade on your words · 12-21`. */
function changeSaid(change: SettingChange): string {
  const who =
    change.by === 'orchestrator' ? (change.said ? 'Tade on your words' : 'Tade') : change.by
  return `${who} · ${change.at.slice(5, 10)}`
}

/** The lines under a setting's detail. */
export function detailLines(path: string, ctx: PanelContext, form: number): Line[] {
  const { skin } = ctx
  const all = ctx.settings.flatMap((group) => group.settings)
  const setting = all.find((one) => one.path === path)
  if (!setting)
    return [new Row(form, skin).space().text('That setting is gone.', skin.hint).build()]
  const machine =
    all.find((one) => one.path === (machinePathOf(setting) ?? setting.path)) ?? setting
  const name = 15
  const room = Math.max(8, form - name - 3)
  const out: Line[] = []
  const fact = (label: string, text: string, most = 3) => {
    wrapTo(printable(text), room, most).forEach((piece, at) => {
      out.push(
        new Row(form, skin)
          .space()
          .text(padTo(at === 0 ? label : '', name), skin.hint)
          .space()
          .text(piece)
          .build(),
      )
    })
  }
  fact('What it means', machine.means)
  // What `r` goes back to, said as the web page's reset says it (`↺ Default: off`).
  const reset = setting.value !== '' && !setting.answered ? ' · r resets to it' : ''
  fact('↺ Default', `${machine.fallback === '' ? 'nothing set' : machine.fallback}${reset}`, 2)
  if (setting.answered) fact('Comes from', setting.answered.by, 1)
  fact('Takes effect', machine.live ? 'now' : 'when Tade starts again', 1)
  fact('Who may change', REACH_SAID[settingReach(path).reach], 1)
  fact('History', historySaid(ctx.settingHistory ?? null), 2)
  fact('In the file', `${setting.path}  in  ${ctx.configPath}`, 2)
  return out
}

function historySaid(history: HistoryShown | null): string {
  if (history === null || history === 'reading') return 'reading the journal…'
  if (history === 'unavailable') return 'could not read the journal'
  if (history.length === 0) return 'never changed through Tade'
  const [last] = history
  const many = history.length === 1 ? '1 change' : `${history.length} changes`
  return last ? `${many}; last by ${changeSaid(last)}` : many
}
