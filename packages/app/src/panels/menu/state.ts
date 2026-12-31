import {
  type ChannelOwner,
  OWN_SIGN_IN_SHORT,
  signsInAs,
  THINKING_LEVELS,
  windowUsed,
} from '@tade/core/pure'
import type { WorkerCapabilities } from '@tade/harnesses-core'
import { type Offer, offer } from '@tade/harnesses-core/offer'
import type { Panel } from '../../panels.ts'
import type { StartSizeChoice } from '../../start-size.ts'
import { type PanelOutcome, stay } from '../outcome.ts'
import type { AccountShown } from '../settings/accounts.ts'

// What can be done with the thing you right-clicked, as a list to pick from.
//
// Every menu in the window is one of these: a list of items somebody built for
// the subject it is about, and one panel that draws them all. The drawing is
// beside this in `view.ts`.

/** What a menu is for: an agent, a file or folder in FILES, a changed file, or the branch. */
export type MenuSubject =
  | { kind: 'task'; task: string }
  /** Relative to the folder FILES is showing. */
  | { kind: 'file'; path: string; folder: boolean }
  /** A changed file; `task` is null for the project's own checkout. */
  | { kind: 'change'; task: string | null; path: string }
  | { kind: 'branch' }
  /** A terminal's tab. */
  | { kind: 'terminal'; id: string }
  /** The `+` at the end of the lower pane's tabs: what to open there. */
  | { kind: 'bottom-new' }
  /** The lower pane's Threads tab, on the thread it shows. */
  | { kind: 'thread-tab'; thread: string }
  /** What a thread's own agent runs on, or a draft's (`draft`): the model chip's menu (design §5.3). */
  | { kind: 'thread-model'; thread: string }
  /** Who answers in a thread from now on. */
  | { kind: 'thread-answers'; thread: string }
  /** Who answers in a channel: its next message alone (`next`), or every new thread in it, a setting. */
  | { kind: 'channel-answers'; channel: string; next: boolean }
  /** Whose a channel is, given to another orchestrator. */
  | { kind: 'channel-owner'; channel: string }
  /**
   * Who works for one orchestrator, from its tab at the foot: an item an agent, each with its
   * mark and where it stands, and choosing one opens that agent's own menu — the overview away
   * draws beside the conversation (`team-screen.js`), as a list.
   */
  | { kind: 'team'; orchestrator: string }
  /** The documents agents wrote (`wire/documents.ts`), over whose: a scope's id, `p:` and a project, or ''. */
  | { kind: 'documents'; of: string }
  /**
   * A project's link being made or changed on Settings › Projects, one choice at a time
   * (`wire/project-links.ts`): `step` is what this menu asks, `chosen` what was asked before.
   */
  | {
      kind: 'project-link'
      project: string
      /** The link changed, from 1, or 0 for a new one on `account`. */
      row: number
      account: string
      step: 'model' | 'thinking' | 'work'
      chosen: { model?: string; thinking?: string }
    }
  /** Pictures dropped or pasted on the window, waiting to be given to someone. */
  | { kind: 'images'; paths: string[] }
  /** Which account an agent runs as: `current` empty for its harness's own sign-in. */
  | { kind: 'account'; task: string; current: string }
  /** A shell beside an agent, in its pane. */
  | { kind: 'lane'; task: string; lane: string; name: string }
  /** A note, named by when it was said and what it said. */
  | { kind: 'note'; at: string; text: string }
  /** How hard an agent thinks: `current` as it last said, or what new agents are given. */
  | { kind: 'thinking'; task: string; current: string | null }
  /**
   * Who on the linked Tade Server a share just made here is handed to
   * (`wire/links.ts`): `share` is its id in this machine's store.
   */
  | { kind: 'share-with'; share: string }
  /** A schedule in the SMART QUEUE. */
  | { kind: 'schedule'; id: string }
  | { kind: 'schedule-size'; id: string; choices: readonly StartSizeChoice[] }
  | { kind: 'queue-size'; id: string; choices: readonly StartSizeChoice[] }
  | { kind: 'proposal-size'; key: string; choices: readonly StartSizeChoice[] }
  | { kind: 'agent-size'; task: string; choices: readonly StartSizeChoice[] }
  | { kind: 'new-agent-size'; project: string; intent: string; choices: readonly StartSizeChoice[] }
  /** A project's tab along the top. `project` is its name, which is its id. */
  | { kind: 'project'; project: string }
  /**
   * The projects the row along the top had no room for. `hidden` is them, in
   * the order the tabs are arranged in: which ones those are is the drawing's
   * to say, so the drawing says it (`tabsShown`, `view/top.ts`). `on` names
   * this machine where the row is standing on another one, and they are every
   * project here.
   */
  | { kind: 'projects'; hidden: string[]; on?: string }
  /** Another machine's name along the top: its projects, each one a place to stand. */
  | { kind: 'machine'; machine: string }
  /** A project's tab on another machine, along the top: what that machine lets be done to it. */
  | { kind: 'remote-project'; machine: string; project: string }
  /**
   * Which model an agent on another machine runs on, from the list that
   * machine's own menu for it offers: `id` is its id here (`there.ts`).
   */
  | { kind: 'model-there'; id: string }
  /**
   * Where the `+` opens what it opens, once there is a second machine: this
   * one first — or, `on` a machine you stand on alone, only its projects.
   */
  | { kind: 'new-where'; what: 'agent'; on?: string }
  /**
   * A file, a folder, a change or the branch in a project on another machine
   * you stand in: its FILES, CHANGES and GIT, as the side there named them
   * (`wire/remote-disk.ts`).
   */
  | {
      kind: 'disk-there'
      machine: string
      what: 'file' | 'folder' | 'change' | 'branch'
      path: string
    }

