import { pageBy } from '../frame.ts'
import { close, type PanelOutcome, scrolled, stay } from '../outcome.ts'

// What the orchestrator left in the background, as a modal in the middle of
// the window (`view.ts` draws it): each job running with what it is for, a
// command or a helper, how long against its limit, the last line it printed
// and a Stop; then those that ended lately, with how. Pressed from the strip's
// `⧗ N in background`; escape closes it. What a press does is here.

export interface BackgroundPanel {
  kind: 'background'
  /** Lines of the list scrolled past. */
  scroll: number
  busy: false
}

export function backgroundPanel(): BackgroundPanel {
  return { kind: 'background', scroll: 0, busy: false }
}

/** Escape or enter closes it; the arrows read down the list. */
export function backgroundKey(panel: BackgroundPanel, key: string | undefined): PanelOutcome {
  if (key === 'escape' || key === 'enter') return close
  const by = pageBy(key)
  return by === null ? stay(panel) : scrolled(panel, by)
}

/** `close`, or `stop:<id>`: the job is stopped by whoever carries the panel out. */
export function backgroundClick(panel: BackgroundPanel, control: string): PanelOutcome {
  if (control === 'close') return close
  if (control.startsWith('stop:')) return { panel, submit: true, choice: control.slice(5) }
  return stay(panel)
}
