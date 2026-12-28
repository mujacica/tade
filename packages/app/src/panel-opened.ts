import type { EventInput } from '@tade/core'
import type { Panel } from './panels.ts'

// The one transition that means a TUI panel was opened, rather than merely
// drawn again with new facts. Settings' categories are pages of their own;
// scrolling, typing and a refresh inside every other panel are not opens.

export interface OpenedPanel {
  panel: string
  category?: string
}

const categoryOf = (panel: Panel): string =>
  panel.kind === 'settings' ? panel.requested || panel.category : panel.kind

const samePage = (was: Panel, next: Panel): boolean =>
  was.kind === next.kind && categoryOf(was) === categoryOf(next)

/** The panel a state transition opened, or null where it did not open one. */
export function openedPanel(was: Panel | null, next: Panel | null): OpenedPanel | null {
  if (next === null || (was !== null && samePage(was, next))) return null
  // A menu can float over the panel it came from. Coming back to that panel
  // is closing the menu, not opening the underlying page a second time.
  if (was?.kind === 'menu' && was.back !== undefined && samePage(was.back, next)) return null
  return {
    panel: next.kind,
    ...(next.kind === 'settings' ? { category: categoryOf(next) } : {}),
  }
}

/** The journal line for that transition. The caller appends after the write. */
export function panelOpenEvent(
  was: Panel | null,
  next: Panel | null,
  surface: 'tui' | 'away' = 'tui',
): EventInput | null {
  const opened = openedPanel(was, next)
  return opened === null ? null : { type: 'panel_opened', detail: { ...opened, surface } }
}