/** A menu, opened from a ≡ or a right-click, where it was clicked. */
export interface MenuPanel {
  kind: 'menu'
  subject: MenuSubject
  /** Said along its top: the agent's or the file's name. */
  title: string
  /** Which item the keyboard is on. */
  index: number
  /**
   * Lines scrolled past, for a menu longer than the window. A menu is nearly
   * always shorter than the room there is — but nearly always is not always,
   * and the one that is not used to have its last items nowhere at all.
   */
  scroll: number
  /** Whether it follows the item the keyboard is on, until you scroll it. */
  following: boolean
  /**
   * The screen cell it was opened from, so it appears there: its top-left
   * corner where a click landed, or — `control` — the first cell of the
   * control that opened it, which it drops below where there is room and
   * rises above where there is not, so a control at the foot of the window
   * is never covered by its own menu.
   */
  anchor: { row: number; col: number; control?: true } | null
  busy: false
  /** The panel it was opened in place of, put back however it closes (`menuGone`). */
  back?: Panel
}

/** A menu closing: back to the panel it replaced, where it had one. */
export const menuGone = (panel: MenuPanel): PanelOutcome => ({
  panel: panel.back ?? null,
  submit: false,
})

/** What a menu offers. Unavailable items stay listed, with the reason. */
export interface MenuItem {
  id: string
  label: string
  /** Why not, when it cannot be done now. */
  off?: string
  /** Said quietly on the right: a key, a count. */
  note?: string
  danger?: boolean
  /** A rule above it. */
  divider?: boolean
}

/**
 * What the `+` at the end of the lower pane's tabs offers: a thread, a thread
 * with an agent of its own in it, or a shell (THREADS-FLOW.md §6).
 *
 * A menu rather than a button each, because they are the same act — open
 * something in the lower pane. What a chat was is a thread with an agent in
 * it and no project, given a home and a title. Which harness
 * the agent runs on is Tade's business, as it was a chat's; there is one.
 * The keys are said beside the two that have one, read from the bindings.
 */
export function bottomNewItems(
  keys: { thread?: string; terminal?: string } = {
    thread: 'ctrl+shift+t',
    terminal: 'ctrl+t',
  },
): MenuItem[] {
  return [
    {
      id: 'terminal',
      label: 'Terminal',
      ...(keys.terminal ? { note: keys.terminal } : {}),
    },
    {
      id: 'thread',
      label: 'New thread',
      divider: true,
      ...(keys.thread ? { note: keys.thread } : {}),
    },
    { id: 'thread-agent', label: 'New thread with an agent' },
  ]
}

/** The model chip's first item: nothing told, so as the thread's channel. */
export const AS_CHANNEL = 'as-channel'

/**
 * What a thread's model chip offers (design §5.3): as its channel first, then
 * the sizes and routes, the one told marked ✓.
 */
export function threadModelItems(
  choices: readonly { value: string; label: string }[],
  told: string,
  channel: string,
): MenuItem[] {
  return [
    { id: AS_CHANNEL, label: `As ${channel}`, ...(told === '' ? { note: '✓' } : {}) },
    ...choices.map((one, i) => ({
      id: one.value,
      label: one.label,
      ...(one.value === told ? { note: '✓' } : {}),
      ...(i === 0 ? { divider: true } : {}),
    })),
  ]
}

