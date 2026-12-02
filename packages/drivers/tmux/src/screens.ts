// Which of the screens on a lane sets its size.
//
// A lane has one size and may be on several screens at once: the window of the
// Tade whose lane it is, and any number of terminals attached to it (a pane of
// a window on another machine). **The screen a person last used sets it**, and
// when that one goes, the one used before it does:
//
// - A terminal is used by attaching it, by a key or the pointer in it, and by
//   it growing or shrinking.
// - Tade's own window is used where its Tade says so (`ResizeOptions.used`):
//   somebody typed at the lane in it. Being opened, laid out again or turned to
//   another tab is not using it, and a window nobody sits at (`tade serve`)
//   never is. That is what drew an agent as a small box in somebody's pane: a
//   `tade serve` started again behind an attached terminal told the lane the
//   size it lays itself out at, and the terminal, which had not changed size,
//   had nothing to put it back with.
//
// Asked of tmux on the poll that is already made, and held in memory only: a
// Tade started again finds the terminals still there, and keeps the one the
// lane already fills.

/** A lane's size, or a terminal's. */
export interface Size {
  cols: number
  rows: number
}

/** A terminal looking at a lane's window, as tmux lists it. */
export interface Viewer extends Size {
  /** Its client's pid, which is its own for as long as it is attached. */
  id: string
  /** The window it is on, like `@3`. */
  window: string
  /** When a key last came from it, by the server's clock, to the second. */
  activity: number
}

const CLIENT = 'client'

/** The rows tmux's own status line takes from a terminal: none where the pane is embedded. */
const STATUS_ROWS = '#{?#{==:#{status},off},0,#{?#{==:#{status},on},1,#{status}}}'

/** The rows of the client's terminal that a lane is drawn in. */
export const ROOM = `#{e|-|:#{client_height},${STATUS_ROWS}}`

/** One row of `list-clients -F` per terminal: told apart from a pane's row by its first word. */
export const VIEWER_FORMAT = [
  CLIENT,
  '#{window_id}',
  '#{client_pid}',
  '#{client_width}',
  ROOM,
  '#{client_activity}',
  '#{client_flags}',
].join('|')

/**
 * The terminal a `VIEWER_FORMAT` row is, or null where the row is something
 * else or the terminal has no say: a program driving tmux rather than a
 * terminal, or one that asked to be left out of sizing.
 */
export function viewerFrom(row: string): Viewer | null {
  const [kind, window = '', id = '', cols = '', rows = '', activity = '', flags = ''] =
    row.split('|')
  if (kind !== CLIENT || window === '' || id === '') return null
  if (/control-mode|ignore-size/.test(flags)) return null
  const one = { id, window, cols: Number(cols), rows: Number(rows), activity: Number(activity) }
  const whole = [one.cols, one.rows, one.activity].every(Number.isInteger)
  return whole && one.cols > 0 && one.rows > 0 ? one : null
}

export function sameSize(a: Size, b: Size): boolean {
  return a.cols === b.cols && a.rows === b.rows
}

interface Seen extends Viewer {
  /** When it was last used, by the clock the looks are made by. */
  used: number
}

/** The screens on one lane. */
export class Screens {
  /** The size its own Tade draws it at, where that has said one. */
  private own: Size | null = null
  private ownUsed = Number.NEGATIVE_INFINITY
  /** The terminals on it at the last look, by id; null before the first. */
  private seen: Map<string, Seen> | null = null
  private setBy: 'own' | 'viewer' | null = null

  /** Its own Tade draws it at `size`; `used`, because somebody just used it there. */
  drawnAt(size: Size, used: boolean, now: number): void {
    this.own = size
    if (used) this.ownUsed = now
  }

  /**
   * The size the lane should be, with these terminals on it and at `actual`
   * now; null where nothing says, which leaves it.
   */
  look(viewers: readonly Viewer[], actual: Size, now: number): Size | null {
    const before = this.seen
    const next = new Map<string, Seen>()
    for (const one of viewers) {
      const was = before?.get(one.id)
      const moved = was && (was.activity !== one.activity || !sameSize(was, one))
      // One that came since the last look is used now. At the first look there
      // is no telling, so it is as used as tmux says.
      const used = was && !moved ? was.used : before ? now : one.activity * 1_000
      next.set(one.id, { ...one, used })
    }
    if (before === null) keepFilled(next, actual)
    this.seen = next
    const last = lastUsed(next)
    if (last === null) {
      // Left alone unless a terminal was setting it until now: a size somebody
      // gave the window by hand is theirs.
      const left = this.setBy === 'viewer'
      this.setBy = null
      return left ? this.own : null
    }
    this.setBy = this.own !== null && this.ownUsed >= last.used ? 'own' : 'viewer'
    return this.setBy === 'own' ? this.own : { cols: last.cols, rows: last.rows }
  }

  /** The size to leave the lane at as its Tade closes: the terminal's that is left, or null for as it is. */
  left(): Size | null {
    const last = this.setBy === 'own' && this.seen ? lastUsed(this.seen) : null
    return last && { cols: last.cols, rows: last.rows }
  }
}

/** Of several, the last used. */
function lastUsed(seen: ReadonlyMap<string, Seen>): Seen | null {
  let last: Seen | null = null
  for (const one of seen.values()) if (last === null || one.used >= last.used) last = one
  return last
}

/** At a first look, the terminal the lane already fills is the one that set it. */
function keepFilled(seen: Map<string, Seen>, actual: Size): void {
  const last = lastUsed(seen)
  let fills: Seen | null = null
  for (const one of seen.values()) {
    if (sameSize(one, actual) && (fills === null || one.used >= fills.used)) fills = one
  }
  if (last && fills) seen.set(fills.id, { ...fills, used: last.used + 1 })
}
