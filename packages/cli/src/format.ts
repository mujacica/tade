import { homedir } from 'node:os'
import {
  type AgentSignal,
  type Finished,
  markOf,
  printable,
  setupSaid,
  type Workspace,
} from '@tade/core'

// Human-readable `tade status`. Terse on purpose: one line per task, one
// summary line per group of untracked sessions. A reason can be what an agent
// asked to run, read out of its transcript, so it is printed as text.

export function formatStatus(
  ws: Workspace,
  finished: ReadonlyMap<string, Finished> = new Map(),
): string[] {
  const lines: string[] = []
  const width = Math.max(
    8,
    ...ws.projects.flatMap((p) => p.tasks.map((t) => t.id.length - p.name.length - 1)),
  )
  for (const p of ws.projects) {
    lines.push(`${p.name}${p.tasks.length === 0 && p.untracked.length === 0 ? '  (no tasks)' : ''}`)
    for (const t of p.tasks) {
      const name = t.id.slice(p.name.length + 1).padEnd(width)
      const flag = t.stalled ? ' ⚠' : ''
      const sized = t.size ? ` · size: ${t.size}` : ''
      // Finished as the journal says, by the window's own rule (`markOf`): an
      // agent idle after tade_done is done, and one put back to work is working.
      const done = finished.get(t.id)
      if (done && markOf({ state: t.state, reason: t.reason, finished: done }) === 'done') {
        const said = done.summary ? ` · ${printable(done.summary)}` : ''
        lines.push(`  ${name}  ${'done'.padEnd(7)}  finished${sized}${said}`)
        continue
      }
      lines.push(`  ${name}  ${t.state.padEnd(7)}  ${printable(t.reason)}${sized}${flag}`)
      // How its worktree's setup ended, where that is something to know.
      const setup = t.setup ? setupSaid(t.setup) : null
      if (setup) lines.push(`  ${' '.repeat(width)}  ${printable(setup)}`)
    }
    if (p.untracked.length > 0) lines.push(`  + ${sessions(p.untracked)} outside Tade`)
  }
  if (ws.elsewhere.length > 0) {
    const where = [...new Set(ws.elsewhere.map((s) => printable(tilde(s.cwd))))]
      .slice(0, 3)
      .join(', ')
    lines.push(`elsewhere: ${sessions(ws.elsewhere)} (${where})`)
  }
  if (lines.length === 0) lines.push('no projects')
  if (ws.warnings.length > 0) {
    lines.push(
      `${ws.warnings.length} warning${ws.warnings.length === 1 ? '' : 's'} (--json for details)`,
    )
  }
  return lines
}

function sessions(list: AgentSignal[]): string {
  const byTurn = new Map<string, number>()
  for (const s of list) {
    const k = `${s.provider} ${s.turn === 'unknown' ? 'active' : s.turn}`
    byTurn.set(k, (byTurn.get(k) ?? 0) + 1)
  }
  const parts = [...byTurn].map(([k, n]) => (n > 1 ? `${n}× ${k}` : k))
  return `${list.length} session${list.length === 1 ? '' : 's'}: ${parts.join(', ')}`
}

function tilde(p: string): string {
  const h = homedir()
  return p === h || p.startsWith(`${h}/`) ? `~${p.slice(h.length)}` : p
}