/** The id of the item that leaves a channel to what every channel says. */
export const AS_EVERY = 'as-every'

/** Who may answer, each by what it is told as (`ThreadAnswerer`), the one that does now marked ✓. */
export function answererItems(
  choices: readonly { who: string; label: string; divider?: boolean }[],
  now: string,
): MenuItem[] {
  return choices.map(({ who, label, divider }) => ({
    id: who,
    label,
    ...(who === now ? { note: '✓' } : {}),
    ...(divider ? { divider: true } : {}),
  }))
}

/** Whom a channel may be given to: each orchestrator there is, the one it is now marked ✓. */
export function channelOwnerItems(owners: readonly ChannelOwner[], now: string): MenuItem[] {
  return owners.flatMap((one) =>
    one.gone ? [] : [{ id: one.id, label: one.name, ...(one.id === now ? { note: '✓' } : {}) }],
  )
}

/**
 * What can be done with the thread in the Threads tab, from its tab.
 *
 * Stopping its agent says what stopping does: the thread stays, and so does
 * the conversation its harness keeps, so typing in it brings the agent back.
 * Closing the tab is not on it: the tab is a view, and the orchestrator's tab
 * beside it is where you go instead. `agent` is how a topic's own agent
 * stands — running, stopped, or never started — and null for a thread that
 * cannot have one (a task's agent is its task's, steered from its own pane).
 * A terminal opens beside the thread as one opens beside a terminal, and while
 * one is there (`split`) the same place closes it again.
 */
export function threadTabMenuItems(
  agent: 'running' | 'stopped' | 'none' | null,
  pinned = false,
  muted = false,
  split = false,
): MenuItem[] {
  return [
    { id: 'open', label: 'Open in Threads', note: '⏎' },
    { id: 'pin', label: pinned ? 'Unpin' : 'Pin', divider: true },
    { id: 'mute', label: muted ? 'Unmute' : 'Mute' },
    { id: 'move', label: 'Move…' },
    ...(agent === 'running'
      ? [
          {
            id: 'stop-agent',
            label: 'Stop agent',
            note: 'the thread and its conversation stay',
            divider: true,
          },
        ]
      : agent === 'stopped'
        ? [{ id: 'start-agent', label: 'Start agent', note: 'on its conversation', divider: true }]
        : agent === 'none'
          ? [{ id: 'start-agent', label: 'Start an agent here', divider: true }]
          : []),
    split
      ? { id: 'unsplit', label: 'Unsplit', divider: true }
      : { id: 'split-beside', label: 'Split: a terminal beside', divider: true },
    { id: 'archive', label: 'Archive', danger: true, divider: true },
  ]
}

/**
 * What can be done with a terminal to another machine's agent, from its tab:
 * read back through it, and close it. Nothing types a command into it — that
 * is a person's, at the keys — and closing ends this terminal, never the agent.
 */
export function attachedMenuItems(): MenuItem[] {
  return [
    { id: 'find', label: 'Find…' },
    { id: 'close', label: 'Close', note: 'its agent goes on there', danger: true, divider: true },
  ]
}

/** What can be done with a terminal, from its tab. */
export function terminalMenuItems(split = false): MenuItem[] {
  return [
    { id: 'run', label: 'Run a command…' },
    { id: 'find', label: 'Find…' },
    { id: 'rename', label: 'Rename…' },
    { id: 'clear', label: 'Clear' },
    split
      ? { id: 'unsplit', label: 'Unsplit', divider: true }
      : { id: 'split-beside', label: 'Split: a new terminal beside', divider: true },
    ...(split ? [] : [{ id: 'split-below', label: 'Split: a new terminal below' }]),
    { id: 'close', label: 'Close', danger: true, divider: true },
  ]
}

/**
 * What can be done with a project, from its tab: what it is called here, where
 * its tab sits, everything it is set up with, and closing it.
 *
 * Four acts and one omission worth saying out loud. **Nothing here removes
 * anything.** Close takes the project out of the config and touches nothing on
 * disk — the folder, every commit, branch and worktree, its folder in Tade's
 * home and every line of the journal stay exactly as they are — so it is
 * offered plainly, and the item says so rather than asking a question nobody
 * can answer from a menu. Deleting any of that is a person's, with git, in a
 * terminal, and there is no item for it because there is no tool for it.
 *
 * Rename is a label (`ProjectConfigSchema.title`): it says so in the item,
 * because somebody reading a menu is deciding, and "will this break my task
 * ids" is the question a rename raises the moment it is offered.
 */
