// What an Inbox option changes when the person presses it (`tade_ask`'s
// `sets`): the exact settings, each with its own label, what it is now, what
// it becomes and what it reaches — written on the question's line when it is
// asked, drawn under the option on every surface, and applied as the person's
// own act when they press it.
//
// **A press counts because it is a press on the exact change.** An option's
// words are the asker's, and words naming a setting were the way around
// `namedBy` that rule exists to stop: an agent's text can say anything. What
// is here is not words. It is the change itself, resolved against the config
// when the question was asked and shown as it is, so what the person pressed
// is what is written — never more, never something an option's text implied.
// A press on an option with no changes on it still changes nothing.
//
// **Only the orchestrator's own question carries one.** Read off its first
// `question_asked` line, and only where that line is `by: 'orchestrator'`
// (`askedIn`): an agent's question passed on keeps its first line, whatever
// the orchestrator says passing it, so an agent can never put a change on one.
//
// **A watch is a change too**: `watch:<project>:<watch>`, `on` or `off`, as
// `tade_watch_change` turns one.
//
// Pure: no I/O, no clock, no async.

/** One change an option makes, as it was resolved when the question was asked. */
export interface SetChange {
  /** The setting's path, as `tade_settings` gives it, or a watch's (`watchPath`). */
  path: string
  /** What it becomes, as text; empty is unset. For a watch, `on` or `off`. */
  value: string
  /** What it was when the question was asked: a press finding it otherwise is refused. */
  was: string
  /** The setting's own label (`Setting.title`), or the watch's. */
  title: string
  /** What it reaches, in `tade_settings`' words (`settingReach`'s `because`); empty where it says none. */
  reach: string
}

/** The most changes one option carries: a decision, never a migration. */
export const SETS_MOST = 8

/** How long a path, a value or a label on one may be. */
const PATH_LONGEST = 200
const VALUE_LONGEST = 500
const TITLE_LONGEST = 200
const REACH_LONGEST = 400

/** What names a watch in a project as a change's path. */
const WATCH_AT = /^watch:([^:]+):(.+)$/

/** A watch in a project, as a change's path. */
export function watchPath(project: string, watch: string): string {
  return `watch:${project}:${watch}`
}

/** The watch a change's path names, or null where it names a setting. */
export function watchOf(path: string): { project: string; watch: string } | null {
  const at = WATCH_AT.exec(path)
  return at?.[1] && at[2] ? { project: at[1], watch: at[2] } : null
}

const text = (value: unknown, most: number): string | null =>
  typeof value === 'string' && value.length <= most ? value : null

/** One change off a line, or null where it is not one: a line is read, never trusted to be well made. */
function changeOf(value: unknown): SetChange | null {
  if (typeof value !== 'object' || value === null) return null
  const one = value as Record<string, unknown>
  const path = text(one.path, PATH_LONGEST)
  const now = text(one.value, VALUE_LONGEST)
  const was = text(one.was, VALUE_LONGEST)
  const title = text(one.title, TITLE_LONGEST)
  const reach = text(one.reach, REACH_LONGEST)
  if (!path?.trim() || now === null || was === null || !title?.trim() || reach === null) return null
  return { path, value: now, was, title, reach }
}

/**
 * The changes on each option of a `question_asked` line (`detail.sets`, one
 * list per option, in the options' order), or null where it carries none.
 *
 * All or nothing: a list that does not line up with the options, or a change
 * that is not one, is read as no changes at all — never as some of them, since
 * a press applying part of what was shown is a press applying something else.
 */
export function setsOf(detail: Record<string, unknown>, options: number): SetChange[][] | null {
  const sets = detail.sets
  if (!Array.isArray(sets) || sets.length !== options) return null
  const out: SetChange[][] = []
  for (const each of sets) {
    if (!Array.isArray(each) || each.length > SETS_MOST) return null
    const changes = each.map(changeOf)
    if (changes.some((one) => one === null)) return null
    out.push(changes as SetChange[])
  }
  return out.some((one) => one.length > 0) ? out : null
}

/** A value as a card says it: unset is said, never drawn as nothing. */
function shown(value: string): string {
  return value === '' ? 'unset' : value
}

/**
 * One change, said: `MCP server linear: on → off`. The label is the
 * setting's own, as `tade_settings` and Settings say it.
 */
export function setChangeSays(change: Pick<SetChange, 'title' | 'was' | 'value'>): string {
  return `${change.title}: ${shown(change.was)} → ${shown(change.value)}`
}

/**
 * What an option's changes come to, as a revision a surface answers it at:
 * `open:<digest>`, where an option with none is answered at `open`
 * (`questionRev`). A device that drew the changes was handed this with them
 * and sends it back; one that never drew them sends `open`, and its press is
 * refused rather than applying what it did not show. Not a secret — a check
 * that what was pressed is what was drawn.
 */
export function setsRev(changes: readonly Pick<SetChange, 'path' | 'value' | 'was'>[]): string {
  if (changes.length === 0) return 'open'
  // FNV-1a over the changes, as text: pure, and the same in a browser.
  let hash = 0x811c9dc5
  const said = changes.map((one) => `${one.path}\u0000${one.value}\u0000${one.was}`).join('\u0001')
  for (let at = 0; at < said.length; at++) {
    hash ^= said.charCodeAt(at)
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  return `open:${hash.toString(16).padStart(8, '0')}`
}

/** The changes on option `n` of a question, or none. */
export function setsAt(asked: { sets?: SetChange[][] | null }, n: number | null): SetChange[] {
  return n === null ? [] : (asked.sets?.[n] ?? [])
}

/**
 * What an approval's **Always allow** press changes, or null where none is offered.
 *
 * The one standing yes a machine keeps is `approvals.auto_allow`: tools, by
 * their exact names, that never ask under `policy` (`classifyToolCall` reads
 * it before any tier). So the press is that list with this tool added, shown
 * on the card as the setting's own row says it and applied, like any option's
 * `sets`, only when pressed. There is no rule for one command or one task, and
 * none is made up here.
 *
 * Offered only where it means something and is not a way around a rule:
 * under `policy` (under `bypass` nothing asks), on a `soft` approval — a
 * `hard` one must have its command read back, and a standing yes for its whole
 * tool would make a bare press enough — and for a tool not already listed.
 */
export function alwaysAllowChange(
  approval: { tool: string; tier: string },
  approvals: { mode: string; auto_allow: readonly string[] },
): { tool: string; change: SetChange } | null {
  const tool = approval.tool.trim()
  if (approvals.mode !== 'policy' || approval.tier !== 'soft') return null
  if (!/^[\w.:-]{1,80}$/.test(tool) || approvals.auto_allow.includes(tool)) return null
  return {
    tool,
    change: {
      path: ALWAYS_PATH,
      was: approvals.auto_allow.join(' '),
      value: [...approvals.auto_allow, tool].join(' '),
      title: 'Tools that never ask',
      reach: `every ${tool} call runs without asking you, whatever it runs`,
    },
  }
}

/** The setting an approval's Always allow writes: the machine's own list of tools that never ask. */
export const ALWAYS_PATH = 'approvals.auto_allow'
