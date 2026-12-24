import { type MenuChoiceIn, type MenuItemIn, RAISE_USD } from '@tade/web'
import { type AgentOffers, type MenuItem, previewPortOf } from './panels/menu/state.ts'

// One agent's menu for a device: the window's own `menuItems`, each item told
// what a press on it does from away.
//
// Pure, and the one place an item of the window's menu is matched to a verb:
// the list is the window's (what is offered, in what order, which are off and
// the word for why), and this only says how each is carried out from away.
// An item it does not know is carried out **at the machine only** (`here`) and
// drawn off with a sentence saying so, so a new item in the window's menu
// arrives on a phone as a reason rather than as a press nothing answers.

/** What the window knows about one agent beyond its menu, for the lists under it. */
export interface MenuExtras {
  /** Whether its agent is running: a model and how hard it thinks are a running session's. */
  running: boolean
  /** What it is called now, to start the rename from. */
  title: string
  offers: AgentOffers | null
  /** Its harness's models, asked of it; null where it was not asked (not running). */
  models: {
    /** Each with its heading (what pays for it), what it costs, and why it cannot be chosen. */
    list: readonly { id: string; label: string; group?: string; note?: string; off?: string }[]
    current: string | null
    why: string | null
  } | null
  /** How hard it thinks now, as it last said. */
  thinking: string | null
  /** The levels its harness can be told, as the window's picker has them (`thinkingMenuItems`). */
  levels: readonly MenuItem[]
  /** The accounts it could run as (`accountMenuItems`); null where they were not read. */
  accounts: readonly MenuItem[] | null
  /**
   * What it may spend in its whole life where a box holds it to that
   * (`Workbench.budgetOf`), which is where the "+$10" is offered; null elsewhere.
   */
  budgetUsd: number | null
  /**
   * Queued work's own words, for its Wait on… and Retell…: what its agent is
   * told, the tasks it waits for, and the revision a `retell` echoes as `was`
   * (`queuedRev`). Absent or null where it is not queued, or was not read.
   */
  queued?: QueuedWords | null
}

/** What a retelling starts from, and the revision it must still find true. */
export interface QueuedWords {
  was: string
  prompt: string
  waits: readonly string[]
}

/** The queue's own choices, by the window's item id (`queueMenuItems`). */
const QUEUE: Readonly<Record<string, string>> = {
  'queue-start': 'start',
  'queue-first': 'first',
  'queue-pause': 'pause',
  'queue-resume': 'resume',
  'queue-wait': 'wait',
}

/**
 * The window's menu, each item with what a press does from away. How hard it
 * thinks is in the window's header rather than its menu, so it is put after
 * the model here, where a page with no such header looks for it.
 */
export function awayMenuOf(items: readonly MenuItem[], extras: MenuExtras): MenuItemIn[] {
  // No "Run in harness…": there is one harness, and which it is is never the
  // person's to choose or read.
  const made = items.flatMap((item) =>
    item.id === 'model' ? [itemOf(item, extras), thinkingOf(extras)] : [itemOf(item, extras)],
  )
  return extras.budgetUsd === null ? made : [...made, budgetOf(extras.budgetUsd)]
}

/**
 * The "+$10" (design §12.4), the one item not of the window's menu: a budget
 * is held only by a server's box, which no window's row draws.
 */
function budgetOf(usd: number): MenuItemIn {
  return {
    id: 'budget',
    label: `Let it spend $${RAISE_USD} more`,
    off: null,
    note: `It may spend $${usd.toFixed(2)} in all now`,
    danger: false,
    divider: false,
    act: { kind: 'verb', verb: 'budget' },
  }
}

function thinkingOf(extras: MenuExtras): MenuItemIn {
  const shown = extras.offers?.thinking.shown !== false
  return {
    id: 'thinking',
    label: 'Thinking…',
    off: !shown ? 'not offered' : extras.running ? null : 'not running',
    note: extras.thinking,
    danger: false,
    divider: false,
    act: { kind: 'choose', verb: 'thinking', choices: extras.levels.map(choiceOf), why: null },
  }
}