export function projectMenuItems(opts: {
  /**
   * How many agents are running in it. Closing says so and goes ahead: it used
   * to turn this item off, which made the one act a project's menu has that
   * nothing else offers unreachable in exactly the projects somebody works in.
   */
  running: number
  first: boolean
  last: boolean
}): MenuItem[] {
  const ends = opts.first && opts.last ? 'it is the only project' : undefined
  return [
    { id: 'rename', label: 'Rename…', note: 'what it is called here' },
    {
      id: 'move-left',
      label: 'Move left',
      divider: true,
      ...(opts.first ? { off: ends ?? 'it is first' } : {}),
    },
    { id: 'move-right', label: 'Move right', ...(opts.last ? { off: ends ?? 'it is last' } : {}) },
    { id: 'documents', label: 'Documents', divider: true, note: 'what its agents wrote' },
    { id: 'configure', label: 'Configure…', note: 'settings for this project' },
    {
      id: 'close',
      label: 'Close',
      // What it costs, where it differs from nothing: an agent that goes on
      // working somewhere nothing draws it is the one thing about closing that
      // is not guessable from the word.
      note:
        opts.running > 0
          ? `${opts.running === 1 ? 'an agent keeps' : `${opts.running} agents keep`} working`
          : 'nothing is deleted',
      danger: true,
      divider: true,
    },
  ]
}

/**
 * What a project's tab on a linked server offers: the same menu a project
 * here has, item for item, so nothing is missing from it — and each act that
 * is the server's own is there and off, saying where it is done instead.
 *
 * **Ask** reaches it: it puts the server's orchestrator's tab in front, which
 * is how work is started or planned there. Renaming it, where its tab sits,
 * its settings and closing it are the server's, which no verb over `tade/1`
 * reaches, so each says so rather than going missing.
 */
export function remoteProjectMenuItems(opts: {
  machine: string
  /** The link is up: nothing is asked of a server that cannot hear it. */
  live: boolean
  /** Its orchestrator may be talked to from here (`Machine.talk`). */
  talks: boolean
  /** Where this project is on the server's desk, where its address is known here. */
  desk?: string | null
}): MenuItem[] {
  const there = `on ${opts.machine}`
  const down = opts.live ? undefined : `${opts.machine} is not linked right now`
  const ask =
    down ??
    (opts.talks ? undefined : `${opts.machine} has not said whose conversation is yours yet`)
  return [
    {
      id: 'ask',
      label: `Ask ${opts.machine}…`,
      note: 'start or plan work there',
      ...(ask ? { off: ask } : {}),
    },
    { id: 'rename', label: 'Rename…', divider: true, off: `renamed ${there}` },
    {
      id: 'move-left',
      label: 'Move left',
      divider: true,
      off: `its tabs keep ${opts.machine}’s order`,
    },
    { id: 'move-right', label: 'Move right', off: `its tabs keep ${opts.machine}’s order` },
    {
      id: 'configure',
      label: 'Configure…',
      divider: true,
      off: `its settings are ${opts.machine}’s`,
    },
    // A view of this window's and nothing more: the server keeps the project, and its agents.
    { id: 'hide', label: 'Hide here', note: `${opts.machine} keeps it`, divider: true },
    {
      id: 'desk',
      label: `Open on ${opts.machine}’s desk`,
      ...(opts.desk ? {} : { off: `${opts.machine}’s address is not known here` }),
    },
    {
      id: 'close',
      label: `Close on ${opts.machine}`,
      danger: true,
      off: `closing it is ${opts.machine}’s: ask it, or open its desk`,
    },
  ]
}

/**
 * The projects with no room on the row: one item each, going to it, with what
 * its tab would have said beside it — so a project put away keeps its marks
 * and its counts rather than going quiet.
 *
 * Nothing here is off and nothing here is a second act. A project you cannot
 * see is one you want to be looking at, and everything else a project's menu
 * offers — its name here, where its tab sits, its settings, closing it — is on
 * its own tab the moment you are there.
 */
export function projectsMenuItems(
  projects: readonly { project: string; label: string; says: string }[],
): MenuItem[] {
  return projects.map(({ project, label, says }) => ({
    id: project,
    label,
    ...(says === '' ? {} : { note: says }),
  }))
}

