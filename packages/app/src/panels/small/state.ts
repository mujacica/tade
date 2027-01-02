import {
  type ChannelOwner,
  KEY_BINDINGS,
  NUMBER_MODIFIERS,
  ownerNamed,
  TADE,
} from '@tade/core/pure'
import { pastedText } from '@tade/input'
import type { Panel } from '../../panels.ts'
import { pageBy } from '../frame.ts'
import { close, type PanelOutcome, scrolled, stay, typed } from '../outcome.ts'

// The panels that are one question each.
//
// Eight of them — a confirmation, a line of text asked for, the shortcuts
// sheet — none over a hundred lines of state and none
// with anything the others need. A folder apiece would be indirection for its
// own sake, so they share one, and the threshold is the plan's: a panel gets a
// folder of its own when its two halves pass about 250 lines.

/** What removing a worktree would lose, checked from its contents when the question opens. */
export interface RemovalWork {
  /** Uncommitted paths in the worktree itself; null where git could not read them. */
  changes: readonly { path: string; mark: string }[] | null
  /** Whether its HEAD has content its base lacks; null where git could not compare them. */
  unique: boolean | null
  /** The commits its base lacks, by id and subject, where it has any. */
  missing?: string | null
  branch: string | null
  base: string | null
  problem: string | null
}

/** Asked before anything that cannot be undone. */
export interface ConfirmRemovePanel {
  kind: 'confirm-remove'
  task: string
  /**
   * The document this task produced that nobody has read, as a clause — or
   * null where there is none.
   *
   * Said, never asked about: the document is kept in the project's documents
   * folder when the task goes, so it is a fact about the agent somebody is
   * closing and no reason by itself to stop and ask.
   */
  unread: string | null
  /**
   * Nothing has said it is finished (`task_done`): where it is, in a few
   * words, and whether its agent is still running — or absent for a task that
   * is finished. A press of `×` on one is never a silent removal: the question
   * says so, and offers what it probably meant instead.
   */
  unfinished?: { said: string; running: boolean } | null
  /** It works in the project's checkout, which removing it leaves alone. */
  shared?: boolean
  /** The commits it made that local main lacks, in a sentence, for one that shares the checkout. */
  offMain?: string | null
  /** Its own worktree's loss, absent for a shared checkout or another machine. */
  work?: RemovalWork
  field: RemoveAnswer
  busy: boolean
  /** On another machine that has not said what came of it: what is being checked, said while it is. */
  checking?: string | null
  error: string | null
}

export const REMOVE_UNFINISHED = 'Nothing has said it is finished:'
export const REMOVE_UNMERGED = "Its worktree has work that isn't merged:"
export const REMOVE_UNKNOWN = 'Tade could not check whether its work is already merged:'
export const REMOVE_SHARED = "Its work is in the project's checkout, which stays."
export const REMOVE_OFF_MAIN = "Not all of its work is on the project's own branch:"
export const REMOVE_CLEAN = 'Nothing in it is unmerged.'
export const REMOVE_KEPT = 'All of it is kept: bring it back from the to-do list.'
export const REMOVE_KEPT_UNKNOWN = 'What is missing there is kept first, or nothing is removed.'
export const CLOSE_KEPT = 'What main lacks is kept: bring it back from the to-do list.'
export const REMOVE_DOCUMENT = 'It produced a document nobody has read yet, which is kept:'

/** The one sentence the away view says of removing a shared-checkout agent: both of the window's lines in one. */
export const REMOVE_SHARED_KEEPS = 'Takes it off the list. Its work and conversation stay.'

/** Whether git could not rule out losing work, which is a reason to ask rather than call it clean. */
export function removalUnknown(panel: Pick<ConfirmRemovePanel, 'shared' | 'work'>): boolean {
  const work = panel.work
  return (
    panel.shared !== true &&
    work !== undefined &&
    (work.problem !== null || work.changes === null || work.unique === null)
  )
}

/** What its base lacks of its commits, in a sentence with its full stop. */
export const lacksSaid = (work: RemovalWork | undefined): string =>
  work?.missing
    ? `${work.base ?? 'Its base'} doesn't have ${work.missing}.`
    : `Its branch has changes that ${work?.base ?? 'its base'} doesn't have.`

/** What becomes of work a removal would otherwise lose, or null where there is none (`kept.ts`). */
export function removalKeeps(panel: Pick<ConfirmRemovePanel, 'shared' | 'work'>): string | null {
  if (!removalWarns(panel)) return null
  return removalUnknown(panel) ? REMOVE_KEPT_UNKNOWN : REMOVE_KEPT
}

