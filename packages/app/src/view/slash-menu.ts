import { matchActions } from '../commands.ts'
import type { Frame } from '../frame.ts'
import type { Hit } from '../hits.ts'
import type { AppState } from '../model.ts'
import { BAR } from '../scrollbar.ts'
import type { Skin } from '../skin.ts'
import { blank, fit, type Pointer, Row } from '../ui.ts'
import { widthOf } from '../width.ts'
import { mentionEmpty, mentionRows } from './mentions.ts'
import { barBeside } from './rows.ts'

// The menu that opens over the conversation or a thread while a line is being typed: the commands
// and skills after a `/`, and who can be asked after an `@`. One drawing and one way through both.
//
// Pure, like every region.

/** One row of the menu, drawn but for its pick, and what it counts as where it is out of view. */
export interface MenuRow {
  text: string
  kind: 'command' | 'skill' | 'name'
}

/**
 * What is below the menu's window, said on its last row: how many more, and of which kind, since
 * the skills come after every command and a list that ends at the room it has reads as the whole
 * of it. `↓ 12 skills`, `↓ 3 commands · 12 skills`, and `↑ 4` before it where rows went off the top.
 */
export function menuMore(above: number, below: readonly Pick<MenuRow, 'kind'>[]): string {
  const parts: string[] = []
  for (const kind of ['command', 'skill', 'name'] as const) {
    const n = below.filter((one) => one.kind === kind).length
    if (n > 0) parts.push(`${n} ${kind}${n === 1 ? '' : 's'}`)
  }
  const down = parts.length > 0 ? `↓ ${parts.join(' · ')}` : ''
  const up = above > 0 ? `↑ ${above}` : ''
  return [up, down].filter((one) => one !== '').join('   ')
}

/**
 * The menu in `room` rows, best first and drawn from the foot up. Where there are more than the
 * room it is a window over them that follows the pick (`menuPick`, moved by the arrows) and the
 * wheel, a bar beside it, and its last row saying what is out of view (`menuMore`).
 */
export function lineMenu(
  state: AppState,
  frame: Frame,
  width: number,
  room: number,
  skin: Skin,
  pointer: Pointer,
): { text: string; hits: Hit[] }[] {
  const { mention } = frame
  const found: MenuRow[] = mention
    ? mentionRows(frame, skin)
    : matchActions(state, state.dictation ?? '', frame.slashSkills).map((action) => {
        const line = `${action.name.padEnd(10)} ${action.about}`
        return {
          text: action.ready ? line : skin.hint(line),
          kind: action.skill ? 'skill' : 'command',
        }
      })
  const rows: { text: string; hits: Hit[] }[] = []
  if (room <= 0) return rows
  const pick = Math.min(state.menuPick, Math.max(0, found.length - 1))
  // A name is picked by enter from the first row, so the first is lit; a command only once moved to.
  const lit = (i: number) => i === pick && (mention !== undefined || state.menuPick > 0)
  const drawn = (one: MenuRow, i: number, w: number) => {
    const text = `${lit(i) ? '›' : ' '}${one.text}`
    return fit(lit(i) ? skin.selected(text) : text, w)
  }
  if (found.length <= room) {
    const lines = found.map((one, i) => drawn(one, i, width))
    if (found.length === 0)
      lines.push(fit(skin.hint(mention ? mentionEmpty(mention) : '  no command like that'), width))
    for (let gap = room - lines.length; gap > 0; gap--) rows.push(blank(width))
    for (const text of lines) rows.push({ text, hits: [] })
    return rows
  }
  // A row for what is out of view, and a column for the bar.
  const shown = Math.max(1, room - 1)
  const inner = width - BAR
  const top = Math.max(
    0,
    Math.min(found.length - shown, Math.max(pick - shown + 1, Math.min(state.menuTop, pick))),
  )
  const window = found
    .slice(top, top + shown)
    .map((one, i) => ({ text: drawn(one, top + i, inner), hits: [] }))
  rows.push(
    ...barBeside(
      window,
      { total: found.length, shown, offset: top, rows: shown },
      'menu',
      inner,
      state,
      skin,
      { at: top },
    ),
  )
  const more = menuMore(top, found.slice(top + shown))
  const keys = 'arrows to pick · tab or enter to choose'
  const line = new Row(width, skin, pointer).space().text(more, skin.hint)
  if (line.used + widthOf(keys) + 4 <= width) line.right((r) => r.text(keys, skin.hint).space())
  rows.push(line.build())
  return rows
}