/**
 * How hard an agent can be told to think, least to most, the one it is at
 * marked. A model that cannot think that hard takes the most it can, and says
 * which.
 */
export function thinkingMenuItems(
  current: string | null,
  levels: readonly string[] = THINKING_LEVELS,
): MenuItem[] {
  return levels.map((level) => ({
    id: level,
    label: `${level === current ? '● ' : '  '}${level}`,
    note: level === current ? 'now' : '',
  }))
}

/** What can be done with a note: read and change it whole, have its words, or take it back. */
export function noteMenuItems(): MenuItem[] {
  return [
    { id: 'edit', label: 'Edit…' },
    { id: 'copy', label: 'Copy' },
    { id: 'forget', label: 'Forget', danger: true, divider: true },
  ]
}

/** What can be done with a shell beside an agent. */
export function laneMenuItems(split: boolean, agentRunning = true): MenuItem[] {
  const off = agentRunning ? {} : { off: 'its agent is not running' }
  return [
    { id: 'rename', label: 'Rename…' },
    split
      ? { id: 'unsplit', label: 'Unsplit', divider: true }
      : { id: 'split-beside', label: 'Show beside the agent', divider: true, ...off },
    ...(split ? [] : [{ id: 'split-below', label: 'Show below the agent', ...off }]),
    { id: 'close', label: 'Close', danger: true, divider: true },
  ]
}

/**
 * Who can be given a picture: the orchestrator, each agent in the project —
 * the one in front of you first — and the terminal in front, which only gets
 * the path typed. A drop does not say where it landed, so this is asked.
 */
export function imageMenuItems(where: {
  agents: readonly { task: string; name: string; running: boolean; focused: boolean }[]
  terminal: { id: string; name: string } | null
}): MenuItem[] {
  const agents = [...where.agents].sort((a, b) => Number(b.focused) - Number(a.focused))
  return [
    { id: 'orchestrator', label: 'The orchestrator', note: 'sent with what you say next' },
    ...agents.map((agent, i) => ({
      id: `agent:${agent.task}`,
      label: agent.name,
      note: agent.focused ? 'in front of you' : '',
      ...(agent.running ? {} : { off: 'its agent is not running' }),
      ...(i === 0 ? { divider: true } : {}),
    })),
    ...(where.terminal
      ? [
          {
            id: `terminal:${where.terminal.id}`,
            label: where.terminal.name,
            note: 'types the path',
            divider: true,
          },
        ]
      : []),
  ]
}

export function menuPanel(
  subject: MenuSubject,
  title: string,
  anchor: MenuPanel['anchor'] = null,
): MenuPanel {
  return { kind: 'menu', subject, title, index: 0, scroll: 0, following: true, anchor, busy: false }
}

/** What can be done with a file or folder in FILES. */
export function fileMenuItems(file: {
  folder: boolean
  open: boolean
  /** git says it has uncommitted changes. */
  changed: boolean
  /** An agent is in front of you, so there is someone to ask and a change to show. */
  agent: boolean
  platform: string
}): MenuItem[] {
  const reveal = file.platform === 'darwin' ? 'Reveal in Finder' : 'Show in its folder'
  if (file.folder) {
    return [
      { id: 'toggle', label: file.open ? 'Collapse' : 'Expand', note: 'click' },
      { id: 'search', label: 'Search in this folder' },
      { id: 'editor', label: 'Open in editor' },
      { id: 'copy-path', label: 'Copy path', divider: true },
      { id: 'copy-relative', label: 'Copy relative path' },
      { id: 'reveal', label: reveal },
    ]
  }
  return [
    { id: 'open', label: 'Open', note: 'click' },
    { id: 'editor', label: 'Open in editor' },
    {
      id: 'changes',
      label: 'Show changes',
      ...(file.changed ? {} : { off: 'unchanged' }),
    },
    {
      id: 'ask',
      label: 'Ask the agent about it',
      ...(file.agent ? {} : { off: 'no agent' }),
    },
    { id: 'copy-path', label: 'Copy path', divider: true },
    { id: 'copy-relative', label: 'Copy relative path' },
    { id: 'reveal', label: reveal },
  ]
}