/** Whether the content check found work to warn about, or could not rule it out. */
export function removalWarns(panel: Pick<ConfirmRemovePanel, 'shared' | 'work'>): boolean {
  if (panel.shared === true || panel.work === undefined) return false
  return (
    removalUnknown(panel) || (panel.work.changes?.length ?? 0) > 0 || panel.work.unique === true
  )
}

/**
 * Whether removing an agent asks first — the window's `×` and the away view's
 * Remove alike, so the two cannot drift: only where the shared content check
 * found work that would be lost, could not rule it out, local main lacks commits
 * it made, or nothing said the agent is finished. An unread document is kept, so it never causes a question.
 */
export function removeAsks(
  panel: Pick<ConfirmRemovePanel, 'unfinished' | 'shared' | 'work' | 'offMain'>,
): boolean {
  return removalWarns(panel) || !!panel.unfinished || !!panel.offMain
}

/**
 * The window's Remove question as the away view asks it: its lines, whether it
 * asks at all (`anyway`, by `removeAsks`), and which other answers it offers.
 * Where it does not ask, a page removes at once with a moment to undo it.
 */
export function removeQuestionOf(panel: ConfirmRemovePanel): {
  lines: string[]
  anyway: boolean
  resume: boolean
  finish: boolean
} {
  const shared = panel.shared === true
  const work = panel.work
  const changes = !shared && work?.changes ? work.changes.length : 0
  const unique = !shared && work?.unique === true
  const unknown = removalUnknown(panel)
  const warns = removalWarns(panel)
  const keeps = removalKeeps(panel)
  const answers = removeAnswers(panel)
  const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`
  return {
    lines: [
      ...(panel.unfinished ? [REMOVE_UNFINISHED.replace(/:$/, '.')] : []),
      ...(unknown ? [`${REMOVE_UNKNOWN} ${work?.problem ?? 'git gave no answer.'}`] : []),
      ...(changes > 0 ? [`${REMOVE_UNMERGED} ${plural(changes, 'uncommitted change')}.`] : []),
      ...(unique ? [lacksSaid(work)] : []),
      ...(keeps ? [keeps] : []),
      ...(panel.offMain ? [`${REMOVE_OFF_MAIN} ${panel.offMain}.`] : []),
      ...(!warns && !shared ? [REMOVE_CLEAN] : []),
      ...(panel.unread ? [REMOVE_DOCUMENT.replace(/:$/, '.')] : []),
      shared ? REMOVE_SHARED_KEEPS : removingKeeps(false),
    ],
    anyway: removeAsks(panel),
    resume: answers.includes('resume'),
    finish: answers.includes('finish'),
  }
}

export function removingKeeps(shared: boolean): string {
  return shared
    ? 'Takes it off the list; the checkout and the conversation stay.'
    : 'Deletes the worktree and branch; the conversation stays.'
}

/** The answers to removing an agent: keep it, pick it back up, say it is finished, or remove it. */
export type RemoveAnswer = 'keep' | 'resume' | 'finish' | 'remove'

/**
 * The answers this question offers, in the order the keyboard walks them: a
 * finished agent's is keep or remove; an unfinished one's adds picking it back
 * up — where nothing is running — and saying it is finished.
 */
export function removeAnswers(panel: ConfirmRemovePanel): RemoveAnswer[] {
  if (!panel.unfinished) return ['keep', 'remove']
  return panel.unfinished.running
    ? ['keep', 'finish', 'remove']
    : ['keep', 'resume', 'finish', 'remove']
}

/**
 * Asked before closing every agent that has finished at once. Always asked,
 * however little each one would lose: a button that empties the list without
 * a word is one nobody presses twice.
 */
export interface CloseDonePanel {
  kind: 'close-done'
  /** The tasks it would close, as the list names them. */
  tasks: string[]
  /**
   * Of those, the ones whose produced document nobody has read.
   *
   * Named before the press, and said to be kept: this button is the one that
   * destroyed six at once when a document lived in its task's folder, which
   * is why the panel says so rather than leaving anybody to wonder.
   */
  unread: string[]
  field: 'keep' | 'remove'
  busy: boolean
  error: string | null
}

/**
 * One line of text asked for: a note, a branch name. What it is for decides
 * what the words become, and a note can be about this project or everything.
 */
export interface PromptPanel {
  kind: 'prompt'
  purpose:
    | 'note'
    | 'edit-note'
    /**
     * The headline over a note in the window: `target` is the note, when it
     * was said and what it said joined by a NUL. The only way one is written
     * for a note that was taken before anybody wrote one.
     */
    | 'note-headline'
    | 'rename-branch'
    | 'rename-terminal'
    | 'rename-lane'
    | 'run-command'
    | 'rename-agent'
    /** The model or the account an agent on another machine runs on: `target` is its id here (`there.ts`). */
    | 'model-there'
    | 'account-there'
    | 'rename-schedule'
    /** What queued work's agent is told when it starts: `target` is the task. */
    | 'queue-retell'
    /**
     * What a project is called on screen: `target` is its name, which is its
     * id and which this never changes.
     */
    | 'rename-project'
    /** An account to add: `target` is its harness and its kind, joined by a NUL. */
    | 'account-name'
    /** An API-key account's key: `target` is the account. Never drawn as typed. */
    | 'account-key'
    /** An account's folder, empty for the one Tade makes: `target` is the account. */
    | 'account-folder'
    /** An account to add in a folder the person has, `name folder`: `target` is the harness. */
    | 'account-in-folder'
    /** A custom endpoint to add, `name address`: `target` is the harness. */
    | 'account-endpoint'
    /** Where a custom endpoint is and what it runs, `address model`: `target` is the account. */
    | 'account-endpoint-at'
    /** One header a custom endpoint is sent, `Name: value`: `target` is the account. */
    | 'account-header'
    /** The folder the own sign-in's label moves to, `name folder` where it has none: `target` is the harness. */
    | 'account-move-own'
    /** What a harness's own sign-in is called: `target` is the harness. */
    | 'account-own-name'
    | 'account-rename'
    /**
     * A sentence for an agent on another machine, sent as its `steer`:
     * `target` is the machine and its task there, joined by a NUL.
     */
    | 'steer-there'
    /**
     * What a new agent on another machine is for: its task's words and what it
     * is told first. `target` is the machine and its project there, joined by a NUL.
     */
    | 'new-there'
    /**
     * A note about a project on another machine, told there: `target` is the
     * machine and its project there, joined by a NUL.
     */
    | 'note-there'
    /** A channel to make in the Threads place: its name. */
    | 'channel-new'
    /** A channel's new name: `target` is its key. */
    | 'channel-rename'
    /** A follow rule for a channel, `task tade release-*`: `target` is its key. */
    | 'channel-follow'
    /** A topic thread to start in the place open: its title. */
    | 'thread-new-in'
    /** A thread's new title: `target` is its key. */
    | 'thread-rename'
    /** A place to show a thread in as well: `target` is the thread's key. */
    | 'thread-link'
    /** A topic's new home, from its Move…: `target` is its key. */
    | 'thread-move'
    /** An automation posting into a place or thread, as `/every` says it: `target` is where. */
    | 'automation-every'
    /** A watch telling into a place or thread, as `/watch` says it: `target` is where. */
    | 'automation-watch'
  /**
   * The terminal or agent it is about, for renaming one or running a command
   * in it; for a note being changed, when it was said and what it said, joined
   * by a NUL.
   */
  target?: string
  /**
   * For a note: everything known about it besides its words, so the page that
   * changes one is also the page that reads it whole.
   */
  note?: NoteKnown
  title: string
  /** What the field is, said before it. */
  label: string
  text: string
  /** Nothing typed is an answer: it takes away what was there. */
  empty?: boolean
  /** The headers a custom endpoint is sent now, by name alone: a value is a credential. */
  headers?: readonly string[]
  /** A note that is about every project, not the one you are in. */
  everywhere: boolean
  /** For a new channel, where there are several orchestrators: those it may belong to. */
  owners?: readonly ChannelOwner[]
  /** Whose the new channel is, once somebody chose: until then, as its name says. */
  owner?: string
  busy: boolean
  error: string | null
}

/** Whose a channel being made is: the one chosen, else the one its name says, else Tade's. */
export function ownerPicked(panel: Pick<PromptPanel, 'owners' | 'owner' | 'text'>): string {
  return panel.owner ?? ownerNamed(panel.owners ?? [], panel.text) ?? TADE
}

/** Finding text in a terminal's scrollback, from the bottom up. */
export interface FindPanel {
  kind: 'find'
  /** The terminal's lane id. */
  terminal: string
  query: string
  /** Which match is shown, counting from the newest. */
  index: number
  busy: false
}

export function findPanel(terminal: string, query = '', index = 0): FindPanel {
  return { kind: 'find', terminal, query, index, busy: false }
}

/**
 * Asked before throwing work away (`discard`), or before a project's link is
 * changed (`link`): what the machine said it would do, and the press that does
 * it while that is still true (`wire/project-links.ts`).
 */
export interface ConfirmPanel {
  kind: 'confirm'
  purpose: 'discard' | 'link'
  task: string | null
  /** The file, for a discard; the project, for a link. */
  path: string
  /** A link's: what the machine said, in its words, and the press, as JSON. */
  says?: string
  press?: string
  /** The panel it was opened over, put back however it closes, as a menu's is. */
  back?: Panel
  /** Keep is where the keyboard starts; the other button is the one that throws work away. */
  field: 'keep' | 'remove'
  busy: boolean
  error: string | null
}

/**
 * Forgetting a linked Tade Server on this machine, asked first: linking it
 * again takes a code and the person's passkey at its desk, so a stray press
 * must not be what does it. Nothing on the server is deleted either way.
 */
export interface ForgetServerPanel {
  kind: 'forget-server'
  /** What this machine calls it. */
  server: string
  /** Keep is where the keyboard starts; the other button forgets it. */
  field: 'keep' | 'remove'
  busy: boolean
  error: string | null
}

/** The question before a linked server is forgotten here. */
export function forgetServerPanel(server: string): ForgetServerPanel {
  return { kind: 'forget-server', server, field: 'keep', busy: false, error: null }
}

/** A custom off MCP server removed only after its exact deletion was read. */
export interface RemoveServerPanel {
  kind: 'remove-server'
  server: string
  title: string
  rev: string
  /** The whole deletion, including what stays and that no environment variable is deleted. */
  what: string
  back?: Panel
  field: 'keep' | 'remove'
  busy: boolean
  error: string | null
}

export function removeServerPanel(
  server: string,
  title: string,
  rev: string,
  what: string,
  back?: Panel,
): RemoveServerPanel {
  return {
    kind: 'remove-server',
    server,
    title,
    rev,
    what,
    ...(back ? { back } : {}),
    field: 'keep',
    busy: false,
    error: null,
  }
}

/**
 * What is known about a note besides its words: the headline it was given,
 * what it is about, who said it and when. When it was said and what it said
 * are together what names a note; nothing else about it is unique.
 */
export interface NoteKnown {
  at: string
  /** The headline written beside it when it was taken, if anybody wrote one. */
  summary: string | null
  /** A task id, a project name, or null when it is about everything. */
  scope: string | null
  /** More tasks or projects the same words are about. */
  also?: readonly string[]
  /** Where it came from: `voice`, `window`, `cli`, `orchestrator`. */
  by: string
  /** The machine it was taken on, where that is another one: said here, where somebody asked. */
  from?: string
}

/** Writing the headline a note is read by, for a note that has none or a worse one. */
export function noteHeadlinePanel(note: NoteKnown, said: string): PromptPanel {
  return {
    ...promptPanel(
      'note-headline',
      'Headline',
      'WHAT IT IS ABOUT AND WHAT IT DOES',
      note.summary ?? '',
    ),
    target: `${note.at}\u0000${said}`,
  }
}

/** A note, read whole and changed from the same page: its words are the field. */
export function notePanel(note: NoteKnown, said: string): PromptPanel {
  return {
    ...promptPanel('edit-note', 'Note', 'NOTE', said),
    target: `${note.at}\u0000${said}`,
    note,
  }
}

/**
 * What is known about a note, in the words a page says it in: what it is
 * about, and who said it when — and on which machine, where that was another
 * one, which a note's own page is the one place in the window to say. `when`
 * is the moment as the window says moments, since only the window knows which
 * clock a person is reading.
 */
export function noteFacts(note: NoteKnown, when: string): { about: string; said: string } {
  const who =
    note.by === 'orchestrator'
      ? 'the orchestrator'
      : note.by === 'voice' || note.by === 'window' || note.by === 'cli'
        ? 'you'
        : note.by && note.by !== 'unknown'
          ? note.by
          : 'somebody'
  return {
    about:
      note.scope === null
        ? 'About everything'
        : `About ${[note.scope, ...(note.also ?? [])].join(', ')}`,
    said: `Said by ${who}${note.from ? ` on ${note.from}` : ''} · ${when}`,
  }
}

export function promptPanel(
  purpose: PromptPanel['purpose'],
  title: string,
  label: string,
  text = '',
): PromptPanel {
  return {
    kind: 'prompt',
    purpose,
    title,
    label,
    text,
    everywhere: false,
    busy: false,
    error: null,
  }
}

/**
 * The keys Tade keeps, and where they are changed: Settings has no page of
 * them, because a key is looked for where keys are listed (`isAPage`).
 */
export interface KeysPanel {
  kind: 'keys'
  /** Which of `SHEET_KEYS` the keyboard is on. */
  row: number
  /** Lines of the sheet scrolled past: thirty of them, on a terminal that may have fourteen. */
  scroll: number
  /** Whether the sheet follows the row the keyboard is on, until you scroll it. */
  following: boolean
  /** Waiting for a key to be pressed for the row at `path`, and the one pressed so far. */
  capture: { path: string; key: string | null } | null
  /** What the last change did, or why it did not happen. */
  saved: string | null
  error: string | null
  busy: false
}

/** The sheet, on the key at `path` where one is named: search opens it there. */
export function keysPanel(path = ''): KeysPanel {
  return {
    kind: 'keys',
    row: Math.max(
      0,
      SHEET_KEYS.findIndex((one) => one.path === path),
    ),
    scroll: 0,
    following: path !== '',
    capture: null,
    saved: null,
    error: null,
    busy: false,
  }
}

/** One key the sheet lists and changes. */
export interface SheetKey {
  /** The setting it is, written by the one write every setting goes through. */
  path: string
  title: string
  /** What it does, beside its caps; empty where the sheet says it some other way. */
  means: string
  fallback: string
  /** Held with 1–9: a modifier chosen from `NUMBER_MODIFIERS` rather than a key pressed. */
  modifier?: true
  /** Claimed only while it means something, so a letter is fine (`KeyBinding.printable`). */
  printable?: true
}

const WINDOW_KEYS = 'surfaces.window.keys'

/** Every key the sheet lists, in its order: the window's own. */
export const SHEET_KEYS: readonly SheetKey[] = [
  {
    path: `${WINDOW_KEYS}.agent_by_number`,
    title: 'Agent by number',
    means: 'the agent in that place in the sidebar',
    fallback: 'ctrl',
    modifier: true,
  },
  {
    path: `${WINDOW_KEYS}.project_by_number`,
    title: 'Project by number',
    means: 'the project in that place along the top',
    fallback: 'ctrl+shift',
    modifier: true,
  },
  ...KEY_BINDINGS.map(
    (binding): SheetKey => ({
      path: `${WINDOW_KEYS}.${binding.key}`,
      title: binding.title,
      means: binding.means,
      fallback: binding.fallback,
      ...(binding.printable ? { printable: true as const } : {}),
    }),
  ),
]

/** What a sheet key is set to now, as `surfaces.window.keys` has it. */
export function boundTo(key: SheetKey, bindings: Readonly<Record<string, string>>): string {
  return bindings[key.path.slice(WINDOW_KEYS.length + 1)] || key.fallback
}

/** Closing, when closing would stop something. */
export interface QuitPanel {
  kind: 'quit'
  field: 'cancel' | 'quit'
  busy: false
}

/**
 * Reloading: when reloading would stop something, and when Tade itself was
 * updated in this window — `updated` says what it moved to, since the window
 * runs the one it opened on until it reloads, and whether the driver's lanes
 * outlive a reload, which is a fact about the driver and not about the moment.
 */
export interface ReloadPanel {
  kind: 'reload'
  field: 'cancel' | 'reload'
  busy: false
  updated?: { to: string; survives: boolean }
}

/** What `X` in the AGENTS heading asks first, with the agents it would close in it. */
export function closeDonePanel(
  tasks: readonly string[],
  unread: readonly string[] = [],
): CloseDonePanel {
  return {
    kind: 'close-done',
    tasks: [...tasks],
    unread: [...unread],
    field: 'keep',
    busy: false,
    error: null,
  }
}

export function confirmRemovePanel(
  task: string,
  unread: string | null = null,
  about: Pick<ConfirmRemovePanel, 'unfinished' | 'shared' | 'work' | 'offMain'> = {},
): ConfirmRemovePanel {
  // Keep is where the keyboard starts: enter on a question like this should
  // be the answer that loses nothing.
  return {
    kind: 'confirm-remove',
    task,
    unread,
    ...(about.unfinished ? { unfinished: about.unfinished } : {}),
    ...(about.shared ? { shared: true } : {}),
    ...(about.offMain ? { offMain: about.offMain } : {}),
    ...(about.work ? { work: about.work } : {}),
    field: 'keep',
    busy: false,
    error: null,
  }
}

/**
 * Removing an agent, by key: tab and the arrows walk its answers, enter gives
 * the one lit. Keep closes; resume and finish are answers of their own, carried
 * as the choice; remove is what the question was about.
 */
export function confirmRemoveKey(panel: ConfirmRemovePanel, key: string | undefined): PanelOutcome {
  // Being checked on another machine may take a minute, which nobody is held to.
  if (panel.busy) return key === 'escape' && checking(panel) ? close : stay(panel)
  if (key === 'escape') return close
  const answers = removeAnswers(panel)
  const at = Math.max(0, answers.indexOf(panel.field))
  if (key === 'tab' || key === 'right' || key === 'shift+tab' || key === 'left') {
    const by = key === 'tab' || key === 'right' ? 1 : -1
    return stay({ ...panel, field: answers[(at + by + answers.length) % answers.length] ?? 'keep' })
  }
  if (key === 'enter') return answer(panel, answers[at] ?? 'keep')
  return stay(panel)
}

function answer(panel: ConfirmRemovePanel, choice: RemoveAnswer): PanelOutcome {
  if (choice === 'keep') return close
  // Asked for already: a second press on it would be a second ask.
  if (panel.busy || !removeAnswers(panel).includes(choice)) return stay(panel)
  return {
    panel: { ...panel, field: choice, busy: true, error: null },
    submit: true,
    ...(choice === 'remove' ? {} : { choice }),
  }
}

/** Removing an agent, by its buttons. */
export function confirmRemoveClick(panel: ConfirmRemovePanel, control: string): PanelOutcome {
  return (['keep', 'resume', 'finish', 'remove'] as const).includes(control as RemoveAnswer)
    ? answer(panel, control as RemoveAnswer)
    : stay(panel)
}

/** Typing narrows; enter and ↑ go to an older match, ↓ to a newer one. */
export function findKey(
  panel: FindPanel,
  key: string | undefined,
  data: string,
  found: number,
): PanelOutcome {
  if (key === 'escape') return close
  const count = Math.max(1, found)
  if (key === 'enter' || key === 'up') return stay({ ...panel, index: (panel.index + 1) % count })
  if (key === 'down') return stay({ ...panel, index: (panel.index - 1 + count) % count })
  if (key === 'backspace')
    return stay({ ...panel, query: [...panel.query].slice(0, -1).join(''), index: 0 })
  if (key === 'ctrl+u') return stay({ ...panel, query: '', index: 0 })
  const text = typed(data, key)
  return text ? stay({ ...panel, query: panel.query + text, index: 0 }) : stay(panel)
}

function savePrompt(panel: PromptPanel): PanelOutcome {
  if (panel.text.trim() === '' && panel.purpose !== 'account-folder' && !panel.empty) {
    const said =
      panel.purpose === 'note'
        ? 'Write the note first.'
        : panel.purpose === 'note-headline'
          ? 'Write the headline first.'
          : panel.purpose === 'run-command'
            ? 'Type the command first.'
            : panel.purpose === 'account-move-own' || panel.purpose === 'account-in-folder'
              ? 'Say the folder.'
              : panel.purpose === 'account-endpoint'
                ? 'Say its name and its address.'
                : panel.purpose === 'account-endpoint-at'
                  ? 'Say its address.'
                  : panel.purpose === 'account-header'
                    ? 'Say the header, as Name: value.'
                    : panel.purpose === 'account-key'
                      ? 'Paste the key.'
                      : 'Give it a name.'
    return stay({ ...panel, error: said })
  }
  return { panel: { ...panel, busy: true, error: null }, submit: true, choice: 'save' }
}

/** Typing, and enter to keep it. A paste arrives whole; tab turns a note's scope. */
export function promptKey(panel: PromptPanel, key: string | undefined, data: string): PanelOutcome {
  if (panel.busy) return key === 'escape' ? close : stay(panel)
  if (key === 'escape') return close
  if (key === 'enter') return savePrompt(panel)
  if (key === 'tab' && panel.purpose === 'note')
    return stay({ ...panel, everywhere: !panel.everywhere })
  if (panel.owners && (key === 'tab' || key === 'shift+tab' || key === 'down' || key === 'up')) {
    const ids = panel.owners.map((one) => one.id)
    const by = key === 'tab' || key === 'down' ? 1 : -1
    const at = (ids.indexOf(ownerPicked(panel)) + by + ids.length) % ids.length
    return stay({ ...panel, owner: ids[at] ?? TADE })
  }
  if (key === 'backspace') return stay({ ...panel, text: [...panel.text].slice(0, -1).join('') })
  if (key === 'ctrl+u') return stay({ ...panel, text: '' })
  if (key === 'space') return stay({ ...panel, text: `${panel.text} `, error: null })
  // Two headers pasted would be joined into one, its value wrong and never drawn.
  if (panel.purpose === 'account-header' && /[\r\n]/.test((pastedText(data) ?? '').trim()))
    return stay({ ...panel, error: 'One header at a time.' })
  const text = typed(data, key)
  // Branch names have no spaces, so a space typed into one is a dash.
  const typedText = panel.purpose === 'rename-branch' ? text.replace(/\s/g, '-') : text
  return typedText ? stay({ ...panel, text: panel.text + typedText, error: null }) : stay(panel)
}

/** Whether what was asked for is being checked on another machine (`ConfirmRemovePanel.checking`). */
function checking(panel: ConfirmRemovePanel): boolean {
  return panel.checking != null
}

export function confirmKey(
  panel: ConfirmPanel | CloseDonePanel | ForgetServerPanel | RemoveServerPanel,
  key: string | undefined,
): PanelOutcome {
  if (panel.busy) return stay(panel)
  if (key === 'escape') return closedTo(panel)
  if (key === 'tab' || key === 'shift+tab' || key === 'left' || key === 'right') {
    return stay({ ...panel, field: panel.field === 'keep' ? 'remove' : 'keep' })
  }
  if (key === 'enter') {
    return panel.field === 'keep'
      ? closedTo(panel)
      : { panel: { ...panel, busy: true, error: null }, submit: true }
  }
  return stay(panel)
}

/** A key written from the sheet: the setting and what it is now, for the window to carry out. */
export function keyWrite(path: string, value: string): string {
  return `${path}\u0000${value}`
}

/** The write the sheet hands the window, and the sheet with nothing open on it. */
const written = (panel: KeysPanel, path: string, value: string): PanelOutcome => ({
  panel: { ...panel, capture: null, error: null, saved: null },
  submit: true,
  choice: keyWrite(path, value),
})

/** The modifier one step along from what is held now: ← and → walk them. */
function nextModifier(now: string, by: number): string {
  const all: readonly string[] = NUMBER_MODIFIERS
  const at = Math.max(0, all.indexOf(now))
  return all[(at + by + all.length) % all.length] ?? now
}

/**
 * The shortcuts sheet: ↑↓ walk its keys, enter changes the one you are on —
 * pressing the key you want is the whole of choosing it, as on every other
 * key Tade asks for — and page keys read down it, the wheel's own move. Esc
 * closes it, or puts back a key half chosen.
 */
export function keysKey(
  panel: KeysPanel,
  key: string | undefined,
  bindings: Readonly<Record<string, string>> = {},
): PanelOutcome {
  if (panel.capture) {
    if (key === 'escape') return stay({ ...panel, capture: null })
    if (key === 'enter' && panel.capture.key)
      return written(panel, panel.capture.path, panel.capture.key)
    if (key && key !== 'enter') return stay({ ...panel, capture: { ...panel.capture, key } })
    return stay(panel)
  }
  if (key === 'escape') return close
  const last = SHEET_KEYS.length - 1
  if (key === 'down' || key === 'up') {
    const row = Math.max(0, Math.min(last, panel.row + (key === 'down' ? 1 : -1)))
    return stay({ ...panel, row, following: true })
  }
  const here = SHEET_KEYS[panel.row]
  if (here?.modifier && (key === 'left' || key === 'right' || key === 'enter'))
    return written(panel, here.path, nextModifier(boundTo(here, bindings), key === 'left' ? -1 : 1))
  if (here && key === 'enter')
    return stay({ ...panel, capture: { path: here.path, key: null }, saved: null, error: null })
  // Space throws nothing here, so it reads on as it does on every sheet.
  const by = pageBy(key)
  return by === null || key === 'down' || key === 'up' ? stay(panel) : scrolled(panel, by)
}

/** A click on the sheet: a key's caps to change it, and the asking box's own buttons. */
export function keysClick(
  panel: KeysPanel,
  control: string,
  bindings: Readonly<Record<string, string>> = {},
): PanelOutcome {
  const [verb = '', ...rest] = control.split(':')
  const arg = rest.join(':')
  switch (verb) {
    case 'capture': {
      const row = SHEET_KEYS.findIndex((one) => one.path === arg)
      const here = SHEET_KEYS[row]
      if (!here) return stay(panel)
      const on = { ...panel, row, following: true }
      return here.modifier
        ? written(on, here.path, nextModifier(boundTo(here, bindings), 1))
        : stay({ ...on, capture: { path: here.path, key: null }, saved: null, error: null })
    }
    case 'capture-use':
      return panel.capture?.key
        ? written(panel, panel.capture.path, panel.capture.key)
        : stay(panel)
    case 'capture-suggest':
      return panel.capture
        ? stay({ ...panel, capture: { ...panel.capture, key: arg } })
        : stay(panel)
    case 'capture-cancel':
      return stay({ ...panel, capture: null })
    default:
      return stay(panel)
  }
}

export function quitKey(panel: QuitPanel, key: string | undefined): PanelOutcome {
  if (key === 'escape') return close
  if (key === 'tab' || key === 'left' || key === 'right') {
    return stay({ ...panel, field: panel.field === 'cancel' ? 'quit' : 'cancel' })
  }
  if (key === 'enter')
    return panel.field === 'cancel' ? close : { panel, submit: true, choice: 'quit' }
  return stay(panel)
}

export function quitClick(panel: QuitPanel, control: string): PanelOutcome {
  if (control === 'cancel') return close
  if (control === 'quit') return { panel, submit: true, choice: 'quit' }
  if (control === 'where') return { panel, submit: true, choice: 'where' }
  return stay(panel)
}

export function reloadKey(panel: ReloadPanel, key: string | undefined): PanelOutcome {
  if (key === 'escape') return close
  if (key === 'tab' || key === 'left' || key === 'right') {
    return stay({ ...panel, field: panel.field === 'cancel' ? 'reload' : 'cancel' })
  }
  if (key === 'enter')
    return panel.field === 'cancel' ? close : { panel, submit: true, choice: 'reload' }
  return stay(panel)
}

export function reloadClick(panel: ReloadPanel, control: string): PanelOutcome {
  if (control === 'cancel') return close
  if (control === 'reload') return { panel, submit: true, choice: 'reload' }
  return stay(panel)
}

export function findClick(panel: FindPanel, control: string, found: number): PanelOutcome {
  const count = Math.max(1, found)
  if (control === 'close') return close
  if (control === 'older') return stay({ ...panel, index: (panel.index + 1) % count })
  if (control === 'newer') return stay({ ...panel, index: (panel.index - 1 + count) % count })
  return stay(panel)
}

export function promptClick(panel: PromptPanel, control: string): PanelOutcome {
  if (control === 'cancel') return close
  if (control === 'save') return savePrompt(panel)
  if (control === 'everywhere') return stay({ ...panel, everywhere: !panel.everywhere })
  if (control.startsWith('owner:') && panel.owners)
    return stay({ ...panel, owner: control.slice('owner:'.length) })
  // A note's own page does what its menu does: have its words, take it back,
  // or write the headline it is read by.
  if (panel.note && (control === 'copy' || control === 'forget' || control === 'headline'))
    return { panel, submit: true, choice: control }
  return stay(panel)
}

/** The three panels that ask before doing something: keep it, or go ahead. */
export function confirmClick(
  panel: ConfirmPanel | CloseDonePanel | ForgetServerPanel | RemoveServerPanel,
  control: string,
): PanelOutcome {
  if (control === 'keep') return closedTo(panel)
  // Asked for already: a second press on it would be a second ask.
  if (panel.busy) return stay(panel)
  if (control === 'remove') return { panel: { ...panel, busy: true, error: null }, submit: true }
  return stay(panel)
}

/** Closed: back to the panel it was opened over, where it was opened over one. */
function closedTo(
  panel: ConfirmPanel | CloseDonePanel | ForgetServerPanel | RemoveServerPanel,
): PanelOutcome {
  const back = panel.kind === 'confirm' || panel.kind === 'remove-server' ? panel.back : undefined
  return back === undefined ? close : { panel: back, submit: false }
}
