import { pageBy } from '../frame.ts'
import { close, type PanelOutcome, scrolled, stay } from '../outcome.ts'

// One thing an agent said or did, read in place: what search found (`AGENTS SAID`), with what
// came either side of it in that agent's record, so a line found is a line read in its context.
//
// It holds which event it is and nothing of what is in it. What is in it is asked of the thread
// agents' records are read on when it opens (`wire/said-panel.ts`), cleaned there, and drawn
// beside this in `view.ts`. Read-only: going to the agent is one button.

export interface SaidPanel {
  kind: 'said'
  /** Whose record. */
  task: string
  /** The event's number in it. */
  n: number
  /** What was looked for, lit where it is said. */
  query: string
  scroll: number
  /** Whether the body keeps the event found in view; scrolling it yourself stops that. */
  following: boolean
  /** It is being read. The panel says so rather than looking empty. */
  busy: boolean
  /** Why there is nothing to show, when the read failed. */
  problem: string | null
}

export function saidPanel(task: string, n: number, query: string): SaidPanel {
  return { kind: 'said', task, n, query, scroll: 0, following: true, busy: true, problem: null }
}

/** Nothing to answer: it reads, the arrows read down it, and enter goes to the agent. */
export function saidKey(panel: SaidPanel, key: string | undefined): PanelOutcome {
  if (key === 'escape') return close
  if (key === 'enter') return { panel, submit: true, choice: 'agent' }
  const by = pageBy(key)
  return by === null ? stay(panel) : scrolled({ ...panel, following: false }, by)
}

export function saidClick(panel: SaidPanel, control: string): PanelOutcome {
  if (control === 'close') return close
  if (control === 'agent') return { panel, submit: true, choice: 'agent' }
  return stay(panel)
}