/**
 * What can be done with a changed file. Discarding asks first, and only touches
 * what is not committed.
 *
 * `diffable` is whether there is a task to measure a *patch* against: reading
 * one steps through the whole set of a task's changed files, and a row of the
 * checkout's own changes belongs to no task to step through. Showing the changes
 * never needs one — they are measured from the checkout, which is there whether
 * an agent is in front of you or not — so that is what a click does.
 */
export function changeMenuItems(change: {
  uncommitted: boolean
  agent: boolean
  diffable?: boolean
}): MenuItem[] {
  return [
    { id: 'diff', label: 'Show changes', note: 'click' },
    { id: 'open', label: 'Open file' },
    { id: 'editor', label: 'Open in editor' },
    {
      id: 'patch',
      label: 'Read as a patch',
      ...(change.diffable === false ? { off: 'no agent' } : {}),
    },
    { id: 'ask', label: 'Ask the agent about it', ...(change.agent ? {} : { off: 'no agent' }) },
    { id: 'copy-path', label: 'Copy path', divider: true },
    {
      id: 'discard',
      label: 'Discard changes…',
      danger: true,
      divider: true,
      ...(change.uncommitted ? {} : { off: 'committed' }),
    },
  ]
}

/**
 * What can be done with the branch under GIT. An agent's branch is where its
 * work is, so it is renamed rather than switched out from under it; either
 * branch's name and folder can be copied.
 */
export function branchMenuItems(branch: { agent: boolean; name: string }): MenuItem[] {
  if (branch.agent) {
    return [
      { id: 'rename', label: branch.name ? 'Rename branch…' : 'Name the branch now…' },
      { id: 'copy', label: 'Copy branch name', ...(branch.name ? {} : { off: 'none yet' }) },
      { id: 'changes', label: 'Show changes' },
      { id: 'copy-path', label: 'Copy worktree path', divider: true },
    ]
  }
  return [
    { id: 'copy', label: 'Copy branch name', ...(branch.name ? {} : { off: 'none yet' }) },
    { id: 'copy-path', label: 'Copy path' },
  ]
}

/**
 * What a person may ask of an agent, as its harness offers it: the one rule
 * every control that changes a running agent is drawn by.
 */
export interface AgentOffers {
  harness: string
  /** Whether it can be moved to another account of its harness. */
  accounts: boolean
  model: Offer
  thinking: Offer
  rename: Offer
  /** The thinking levels it can be told, least to most. */
  levels: readonly string[]
}

/**
 * What a person may ask of the orchestrator's turn, as its harness offers it.
 *
 * Its own type rather than an agent's: the orchestrator has no lane, no
 * branch and no account of its own to change, and the one thing anybody asks
 * of it mid-turn is to stop. Read through `offer()` like everything else, so
 * no surface ever asks which harness it is.
 */
export interface ThinkerOffers {
  harness: string
  /** Stopping the turn it is on, leaving the conversation. */
  interrupt: Offer
  /**
   * The levels its harness can be told to think at, least to most. Its own,
   * like an agent's: pi thinks at `off` and Claude Code does not, and a level
   * offered that the harness has to take away again is a choice that was
   * never real.
   */
  levels: readonly string[]
  /**
   * Making its conversation shorter, keeping its session: what Tade does
   * itself between turns (`keepingDue`), and says it cannot where its harness
   * cannot be asked.
   */
  compact?: Offer
}

export function thinkerOffers(harness: string, capabilities: WorkerCapabilities): ThinkerOffers {
  const abort = offer(capabilities, 'abort', capabilities.abort)
  const levels = capabilities.thinkingLevels
  const compact = offer(capabilities, 'compact', capabilities.compact)
  // Only `live` is an interruption. `idle` waits for the turn to end and
  // `restart` starts the agent again — either would be a key that looks like
  // it stopped something and did not, so they are declined here with the
  // harness's own sentence rather than offered as a stop.
  if (abort.support === 'live') return { harness, interrupt: abort, levels, compact }
  // The harness's own sentence where it wrote one — every `why` is written to
  // follow the harness's name — and a plain one where it did not.
  const why = capabilities.why.abort ?? 'cannot stop a turn once it has started'
  return { harness, interrupt: { ...abort, shown: false, note: why }, levels, compact }
}

export function agentOffers(harness: string, capabilities: WorkerCapabilities): AgentOffers {
  return {
    harness,
    accounts: capabilities.accounts,
    model: offer(capabilities, 'model', capabilities.model),
    thinking: offer(capabilities, 'thinking', capabilities.thinking),
    rename: offer(capabilities, 'rename', capabilities.rename),
    levels: capabilities.thinkingLevels,
  }
}

