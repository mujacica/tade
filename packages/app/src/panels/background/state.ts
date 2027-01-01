import type { JobShown } from '@tade/core/pure'
import { pageBy } from '../frame.ts'
import { close, type PanelOutcome, scrolled, stay } from '../outcome.ts'

// What the orchestrator left in the background, as a modal in the middle of
// the window (`view.ts` draws it): each job running with what it is for, a
// command or a helper, how long against its limit, the last line it printed
// and a Stop; then those that ended lately, with how. Pressed from the strip's
// `⧗ N in background`; escape closes it.
//
// **Each opens to what it is exactly**: a command to its whole line and what it
// prints, followed as it is printed; a helper to what it was asked, with its own
// thread a press away. Escape is back to the list. What a press does is here;
// reading the opened one is `wire/job-open.ts`.

export interface BackgroundPanel {
  kind: 'background'
  /** Lines of the list, or of the opened one, scrolled past. */
  scroll: number
  busy: false
  /** The job the keyboard is on in the list, by its id; null before a key was pressed. */
  chosen: string | null
  /** The opened job's id; null is the list. */
  open: string | null
  /** On the list, the choice is kept in view; on an opened one, its newest line is. */
  following: boolean
  /** The opened command's whole line is in the body, in place of what it printed. */
  whole: boolean
}

/** A job as the keyboard goes through them, in the order they are drawn. */
export type BackgroundRow = Pick<JobShown, 'id' | 'outcome'>

/** What of the opened one a key needs: the thread a helper works in, and whether it runs. */
export interface BackgroundOpen {
  thread: string | null
  running: boolean
}

export function backgroundPanel(): BackgroundPanel {
  return {
    kind: 'background',
    scroll: 0,
    busy: false,
    chosen: null,
    open: null,
    following: false,
    whole: false,
  }
}

function opened(panel: BackgroundPanel, id: string): PanelOutcome {
  return {
    panel: { ...panel, chosen: id, open: id, scroll: 0, following: true, whole: false },
    submit: true,
    choice: `open:${id}`,
  }
}

const back = (panel: BackgroundPanel): PanelOutcome =>
  stay({ ...panel, open: null, scroll: 0, following: true, whole: false })

const asked = (panel: BackgroundPanel, choice: string): PanelOutcome => ({
  panel,
  submit: true,
  choice,
})

/**
 * The list: the arrows choose a job, enter opens it, escape closes the modal.
 * An opened one: the arrows read it, `end` follows its newest line again, `s`
 * stops it, enter goes to a helper's thread, and escape is the list again.
 */
export function backgroundKey(
  panel: BackgroundPanel,
  key: string | undefined,
  rows: readonly BackgroundRow[] = [],
  on: BackgroundOpen | null = null,
): PanelOutcome {
  if (panel.open === null) {
    if (key === 'escape') return close
    const at = rows.findIndex((one) => one.id === panel.chosen)
    if (key === 'enter') {
      const row = rows[Math.max(0, at)]
      return row ? opened(panel, row.id) : close
    }
    if (key === 'up' || key === 'down') {
      const to = at < 0 ? 0 : Math.max(0, Math.min(rows.length - 1, at + (key === 'up' ? -1 : 1)))
      return stay({ ...panel, chosen: rows[to]?.id ?? null, following: true })
    }
    const by = pageBy(key)
    return by === null ? stay(panel) : scrolled(panel, by)
  }
  if (key === 'escape' || key === 'left') return back(panel)
  if (key === 'enter' && on?.thread) return asked(panel, `thread:${on.thread}`)
  if (key === 's' && on?.running) return asked(panel, `stop:${panel.open}`)
  if (key === 'end') return stay({ ...panel, following: true })
  if (key === 'home') return scrolled(panel, Number.NEGATIVE_INFINITY)
  const by = pageBy(key)
  return by === null ? stay(panel) : scrolled(panel, by)
}

/**
 * `close`, `back`, `open:<id>`; `whole`, the command or what it printed; `follow`,
 * its newest line again. `stop:<id>`, `thread:<key>` and `earlier:<id>` are carried
 * out by the window.
 */
export function backgroundClick(panel: BackgroundPanel, control: string): PanelOutcome {
  if (control === 'close') return close
  if (control === 'back') return back(panel)
  if (control === 'follow') return stay({ ...panel, following: true })
  if (control === 'whole')
    return stay({ ...panel, whole: !panel.whole, scroll: 0, following: panel.whole })
  if (control.startsWith('open:')) return opened(panel, control.slice(5))
  if (/^(stop|thread|earlier):/.test(control)) {
    const earlier = control.startsWith('earlier:')
    return asked(earlier ? { ...panel, scroll: 0, following: false } : panel, control)
  }
  return stay(panel)
}