function itemOf(item: MenuItem, extras: MenuExtras): MenuItemIn {
  const base = {
    id: item.id,
    label: item.label,
    off: item.off ?? null,
    note: item.note ?? null,
    danger: item.danger === true,
    divider: item.divider === true,
  }
  const queue = QUEUE[item.id]
  if (queue !== undefined)
    return { ...base, act: { kind: 'verb', verb: 'queue', with: { change: queue } } }
  // Its dev server, carried to this device by the away view itself (`previews.ts`).
  const port = previewPortOf(item.id)
  if (port !== null) return { ...base, act: { kind: 'page', does: 'preview', port } }
  switch (item.id) {
    case 'open':
      // On a phone, opening it is its page: its screen, timeline and controls.
      return { ...base, note: null, act: { kind: 'page', does: 'open' } }
    case 'copy-branch':
      return { ...base, act: { kind: 'page', does: 'copy-branch' } }
    case 'copy-link':
      // The page copies its own: the Server's address where one is linked (`you.link`).
      return { ...base, act: { kind: 'page', does: 'copy-link' } }
    case 'changes':
      // Its own screen on a phone: every file and its diff, on `lanes`.
      return { ...base, act: { kind: 'page', does: 'changes' } }
    case 'share':
      // One press makes the link and copies it, as Share on its changes does
      // (`shares.js`); a page that does not know `share` opens its changes.
      return { ...base, act: { kind: 'page', does: 'share' } }
    case 'editor':
      // Its files on a phone, where each is opened and edited in the page (`save`).
      return { ...base, act: { kind: 'page', does: 'files' } }
    case 'start':
    case 'stop':
    case 'park':
    case 'remove':
      return { ...base, act: { kind: 'verb', verb: item.id } }
    case 'queue-remove':
      return { ...base, act: { kind: 'verb', verb: 'remove' } }
    // `tade/1`'s own: `start` in a new conversation, and `budget` past the call cap (`verbs.ts`).
    case 'fresh':
      return { ...base, act: { kind: 'verb', verb: 'start', with: { fresh: 'true' } } }
    case 'calls':
      return { ...base, act: { kind: 'verb', verb: 'budget', with: { calls: 'true' } } }
    case 'mark-done':
      return { ...base, act: { kind: 'verb', verb: 'done' } }
    case 'rename':
      return { ...base, act: { kind: 'type', verb: 'rename', value: extras.title } }
    case 'queue-retell':
    case 'queue-after':
      return retellOf(base, item.id === 'queue-retell', extras.queued ?? null)
    case 'model': {
      const models = extras.models
      return {
        ...base,
        act: {
          kind: 'choose',
          verb: 'model',
          choices: (models?.list ?? []).map((one) => ({
            id: one.id,
            label: one.label,
            current: isCurrent(one.id, models?.current ?? null),
            off: one.off ?? null,
            note: one.note ?? null,
            ...(one.group ? { group: one.group } : {}),
          })),
          why: models?.why ?? null,
        },
      }
    }
    case 'account':
      return {
        ...base,
        act: {
          kind: 'choose',
          verb: 'account',
          choices: (extras.accounts ?? []).map(choiceOf),
          why: extras.accounts === null ? 'the accounts could not be read now' : null,
        },
      }
    default:
      return {
        ...base,
        // Already off with the window's word, or off with why it stays here.
        off: base.off ?? 'only at the machine',
        // Tade can be asked for it in words, where the window did not turn it off.
        act: { kind: 'here', asks: base.off === null },
      }
  }
}

/**
 * Wait on… and Retell… on queued work: the `retell` verb, as the Queued page's
 * own two presses send it (`web-plain-work.ts`), starting from what it says now.
 */
function retellOf(
  base: Omit<MenuItemIn, 'act'>,
  told: boolean,
  queued: QueuedWords | null,
): MenuItemIn {
  const change = told ? 'told' : 'waits'
  return {
    ...base,
    off:
      base.off ?? (queued === null ? 'what it waits on and is told could not be read now' : null),
    act: {
      kind: 'type',
      verb: 'retell',
      value: queued === null ? '' : told ? queued.prompt : queued.waits.join('\n'),
      with: { change, was: queued?.was ?? '' },
      lines: true,
      ...(told ? {} : { empty: true }),
    },
  }
}

/**
 * One of the window's picker rows as a choice: its `● ` marks the one it is
 * on, which is a field here rather than two characters of a label.
 */
function choiceOf(item: MenuItem): MenuChoiceIn {
  const current = item.label.startsWith('● ')
  return {
    id: item.id,
    label: item.label.replace(/^(● | {2})/, ''),
    current,
    off: item.off ?? null,
    note: current ? null : item.note === '' ? null : (item.note ?? null),
  }
}

/**
 * Whether a model in its harness's list is the one it is on: a harness may say
 * `claude-opus-5` of `anthropic/claude-opus-5`, so either may carry the
 * provider (`Routes.inUse`'s rule).
 */
function isCurrent(id: string, current: string | null): boolean {
  if (current === null || current === '') return false
  return id === current || id.endsWith(`/${current}`) || current.endsWith(`/${id}`)
}