/** The first part of an Open preview item's id; the port is the rest. */
export const PREVIEW_ITEM = 'preview:'

/** The port an Open preview item opens, or null where the item is not one. */
export function previewPortOf(item: string): number | null {
  if (!item.startsWith(PREVIEW_ITEM)) return null
  const port = Number(item.slice(PREVIEW_ITEM.length))
  return Number.isInteger(port) && port > 0 && port <= 65_535 ? port : null
}

/**
 * A task's menu, from what is true of it now. Nothing is hidden for being
 * unavailable — a menu that changes shape is one you re-read every time — so
 * what its harness cannot do is there, off, saying why.
 */
export function menuItems(
  task: {
    lane: string | null
    state: string
    finished?: { by: string } | null
    /** Its dev servers' ports, as the look found them (`devServerPorts`): an Open preview each. */
    servers?: readonly number[] | undefined
    /** Whether its model calls are held to a cap a person can raise: only a server's boxes are. */
    capped?: boolean
  },
  changed: number,
  offers?: AgentOffers | null,
): MenuItem[] {
  const running = task.lane !== null
  const model = offers?.model ?? { shown: true, support: 'live', note: null }
  // A word, where a menu has room for one: the whole reason is what anything
  // that asks for it anyway is told.
  const how = { live: null, idle: 'between turns', restart: 'restarts it', none: null }[
    model.support
  ]
  return [
    { id: 'open', label: 'Open', note: 'enter' },
    // Stopped before it finished, starting it again is picking its
    // conversation back up, and says so: the answer to a stopped agent.
    {
      id: 'start',
      label: !running && task.state === 'review' && !task.finished ? 'Resume agent' : 'Start agent',
      ...(running ? { off: 'running' } : {}),
    },
    { id: 'stop', label: 'Stop agent', ...(running ? {} : { off: 'not running' }) },
    // A new conversation on the same task and branch, its old one kept whole (`startFresh`):
    // the answer to a saved conversation that will not resume, running or not.
    { id: 'fresh', label: 'Start fresh' },
    // Past the give-up cap, on a person's word (`raiseCalls`): only where a box holds it to one.
    { id: 'calls', label: 'Raise call cap', ...(task.capped ? {} : { off: 'no cap here' }) },
    // Whatever its rule, a person can say it is done: what waits on it starts.
    {
      id: 'mark-done',
      label: 'Mark finished',
      ...(task.finished ? { off: 'finished' } : {}),
    },
    {
      id: 'changes',
      label: 'Show changes',
      ...(changed > 0
        ? { note: `${changed} file${changed === 1 ? '' : 's'}` }
        : { off: 'none yet' }),
    },
    { id: 'rename', label: 'Rename…' },
    {
      id: 'model',
      label: 'Change model…',
      ...(!model.shown
        ? { off: `not in ${offers?.harness ?? 'this harness'}` }
        : running
          ? how
            ? { note: how }
            : {}
          : { off: 'not running' }),
    },
    // Where an account has run out of its plan: its agent goes on as another.
    {
      id: 'account',
      label: 'Run as account…',
      ...(offers && !offers.accounts ? { off: 'only one account here' } : {}),
    },
    { id: 'editor', label: 'Open in editor' },
    { id: 'copy-branch', label: 'Copy branch name' },
    // Its address (`/t/<task>`), at the linked Server's where there is one (`links.ts`).
    { id: 'copy-link', label: 'Copy link' },
    // A link anybody can read its changes by, made and copied in one press (`Links.share`).
    { id: 'share', label: 'Share its changes' },
    // Its dev server's page, one item a port: here at `localhost`, from away
    // carried to the person's own device (`@tade/web`'s `previews.ts`).
    ...(task.servers ?? []).map(
      (port): MenuItem => ({
        id: `${PREVIEW_ITEM}${port}`,
        label: 'Open preview',
        note: `:${port}`,
      }),
    ),
    {
      id: 'park',
      label: task.state === 'parked' ? 'Pick up again' : 'Park',
      divider: true,
    },
    { id: 'remove', label: 'Remove agent…', danger: true },
  ]
}

/**
 * The accounts an agent could run as: its harness's — or, for one that runs on
 * another harness's sign-ins (`signsInAs`), that harness's: Pi Durable's are
 * Claude Code's — the one it is on marked, and one not signed in to said so:
 * choosing it would start an agent that cannot think.
 */
export function accountMenuItems(
  accounts: readonly AccountShown[],
  harness: string,
  current: string,
): MenuItem[] {
  const signIn = signsInAs(harness)
  return accounts
    .filter((one) => one.harness === signIn)
    .map((one) => {
      const id = one.name ?? ''
      return {
        id,
        label: `${id === current ? '● ' : '  '}${one.name ?? one.ownName ?? OWN_SIGN_IN_SHORT}`,
        ...(id === current
          ? { note: 'now' }
          : one.status.signedIn
            ? one.limits?.windows[0]
              ? { note: windowUsed(one.limits.windows[0]) }
              : {}
            : { off: 'not signed in' }),
      }
    })
}

/**
 * Queued work's menu: start it, pause or resume it, wait past what held it,
 * change what it waits on or is told, rename or remove it.
 */
export function queueMenuItems(queued: {
  state: {
    kind: string
    parked?: boolean
    all?: boolean
  }
}): MenuItem[] {
  const paused = queued.state.kind === 'paused'
  const held = queued.state.kind === 'held'
  // Starting parked work picks it up, in the one press (`pickUpToStart`), and
  // its answer says so: offered and then refused, a park read as a Start now
  // that did nothing. Resume lifts this piece's own pause and no other, so it
  // says why not where a park or the whole queue holds it.
  const resumeOff = queued.state.parked ? 'parked' : queued.state.all ? 'its queue is paused' : null
  return [
    { id: 'open', label: 'Open', note: 'enter' },
    { id: 'queue-start', label: 'Start now' },
    // A preference among what is ready, not a start: it waits for what it
    // waits on exactly as it did, and goes first when it can go at all.
    { id: 'queue-first', label: 'Do this one first' },
    paused
      ? { id: 'queue-resume', label: 'Resume', ...(resumeOff ? { off: resumeOff } : {}) }
      : { id: 'queue-pause', label: 'Pause' },
    {
      id: 'queue-wait',
      label: 'Wait for a retry',
      ...(held ? {} : { off: 'not held' }),
    },
    // Each starts from what its task file says — the waits as a list to pick
    // from, what it is told as a line: a plan is changed by writing on the
    // work it made, never by removing and planning it again, which uses the
    // name up and holds what waited on it.
    { id: 'queue-after', label: 'Wait on…' },
    { id: 'queue-retell', label: 'Retell…' },
    { id: 'rename', label: 'Rename…' },
    { id: 'queue-remove', label: 'Remove', danger: true, divider: true },
  ]
}

/** A schedule's menu: open it, run it now, pause or resume it, rename or remove it. */
export function scheduleMenuItems(schedule: {
  paused: boolean
  next: readonly number[]
}): MenuItem[] {
  return [
    { id: 'schedule-open', label: 'Open', note: 'enter' },
    { id: 'schedule-run', label: 'Run now' },
    schedule.paused
      ? { id: 'schedule-resume', label: 'Resume' }
      : {
          id: 'schedule-pause',
          label: 'Pause',
          ...(schedule.next.length > 0 ? {} : { off: 'nothing left to run' }),
        },
    { id: 'schedule-rename', label: 'Rename…' },
    { id: 'schedule-remove', label: 'Remove', danger: true, divider: true },
  ]
}

/** Up and down through what can be done, enter to do it. */
export function menuKey(
  panel: MenuPanel,
  key: string | undefined,
  items: readonly MenuItem[],
): PanelOutcome {
  if (key === 'escape') return menuGone(panel)
  const usable = items.map((item, at) => ({ item, at })).filter(({ item }) => !item.off)
  if (key === 'down' || key === 'tab' || key === 'up' || key === 'shift+tab') {
    const here = usable.findIndex(({ at }) => at === panel.index)
    const step = key === 'down' || key === 'tab' ? 1 : -1
    const next = usable[(Math.max(0, here) + step + usable.length) % Math.max(1, usable.length)]
    return stay({ ...panel, index: next?.at ?? panel.index, following: true })
  }
  if (key === 'enter') {
    const item = items[panel.index]
    return item && !item.off ? { panel, submit: true, choice: item.id } : stay(panel)
  }
  return stay(panel)
}

/** A click on an item does it; a click anywhere else on the menu does nothing. */
export function menuClick(panel: MenuPanel, control: string): PanelOutcome {
  return control.startsWith('item:')
    ? { panel, submit: true, choice: control.slice(5) }
    : stay(panel)
}
