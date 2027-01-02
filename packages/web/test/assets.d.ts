// The contract the browser's copy of a rule must satisfy.
//
// `tsc` has no declarations for a `.js` file and `allowJs` is off — turning it
// on would pull the away view's modules into the program, and they reach
// `document`, `location` and `EventSource`, none of which are in this
// repository's `lib`. A `.d.ts` beside the asset is not an option either:
// `src/assets/` is served, and a file of a kind nothing can serve fails
// `assets.test.ts`.
//
// So the shape lives here, in the test folder, which is the right place for
// it: it is not a type the program uses, it is the **contract a test holds two
// copies of one rule to**. `client.test.ts` runs the same table through this
// and through `src/stream.ts` and asserts they agree, so a change to either
// copy that does not change the other fails.
//
// Only the modules a test imports are declared. The ones that build DOM are
// not declared and not imported: what they do is checked in a browser
// (`scripts/browser-desk.ts`), because a
// type declaration for a renderer is a second description of it that nothing
// holds to the first.

type Connection =
  | { kind: 'live'; sinceAt: number }
  | { kind: 'stale'; sinceAt: number }
  | { kind: 'unreachable'; sinceAt: number }
  | { kind: 'closed'; why: string }

declare module '*/assets/live.js' {
  export const STALE_AFTER_MS: number
  export const BACKOFF_MS: readonly number[]
  export const GIVEN_UP_AFTER: number
  export function backoffAt(tries: number): number
  export function connectionOf(
    seen: { open: boolean; lastAt: number; ended: string | null },
    now: number,
  ): Connection
  /** `live | stale | reconnecting | unreachable | closed`. */
  export function standingOf(connection: unknown, tries?: number): string
  /** How a page with no session stands, out of what `/api/devices` answered: `unpaired | unreachable`. */
  export function outsideOf(status: number): string
}

declare module '*/assets/figures.js' {
  export function duration(ms: number): string
  export function dateSaid(at: string | number, now?: number): string
  export function runElapsed(
    run: { since: number; until: number | null },
    now: number | null,
    stateSince: number | null,
  ): number | null
  export function runDuration(ms: number): string
  export function workedElapsed(
    worked: { ms: number; unknown: boolean; since: number | null } | null | undefined,
    now: number,
  ): number | null
  export function agentTokens(spend: unknown): string
  export function agentCost(spend: unknown, elapsed?: number | null, floor?: boolean): string
  export function onPlanOf(spend: unknown): string
  export function money(spend: unknown): { said: string; mark: string; why: string }
  export function onPlan(spend: unknown): { said: string; floor: boolean; why: string } | null
  export function clockOf(at: string): string
  export function shortClockOf(at: string): string
  export function whenSaid(at: string, now: number): string
  export function momentsIn(words: string, now: number): string
}

declare module '*/assets/glyphs.js' {
  export const CHECK_STATES: Readonly<Record<string, Mark>>
  export const REVIEW_STATES: Readonly<Record<string, Mark>>
  export function checkMark(state: string): Mark
  export function reviewMark(state: string): Mark
  export function joined(items: readonly string[]): string
  export function queueSaid(state: unknown, clock: (at: string) => string): string
  export function originSaid(origin: { kind: string; name: string }): string
  export function toolNamed(tool: unknown): string
}

declare module '*/assets/inbox-attention.js' {
  type Core = typeof import('@tade/core/pure')
  export const INBOX_ATTENTION: Core['INBOX_ATTENTION']
  export const ARRIVAL_MS: number
  export const REMINDER_MS: number
  export const REMIND_MS: number
  export const PULSE_BEAT_MS: number
  export const attendedMark: Core['attendedMark']
  export const unseenOnYou: Core['unseenOnYou']
  export const inboxAttention: Core['inboxAttention']
  export const inboxPulseAt: Core['inboxPulseAt']
}

declare module '*/assets/attention.js' {
  type Item = { key: string; title: string; kind?: string }
  type Attending = Item & { rev?: string; seen?: boolean; owner?: 'person' | 'orchestrator' }
  type Held = {
    state: import('@tade/core/pure').InboxAttention
    items: Item[]
    until: number
    pulsing: boolean
    kind: 'arrival' | 'reminder' | null
    came: Item[]
  }
  export function attentionAfter(
    held: Held | null,
    items: readonly Attending[],
    at: number,
    options?: { looking?: boolean; level?: import('@tade/core/pure').InboxAttentionLevel },
  ): Held
  export function titleSaid(n: number, name?: string): string
  export function noticeOf(
    came: readonly Item[],
  ): { title: string; body: string; tag: string } | null
  export function iconWith(n: number): string | null
  export function countShown(n: number, base: string | null, doc?: unknown, nav?: unknown): void
  export function notify(came: readonly Item[], doc?: unknown): Promise<boolean>
}

declare module '*/assets/talk-words.js' {
  type Words = typeof import('@tade/core/talk-words')
  export const TALK_MARKS: Words['TALK_MARKS']
  export const TALK_LEGEND: Words['TALK_LEGEND']
  export const notFromYou: Words['notFromYou']
  export const askedInThread: Words['askedInThread']
  export const thinkingSaid: Words['thinkingSaid']
  export const SAID_BEFORE: Words['SAID_BEFORE']
  export const READING_BEFORE: Words['READING_BEFORE']
  export const SUGGESTION_ASKS: Words['SUGGESTION_ASKS']
}

declare module '*/assets/slack-markdown.js' {
  export const fromSlack: typeof import('@tade/core/slack-markdown').fromSlack
}

declare module '*/assets/said-history.js' {
  type History = typeof import('@tade/core/said-history')
  export const SAID_MOST: History['SAID_MOST']
  export const remembered: History['remembered']
  export const historyMatch: History['historyMatch']
  export const startSearch: History['startSearch']
  export const searchStep: History['searchStep']
  export const NOT_WALKING: History['NOT_WALKING']
  export const walkStep: History['walkStep']
}

declare module '*/assets/next/said-keys.js' {
  export function searchSaid(search: { query: string; missing: boolean } | null): string
  export function keyName(event: unknown): string | undefined
  export const DOCK_KEYS: string
  export const SEND_NOW: string
  export function dockSendOn(input: unknown, send: unknown): void
  export function sendsNow(event: unknown): boolean
  export function historyOf(lines: readonly unknown[]): string[]
  export function saidKeysOf(
    input: unknown,
    on: { history(): readonly string[]; put(words: string): void; send(): void },
  ): {
    node: any
    key(event: unknown): boolean
    typed(): void
    searching(): { query: string; skip: number; draft: string; missing: boolean } | null
  }
}

declare module '*/assets/rail-said.js' {
  type Said = typeof import('@tade/core/rail-said')
  export const railText: Said['railText']
  export const RAIL_MOST: Said['RAIL_MOST']
  export const MACHINE_IDLE: Said['MACHINE_IDLE']
  export const MACHINE_DONE: Said['MACHINE_DONE']
  export const INBOX_CLEAR: Said['INBOX_CLEAR']
  export const machineCounts: Said['machineCounts']
  export const machineCountsOf: Said['machineCountsOf']
  export const machineParts: Said['machineParts']
  export const inboxCounts: Said['inboxCounts']
  export const inboxParts: Said['inboxParts']
}

declare module '*/assets/call-words.js' {
  type Words = typeof import('@tade/core/call-fold')
  export const kindOf: Words['kindOf']
  export const runSummary: Words['runSummary']
  export const standsAlone: Words['standsAlone']
  export const took: Words['took']
  export const tokensSaid: Words['tokensSaid']
}

declare module '*/assets/tool-said.js' {
  export interface Tabular {
    columns: string[]
    rows: unknown[][]
  }
  export const CELL_MOST: number
  export const TABLE_ROWS: number
  export function parsedJson(text: string): { value: unknown; cut: boolean } | null
  export function tabularOf(value: unknown): Tabular | null
  export function tableSaid(table: Tabular, cut?: boolean): string
  export function cellOf(value: unknown): string
  export function tableLines(table: Tabular, cut?: boolean, most?: number): string[]
  export function tableIn(text: string): { table: Tabular; cut: boolean } | null
  export function errorSaid(text: string): string
  export function answerShown(
    text: string,
    failed?: boolean,
  ): {
    kind: 'table' | 'error' | 'text'
    head: string
    lines: string[] | null
    whole: string
    more: boolean
  }
}

declare module '*/assets/store.js' {
  export const SPEAKS: number
  /**
   * Deliberately loose. These declarations exist so a test can *call* the
   * browser's copy of a rule; the shapes themselves are `protocol.ts`'s, and a
   * second typed description of them here would be a second schema that
   * nothing holds to the first.
   */
  export type Store = Record<string, any>
  export function emptyStore(): Store
  export function applySnapshot(store: Store, snapshot: unknown): string | null
  export function applyDelta(store: Store, delta: unknown): string | null
  export function rowsOf(store: Store, collection: string): readonly any[]
  export function projectsOf(store: Store): readonly any[]
  export function queueIn(store: Store, project: string | null): readonly any[]
  export function chatOf(store: Store): readonly any[]
  export function talkOf(store: Store): any
  export const WAITING: readonly string[]
  export function intakeOf(store: Store, project?: string | null): readonly any[]
  export function intakeWaiting(store: Store, project?: string | null): readonly any[]
  export function omitted(store: Store, collection: string): number
}

declare module '*/assets/controls.js' {
  /**
   * Only `keyOf` is declared, because only `keyOf` is a rule rather than a
   * renderer: the key a press mints has to be one the server's own `KEY`
   * accepts, and two presses must never mint the same one. What the screens
   * *draw* is checked in a browser and over their own text.
   */
  export function keyOf(): string
}

declare module '*/assets/dom.js' {
  /**
   * Only the algorithms are declared. The rest of `dom.js` makes elements,
   * which is a thing to look at in a browser rather than to describe twice.
   */
  export function keyed<R>(
    parent: unknown,
    rows: readonly R[],
    keyOf: (row: R) => string | number,
    create: (row: R) => unknown,
    fill: (node: never, row: R) => void,
  ): void
  export function placeholderOn(input: {
    clientWidth: number
    getAttribute(name: string): string | null
    setAttribute(name: string, value: string): void
  }): (words: string, ...briefs: string[]) => void
}

declare module '*/assets/shell.js' {
  export function barsFor(
    standing: string,
    connection: unknown,
    store: unknown,
    now: number,
    tries: number,
    extra?: readonly unknown[],
  ): { key: string; glyph: string; lead: string; under?: string; tone?: string }[]
  export const ENDING_WARNS_MS: number
  export function endingBar(
    until: string | undefined,
    now: number,
  ): { key: string; lead: string; under: string } | null
}

/**
 * The conversation screen, of which mostly the **decisions** are declared: why
 * there is no box, who said a line, what a line says and what mark it takes,
 * what Tade is doing while it answers — and the draft, which is the one piece
 * of state a navigation would otherwise take. The renderers are declared as
 * loosely as a node of a test's own document, for `talk-client.test.ts`,
 * which asks what they drew rather than trusting a type for it.
 */
declare module '*/assets/talk.js' {
  export function reasonFor(talk: unknown): string
  export function draftStore(): { get(): string; set(said: unknown): void }
}

declare module '*/assets/markdown.js' {
  export function hrefOf(address: unknown): string | null
  export function partsOf(text: string, from?: number): { start: number; src: string }[]
  // biome-ignore lint/suspicious/noExplicitAny: the blocks are the reader's own shapes
  export function blocksOf(text: string, depth?: number): any[]
  // biome-ignore lint/suspicious/noExplicitAny: the inline parts are the reader's own shapes
  export function inlineOf(text: string, depth?: number): any[]
  export function blockNodes(blocks: unknown[]): unknown[]
  export function markdownIn(
    node: unknown,
    text: unknown,
    // biome-ignore lint/suspicious/noExplicitAny: the blocks are the reader's own shapes
    settle?: ((blocks: any[]) => any[]) | null,
  ): void
}

declare module '*/assets/conversation.js' {
  export const CALL_STATES: Record<string, { glyph: string; word: string; tone: string }>
  export function wordsIn(node: unknown, said: unknown, markdown: boolean): void
  // biome-ignore lint/suspicious/noExplicitAny: a node of whichever document a test installs
  export function callRow(): any
  export function callIn(node: unknown, one: unknown, at?: string | null): void
  export function answersWith(
    ask: (method: string, path: string) => Promise<{ status: number; body: unknown }>,
  ): void
}

declare module '*/assets/icons.js' {
  export function icon(name: string, extra?: string): unknown
}

declare module '*/assets/shell-bars.js' {
  export function shellBars(
    standing: {
      refused: string | null
      copyHidden?: string | null
      restart: boolean
      hidden?: boolean
      theirs?: boolean
      restarting?: { going: boolean; returned?: boolean; said: string | null }
      changed: boolean
      newer: boolean
    },
    does: {
      reload: () => void
      update: () => void
      restart?: () => void
      hide?: () => void
      trust?: () => void
      hideCopy?: (why: string) => void
    },
  ): readonly {
    key: string
    lead: string
    under: string
    press?: { said: string; does: () => void }
    shut?: () => void
  }[]
}

declare module '*/assets/restart.js' {
  export const RELOAD_PATH: string
  export const GONE_BY_MS: number
  export const DID_NOT_GO: string
  export function restarter(
    ctx: {
      ask: (
        method: string,
        path: string,
        body?: unknown,
      ) => Promise<{ status: number; body: unknown }>
      session: () => unknown
      revOf?: () => number
    },
    paint: () => void,
    later?: (fn: () => void, ms: number) => unknown,
  ): {
    standing(): {
      theirs: boolean
      stops: number
      armed: boolean
      busy: boolean
      going: boolean
      returned: boolean
      failed: boolean
      said: string | null
      cannot: boolean
    }
    press(): Promise<void>
    going(): boolean
    ended(): void
    back(): boolean
  }
}

declare module '*/assets/sign-in.js' {
  export const SIGN_IN_PATH: string
  export const EVERY_MS: number
  export const SIGN_IN_KEYS: readonly (readonly [string, string, string])[]
  export function isLogin(said: unknown): boolean
  export function signInSaid(standing: unknown): string
  export function linkOf(standing: unknown): string | null
  export function signInSheet(
    ctx: unknown,
    later?: (run: () => void, ms: number) => unknown,
    unlater?: (timer: unknown) => void,
  ): {
    node: unknown
    open(from?: unknown): Promise<unknown>
    close(): void
  }
}

declare module '*/assets/acts.js' {
  export const NEEDS: Readonly<Record<string, string>>
  export function actsOf(session: unknown): {
    steer: boolean
    ask: boolean
    agents: boolean
    projects: boolean
  }
  export function reloadAllowed(session: unknown): boolean
  export function stopBody(talk: unknown, key: string, rev: number): Record<string, unknown>
  export function standingOf(
    verb: string,
    row: unknown,
    acts: { steer: boolean; agents?: boolean; projects?: boolean },
  ): { kind: 'off' | 'no' | 'yes'; how?: string; why: string }
  export function bodyFor(
    verb: string,
    row: unknown,
    key: string,
    rev: number,
    typed: Record<string, unknown>,
  ): Record<string, unknown>
  export function afterAnswer(
    answer: unknown,
    sentence: string,
  ): {
    ok: boolean
    clear: boolean
    said: string
    moved: boolean
    trouble: { title: string; fix: string } | null
  }
}

declare module '*/assets/install.js' {
  export const CACHE_PREFIX: string
  export const NOT_SECURE: string
  export function installable(): boolean
  export const LOOK_EVERY_MS: number
  export function startInstall(
    shell: { install?: boolean; keepsView?: boolean } | null,
    told: (what: 'update' | 'gone') => void,
    quiet?: () => boolean,
  ): Promise<'on' | 'off' | 'insecure' | 'untrusted' | 'cannot'>
  export function shellChanged(quiet: () => boolean): Promise<'asked' | 'reload' | 'held'>
  export function refusedFor(err: unknown, protocol: string | undefined): 'untrusted' | 'cannot'
  export function refreshShell(): Promise<void>
  export function behind(
    serving: string | undefined,
    quiet: () => boolean,
    told: () => void,
  ): Promise<void>
  export function servedVersion(): Promise<string | false | null | undefined>
  export function forget(): Promise<void>
}

declare module '*/assets/offline.js' {
  export const KEPT: readonly string[]
  export const VIEW_KEY: string
  export const VIEW_CACHE: string
  /**
   * Deliberately loose, like `store.js`'s. What a test asks of these is that
   * the record is numbers and nothing else, which is a property rather than a
   * shape — and a typed shape here would be a second description of the
   * allow-list that nothing holds to the first.
   */
  export function countsOf(store: Record<string, any>, savedAt: number): Record<string, any>
  export function onlyKept(value: unknown): Record<string, any> | null
  export function saveView(counts: Record<string, any>): Promise<boolean>
  export function readView(): Promise<Record<string, any> | null>
  export function forgetView(): Promise<void>
}

/**
 * Notifications, from the page's side.
 *
 * The six words and the sentence for each are declared, because they are the
 * decisions: which of them this device is at, and what somebody reads about
 * it. The control that draws them is `pages.js` and is deliberately absent,
 * for the reason at the head of this file.
 */
declare module '*/assets/push.js' {
  export const NOT_OFFERED: string
  export const CANNOT: string
  export const INSECURE: string
  export const DENIED: string
  export const OFF: string
  export const ON: string
  export const NEEDS_HOME_SCREEN: string
  export const PUSH_SAID: Readonly<Record<string, string>>
  export function pushable(): boolean
  export function pushState(
    shell: { notifying?: { offered?: boolean; key?: string } } | null,
  ): Promise<string>
  export function subscribe(
    shell: { notifying?: { offered?: boolean; key?: string } } | null,
    ask: (method: string, path: string, body: unknown) => Promise<{ status: number }>,
  ): Promise<string>
  export function showTest(): Promise<{ shown: boolean; why: string }>
  export function unsubscribe(
    ask: (method: string, path: string, body: unknown) => Promise<{ status: number }>,
  ): Promise<string>
  export function resend(
    shell: { notifying?: { offered?: boolean; key?: string } } | null,
    ask: (method: string, path: string, body: unknown) => Promise<{ status: number }>,
  ): Promise<boolean>
  export const LOOKING_MS: number
  export const CLEARING_MS: number
  export function clearRead(
    shell: { notifying?: { offered?: boolean; key?: string } } | null,
    ask: (
      method: string,
      path: string,
    ) => Promise<{ status: number; body?: { thread?: unknown } | null }>,
    page?: EventTarget,
  ): void
  export function looking(
    shell: { notifying?: { offered?: boolean; key?: string } } | null,
    ask: (method: string, path: string, body: unknown) => Promise<{ status: number }>,
    page?: {
      visibilityState: string
      addEventListener(kind: string, run: () => void, options?: unknown): void
    },
  ): void
  export function bodyOf(made: {
    toJSON(): { endpoint?: string; keys?: Record<string, string> }
  }): {
    endpoint: string
    p256dh: string
    auth: string
  }
  export function keyBytes(key: string): Uint8Array
}

declare module '*/assets/passkey.js' {
  type You = {
    clear?: boolean
    passkey?: {
      asks: boolean
      offered?: boolean
      made: boolean
      proven: boolean
      until: string | null
      makeBy: string | null
      hours: number
    } | null
  } | null
  type Asker = (
    method: string,
    path: string,
    body?: unknown,
  ) => Promise<{ status: number; body: Record<string, unknown> | null }>
  export interface Bar {
    key: string
    tone?: string
    glyph: string
    lead: string
    under: string
    press?: { said: string; does: () => void }
  }
  export const FRESH_MS: number
  export const GIVE_UP_MS: number
  export const RETRY_MS: number
  export function passkeyNeed(you: You): 'nowhere' | 'make' | 'use' | 'missed' | null
  export function mustLogIn(you: You): boolean
  export function passkeyBar(
    need: 'nowhere' | 'make' | 'use' | 'missed' | null,
    you: You,
    now: number,
    state: { busy?: boolean; said?: string; does?: () => void },
  ): Bar | null
  export function passkeys(deps: {
    ask: Asker
    freshen: () => Promise<void>
    paint: () => void
    credentials?: () => {
      create(opts: { publicKey: Record<string, unknown>; signal?: unknown }): Promise<unknown>
      get(opts: { publicKey: Record<string, unknown>; signal?: unknown }): Promise<unknown>
    }
    now?: () => number
  }): { bars(you: You, at?: number): Bar[]; ready(): void; press(): Promise<void> }
  export function bytesOf(text: string): Uint8Array
  export function textOf(buffer: ArrayBuffer | Uint8Array): string
  export function creationIn(options: Record<string, unknown>): Record<string, unknown>
  export function requestIn(options: Record<string, unknown>): Record<string, unknown>
  export function answerOf(made: unknown, ceremony: string): Record<string, unknown>
  export function refusedBy(error: unknown, at?: { ms?: number; host?: string }): string
  export const UNTRUSTED: string
  export const AT_ONCE: string
  export const AT_ONCE_LOCAL: string
  export const AT_ONCE_MS: number
}

declare module '*/assets/next/pair.js' {
  type Step = { title: string; sub: string }
  export const FLOWS: { handheld: readonly Step[]; computer: readonly Step[] }
  export const STEP_COUNT: number
  export const IN_AFTER_MS: number
  export const MEANS: string
  export function ticketOf(hash: string): string | null
  export function formOf(agent: string | undefined, coarse: boolean | undefined): string
  export function stepOf(ticket: boolean, phase: string): number
  export function deviceWord(agent: string | undefined): string
  export function pairPage(of: {
    ask: (...said: unknown[]) => Promise<{ status: number; body: unknown }>
    ticket: string | null
    agent: string | undefined
    coarse: boolean | undefined
    enter: () => void
    again: () => void
  }): { node: HTMLElement; standing(status: number): void }
  export function inHere(
    ask: (...said: unknown[]) => Promise<{ status: number; body: unknown }>,
    agent: string | undefined,
  ): Promise<boolean>
  export function startPairing(): Promise<void>
}

declare module '*/assets/next/unreached.js' {
  export function lastSaid(view: unknown, now: number): string | null
  export function unreached(of: {
    ask: (signal: AbortSignal) => Promise<{ status: number; body: unknown }>
    answered: (mine: { status: number; body: unknown }) => boolean
    kept: () => Promise<unknown>
    now: () => number
    later?: (run: () => void, ms: number) => unknown
    unlater?: (timer: unknown) => void
  }): { node: HTMLElement; wake(): void }
}

declare module '*/assets/trouble.js' {
  export interface Trouble {
    title: string
    /** The cause, in one sentence. */
    why?: string
    fix: string
    /** The *how to fix this* list, in the order the steps are done. */
    steps?: readonly string[]
  }
  type Answer = { status: number; body: unknown } | null | undefined
  export const AWAY_PLACE: string
  export const TROUBLES: Record<string, Required<Trouble>>
  export const TOO_OLD: Required<Trouble>
  export const UNKNOWN_TROUBLE: Required<Trouble>
  export function needsOf(body: unknown): string[]
  export function troubleOf(answer: Answer, where?: string): Required<Trouble> | null
  export function unheard(answer: { status: number; body: unknown }): boolean
  export function theirsTrouble(answer: Answer): Required<Trouble> | null
  export function troubleSaid(trouble: Trouble): string
}

declare module '*/assets/room.js' {
  interface RoomRoot {
    classList: { toggle: (name: string, on: boolean) => boolean }
    style: {
      setProperty: (name: string, value: string) => void
      removeProperty: (name: string) => string
    }
  }
  export function roomOn(root?: RoomRoot): void
}

declare module '*/assets/next/place.js' {
  export interface Place {
    view: string
    project: string | null
    of: string
    at: string
    task: string | null
    /** The Inbox item on the card, by its id (`?i=`). */
    item: string | null
    /** The Agents side's section to open (`?s=`): `SECTIONS`, or null. */
    section?: string | null
    projects: readonly string[]
    byProject: boolean
    machine?: string
    /** What the page of every to-do is narrowed by (`?q=`, `in=`, `part=`, `whose=`). */
    sift?: Partial<Record<'q' | 'project' | 'part' | 'whose', string>> | null
    /** The whole machine's terminals, or the Threads place's channels themselves (`?list=1`). */
    list?: boolean
  }
  export const DESK: string
  export const HOME: Place
  export const EVERY_TODO: string
  export function planPlace(project: string): Place
  export function crossPlace(place: Place): boolean
  export function threadsUp(place: Place): Place
  export function onCard(place: Place): boolean
  export function placeOf(search: string): Place
  export function placeAt(pathname: string, search: string): Place
  export function pathOf(place: Place): string
  export function toggled(list: readonly string[], one: string): string[]
  export function filtered(place: Place): boolean
  export function inFilter(place: Place, row: { project: string }): boolean
  export function filterSaid(place: Place): string
  export function docIdOf(task: string, name: string): string
  export function docOf(id: string | null): { task: string; name: string } | null
  export const MACHINE: Place
  export const SECTIONS: readonly string[]
  export const MOVED_VIEWS: readonly string[]
  export function moved(place: Place): Place
  export interface Tree {
    project: string
    of: string
  }
  export const TREE_VIEWS: readonly string[]
  export function onTree(place: Place): boolean
  export function treePlace(place: Place, tree: Tree, view: string, at?: string): Place
  export function onShells(place: Place): boolean
  export function shellPlace(
    project: string | null,
    of?: string,
    at?: string,
    machine?: string,
  ): Place
  export function shellList(place: Place): Place
  export function onTimeline(place: Place): boolean
  export function timelinePlace(project: string, of: string): Place
}

declare module '*/assets/next/timeline-screen.js' {
  type ActivityOut = import('../src/protocol.ts').ActivityOut
  type Moments = Pick<ActivityOut, 'here' | 'activity' | 'earlier'>
  export interface TimelineRow {
    key: string
    when: string
    at: string
    said: string
    tone: '' | 'ok' | 'bad' | 'need'
  }
  export function timelineOf(
    answer: Moments | null,
    now: number,
  ): { rows: TimelineRow[]; earlier: boolean; none: string }
  export function heldWith(held: Moments | null, answer: ActivityOut, back?: boolean): Moments
  export function pathFor(task: string, before?: string | null): string
}

declare module '*/assets/next/plain.js' {
  type PlainAsk = import('../src/plain.ts').PlainAsk
  type PlainPress = import('../src/plain.ts').PlainPress
  export const PLAIN_WORDS: Readonly<Record<string, { name: string; said: string }>>
  export const PLAIN_VIEWS: readonly string[]
  export function plainPath(
    page: string,
    wanted?: { at?: string; find?: string; from?: string },
  ): string
  export function bodyOf(
    press: Pick<PlainPress, 'typed' | 'was' | 'about'>,
    filled: Record<string, string>,
    key: string,
    rev: number,
  ): Record<string, unknown>
  export function filledIn(
    asks: readonly Pick<PlainAsk, 'name' | 'label' | 'value' | 'empty'>[],
    values: Record<string, string>,
  ): { filled: Record<string, string>; missing: string[] }
  export function plainWhy(why: string, page?: string): string
}

declare module '*/assets/next/plain-own.js' {
  export const ACCOUNTS_ASKED: Record<string, string>
  export function leftSaid(until: string, now: number): string
  export function sharesPage(answer: unknown, now: number): any
  // The same parts the machine sends for the others, with a door in each press.
  export function accountsPage(answer: unknown): any
  export function reloadPart(stops: number, armed?: boolean): any
  export function reloadWarning(stops: number): string
  export function devicesPage(
    away: unknown,
    mine: string,
    told: { on: boolean; can: boolean; said: string },
    now: number,
  ): any
  export function toldOf(
    state: string,
    words: { ON: string; OFF: string; PUSH_SAID: Readonly<Record<string, string>> },
  ): { on: boolean; can: boolean; said: string }
}

declare module '*/assets/next/tree-line.js' {
  export function lineSaid(
    of: { path: string; line: number; removed?: boolean; sha?: string },
    words: string,
  ): string
  export function commentsName(key: string): string
  export function reopens(at: { agent: string; how?: string }): string
  export const REVIEW_MOST: number
  export const REVIEW_WORDS_MOST: number
  export const COMMENT_MOST: number
  export interface ReviewLine {
    path: string
    line: number
    side: 'new' | 'old'
    commit: string
    words: string
  }
  export function placeOf(at: string): Omit<ReviewLine, 'words'> | null
  export function reviewOf(comments: readonly { name?: string; at: string; words: string }[]): {
    comments: ReviewLine[]
    names: (string | undefined)[]
    over: string | null
  }
}

declare module '*/assets/next/tree-files.js' {
  export const WIDE: string
}

declare module '*/assets/next/tree-edit.js' {
  export const SOURCE_MOST: number
  export function unsavedWhy(one: { blob: string; text: string; words: string }): string
  export function saveBody(
    at: { tree: { project: string; of: string }; path: string },
    one: { blob: string; words: string },
    key: string,
    rev: number,
  ): Record<string, unknown>
}

declare module '*/assets/next/trees.js' {
  import type { Row } from '*/assets/next/folds.js'
  import type { Place, Tree } from '*/assets/next/place.js'

  /** An answer's parts, loose: they are the server's own (`src/trees.ts`). */
  type Body = Record<string, any>
  interface Asks {
    ask(method: string, path: string): Promise<{ status: number; body: any }>
    now(): number
  }
  export const TREE_SAID: Readonly<Record<string, string>>
  export const LIST_MS: number
  export const RUNNING_MS: number
  export function whySaid(why: string): string
  export function treeOf(place: Place): Tree | null
  export function sameTree(a: Tree | null, b: Tree | null): boolean
  export function treePath(tree: Tree, kind: string, asked?: Record<string, unknown>): string
  export function listReader(
    ctx: Asks,
    kind: string,
    rows: string,
    changed: () => void,
  ): {
    held(): Body | null
    reading(): boolean
    failed(): boolean
    goodAt(): number
    open(tree: Tree, asked?: Record<string, unknown>): void
    close(): void
    again(): void
    fresh(now: number, most?: number): void
    more(from: number): void
  }
  export function pieceReader(
    ctx: Asks,
    changed: () => void,
  ): {
    held(): Body
    open(one: { tree: Tree; kind: string; asked: Record<string, unknown>; end: boolean }): void
    close(): void
    again(): void
    more(): void
    earlier(): void
    follow(): void
    retry(): void
  }
  export interface DiffAt {
    old: number | null
    now: number | null
  }
  export function freshDiff(): DiffAt
  export function diffRows(words: string, at: DiffAt): DiffRow[]
  export interface DiffRow {
    kind: string
    old: number | null
    now: number | null
    words: string
    line?: number
  }
  export function splitRows(
    rows: readonly DiffRow[],
  ): ({ old: DiffRow | null; now: DiffRow | null } | { whole: DiffRow })[]
  export function tagSaid(file: Body): string
  export function linesSaid(n: number | null, sign: string): string
  export function changesSaid(page: Body): string
  export function commitSaid(one: Body, now: number): string
  export function tookSaid(seconds: number | null): string
  export function checkGroup(state: string): string
  export function standSaid(page: Body): { word: string; said: string; group: string }
  export function checkSaid(one: Body, now: number): string
  export function overruledSaid(one: Body | null, now: number): string
  export function answerSaid(one: Body): string
  export function verdictSaid(one: Body, now: number): string
  export function raisedSaid(one: Body, now: number, ofProject: boolean): string
  export function readingSaid(page: Body, tree: Tree, now: number): string[]
  export function reviewSaid(one: Body, now: number): string
  export function reviewGroup(one: Body): string
  export function reviewFor(page: Body | null, tree: Tree, branch: string): Row | null
  export function readySaid(
    page: Body,
    may: { kind: string; why?: string },
    checks: Body | null,
  ): { kind: 'no' | 'red' | 'ready'; word: string; said: string }
  export function crumbsOf(path: string): { name: string; at: string }[]
  export function opensFirst(files: readonly Body[], most?: number): Set<string>
}

declare module '*/assets/next/tree-say.js' {
  export const COMMENT_MOST: number
  export function cameOf(answer: { status: number; body: unknown }): 'posted' | 'no' | 'unknown'
  export function unsentWhy(words: string): string
}

declare module '*/assets/next/tree-reviews.js' {
  export function mergeBand(
    ctx: unknown,
    again: () => void,
  ): { node: unknown; press(): void; update(next: unknown): void }
}

declare module '*/assets/next/tree-checks.js' {
  export const REASON_MOST: number
  export function logAt(one: { id: string; log: string }): string
  export function logOf(at: string): { check: string; log: string } | null
}

declare module '*/assets/next/review-rows.js' {
  import type { Row } from '*/assets/next/folds.js'
  export const REVIEWS_MS: number
  export function reviewRows(ctx: unknown): {
    due(now: number): void
    rows(rows: readonly Row[]): Row[]
  }
}

declare module '*/assets/next/list.js' {
  type Still = import('../scripts/still-dom.ts').StillElement
  export function listOf(ctx: unknown): { node: Still; update(view: unknown): void }
}

/** The Desk's entry: it starts the page, and gives nothing back. */
declare module '*/assets/next/boot.js' {}

declare module '*/assets/next/folds.js' {
  import type { Place } from '*/assets/next/place.js'
  import type { Store } from '*/assets/store.js'
  export const GROUPS: readonly { key: string; word: string; open: boolean }[]
  export const MARK_WORDS: Readonly<Record<string, string>>
  export const PLAN_WARM: number
  export const PLAN_TIGHT: number
  export function pressureOf(used: number): 'done' | 'need' | 'fail'
  /** One row of the Desk: loose, as the store it is folded out of is. */
  export type Row = Record<string, any>
  export interface Section {
    key: string
    word: string
    open: boolean
    rows: readonly Row[]
    rest?: readonly Row[]
    /** What was answered and not carried, read on at its foot: whose, and how many. */
    paged?: 'mine' | 'tade' | 0
    left?: number
  }
  export function groupOf(task: unknown, queued?: unknown): string
  export function rowMark(row: Row): string
  export function runningAgentCount(
    projects: readonly { counts?: { working?: number } }[],
  ): number | null
  export function everyRow(store: Store): Row[]
  export function keyOf(id: string): string
  export function sectionsOf(rows: readonly Row[], place: Place): Section[]
  export function queuedIn(rows: readonly Row[], place: Place): number
  export function docsIn(rows: readonly Row[], place: Place): number
  export interface Counted {
    name: string
    need: number
    work: number
    queue: number
  }
  export function projectsIn(store: Store, rows: readonly Row[]): (Counted & { rows: number })[]
  export function machinesIn(
    rows: readonly Row[],
    live: boolean,
  ): (Counted & { up: boolean; said: string })[]
  export interface Limit {
    key: string
    name: string
    why: string | null
    pays: 'plan' | 'per-token'
    remembered: boolean
    at: number | null
    windows: { label: string; used: number; resetsAt: number | null }[]
    reset: { label: string; at: number | null }[]
  }
  export function limitsOf(store: Store): Limit[]
  export function shareSaid(limit: { remembered: boolean }, used: number): string
  export function openedIn(rows: readonly Row[], place: Place): Row | null
  export function crossed(
    was: readonly { key: string; name: string }[] | null,
    is: readonly { key: string; name: string }[],
  ): string
}

declare module '*/assets/next/work.js' {
  import type { Row, Section } from '*/assets/next/folds.js'
  import type { Place } from '*/assets/next/place.js'
  import type { Store } from '*/assets/store.js'
  export interface Host {
    key: string
    project: string
    row: Record<string, any>
    desk: Record<string, any> | null
  }
  export interface QueueItem {
    key: string
    row: Row
    n: number | null
    you: boolean
    docs?: readonly Row[]
    /** Where it stands by itself, whoever's agents it waits for. */
    stands: string
    route: string
  }
  export interface QueueView {
    key: string
    host: Host
    agents: Agents
    paused: { by: string | null; at: string | null; everywhere: boolean } | null
    items: readonly QueueItem[]
    aside: readonly QueueItem[]
  }
  export interface Agents {
    work: number
    wait: number
    idle: number
  }
  export function agentsOf(host: Host, rows: readonly Row[]): Agents
  export function agentsSaid(agents: Agents): string
  export function momentSaid(at: string | number | null | undefined, now: number): string
  export function hostsOf(store: Store, place: Place): Host[]
  export function queueView(host: Host, rows: readonly Row[], now: number): QueueView
  export function pausedSaid(view: QueueView, now: number, press: boolean): string
  export interface Queues {
    views: readonly QueueView[]
    queued: number
    aside: number
    agents: Agents
  }
  export function checksOf(
    host: Host,
    now: number,
  ): {
    said: string
    bad: boolean
    none: string
    list: readonly { key: string; name: string; bad: boolean; group: string; said: string }[]
  }
  export function costSaid(spend: unknown, when?: string): string
  export interface Closed {
    key: string
    project: string
    n: number
  }
  export function closedWaiting(store: unknown, place: unknown): Closed[]
  export function closedWaitingSaid(one: Closed): string
  export function factsFor(host: Host): { key: string; said: string; under: string }[]
  export function clocksOf(
    host: Host,
    now: number,
  ): {
    key: string
    clock: Record<string, any>
    name: string
    paused: boolean
    bad: boolean
    said: string
    when: string
  }[]
  export interface Over {
    key: string
    name: string
    said: string
    mark: string
    today: boolean
    row: Row | null
  }
  export function overOf(host: Host, rows: readonly Row[], now: number): Over[]
  export function projectView(
    store: Store,
    rows: readonly Row[],
    name: string,
    place: Place,
    now: number,
  ): {
    name: string
    here: boolean
    sections: readonly Section[]
    host: Host | null
    facts: ReturnType<typeof factsFor>
    queue: QueueView | null
    clocks: ReturnType<typeof clocksOf>
    over: readonly Over[]
  }
  export function projectsView(
    store: Store,
    rows: readonly Row[],
    place: Place,
    now: number,
    inboxRows?: readonly Row[],
  ): {
    key: string
    name: string
    need: number
    paused: boolean
    where: string
    red: string
    said: string
  }[]
}

declare module '*/assets/plan-layout.js' {
  type Plan = typeof import('@tade/core/plan-layout')
  export const inPlan: Plan['inPlan']
  export const onPath: Plan['onPath']
  export const planCounts: Plan['planCounts']
  export const layoutPlan: Plan['layoutPlan']
  export const reasonsOf: Plan['reasonsOf']
}

declare module '*/assets/next/plan-picture.js' {
  import type { Row } from '*/assets/next/folds.js'
  export interface Wait {
    from: string
    to: string
    why: string
  }
  export interface Box {
    id: string
    row: Row | null
    /** Its project, where that is not the plan's. */
    other: string
    name: string
    /** The one whose page the picture is on. */
    here: boolean
    work: boolean
    queued: boolean
    /** Starts once what works now is done. */
    next: boolean
    /** Held, failed or waiting for somebody: never folded away. */
    calls: boolean
    mark: string
    word: string
    says: string
    cost: string
  }
  export interface PlanOf {
    boxes: Box[]
    waits: Wait[]
  }
  export function countsOf(plan: PlanOf): string
  export interface Line {
    from: number
    to: number
    lane: number
  }
  export interface Card {
    key: string
    /** A task each, or `box: null` with the tasks folded into one count. */
    rows: { id: string; box: Box | null; of: string[] }[]
    folds: boolean
    lanes: number[]
    lines: Line[]
    undrawn: number[]
    wide: number
  }
  export const CARD_MOST: number
  export const CARD_KEEP: number
  export const LANES: number
  export const RAIL: Readonly<Record<'wide' | 'first' | 'turn' | 'after', number>>
  export function planIn(
    rows: readonly Row[],
    project: string,
    now: number,
    path?: string | null,
    all?: boolean,
  ): PlanOf
  export function stepsOf(plan: PlanOf): string[][]
  export function cardsOf(plan: PlanOf, opened?: ReadonlySet<string>): Card[]
  export function lineIn(card: Pick<Card, 'lanes'>, line: Line, ys: readonly number[]): string
  export function pictureOf(
    ctx: unknown,
    opts?: { acts?: (box: Box) => { key: string; nodes: any[] } | null },
  ): {
    node: any
    update(plan: PlanOf): void
    reset(): void
  }
}

declare module '*/assets/next/plan-screen.js' {
  export function planScreen(
    ctx: unknown,
    shell: unknown,
  ): { node: any; title: any; update(view: unknown): void; close(): void }
}

declare module '*/assets/next/work-acts.js' {
  import type { Row } from '*/assets/next/folds.js'
  import type { Host, QueueItem, QueueView } from '*/assets/next/work.js'
  export interface Act {
    verb: string
    word: string
    typed: Record<string, unknown>
    off: boolean
    why: string
    key: string
    sure?: string
    /** On Remove: the work that waits for this one and is left held by removing it. */
    holds?: string[]
  }
  export function standingOn(
    host: Host,
    verb: string,
    session: unknown,
  ): { kind: string; why: string; via?: 'tade' }
  export function queueActs(view: QueueView, item: QueueItem | undefined, session: unknown): Act[]
  export function waitersOn(view: QueueView, row: Row): string[]
  export function meantForTade(words: string): boolean
  export function pressOn(
    ctx: {
      ask(method: string, path: string, body: Record<string, unknown>): Promise<unknown>
      revOf(): number
      sentence(answer: unknown): string
    },
    host: Host,
    verb: string,
    typed?: Record<string, unknown>,
    key?: string,
  ): Promise<{ ok: boolean; said: string; lost?: boolean; unsure?: boolean }>
}

declare module '*/assets/next/words.js' {
  export const STEER_MOST: number
  export const WHYS: Readonly<Record<string, string>>
  export function whySaid(why: string): string
  export function agentDoing(task: unknown, queued: unknown, group: string): string
  export function doingSaid(doing: unknown): string
  export function laneAsked(task: unknown): { form: boolean; what: string } | null
  export function agoSaid(at: number | null | undefined, now: number): string
  export function untilSaid(at: number | null | undefined, now: number): string
}

declare module '*/assets/next/sizes.js' {
  export const SIZES: Record<
    'rail' | 'side' | 'list' | 'orch' | 'orchw',
    { prop: string; min: number; max: number; start: number; axis: 'x' | 'y'; word: string }
  >
  export const STEP: number
  export function sized(name: string, px: number, room?: number): number
  export function startIn(
    name: string,
    opened: { width: number; height: number; fine: boolean },
  ): number
  export type Dock = 'bottom' | 'right' | 'left'
  export const DOCKS: readonly Dock[]
  export function roomIn(
    name: string,
    has: {
      width: number
      height: number
      rail: number
      column: number
      panel: number
      dock: Dock
    },
  ): number
  type Kept = { [name in 'rail' | 'side' | 'list' | 'orch' | 'orchw']?: number } & { dock?: Dock }
  export function sizesIn(text: string | null | undefined): Kept
  export function sizesKept(): Kept
  export function dragged(
    name: string,
    from: number,
    by: number,
    room?: number,
    after?: boolean,
  ): number
  export const TABLET_ORCH: number
  export function sizesOn(
    body: unknown,
    tablet?: boolean,
  ): {
    now(name: string): number
    shown(name: string): number
    dock(): Dock
    tabletShape(on: boolean): void
    dockTo(at: Dock): void
    set(name: string, px: number, kept?: boolean): number
    reset(name: string): number
    grip(name: string): any
  }
}

declare module '*/assets/next/dock.js' {
  import type { Dock } from '*/assets/next/sizes.js'
  export const SIDE_FITS: string
  export function standsAt(chosen: Dock, fits: boolean): Dock
  export function dockOf(
    ctx: unknown,
    sizes: unknown,
    talk: unknown,
  ): { update(onTalk: boolean, had: boolean): void }
}

declare module '*/assets/next/dock-move.js' {
  import type { Dock } from '*/assets/next/sizes.js'

  type Box = { left: number; top: number; right: number; bottom: number }
  type Point = { x: number; y: number }
  export function landingAt(to: Point, from: Point, room: Box, own: Box, now: Dock): Dock
  export function landingBox(
    at: Dock,
    room: Box,
    has: { rail: number; height: number; width: number },
  ): { left: number; top: number; width: number; height: number }
  export function moverOf(
    ctx: unknown,
    on: { head(): unknown; sizes: unknown; at(): Dock },
  ): { update(can: boolean): void }
}

declare module '*/assets/next/foot.js' {
  import type { Limit } from '*/assets/next/folds.js'
  import type { Store } from '*/assets/store.js'
  export function extensionsSaid(
    foot: unknown,
  ): { key: string; said: string; tip: string; tone: 'quiet' | 'need' | 'fail' }[]
  export function backgroundSaid(
    jobs: unknown,
    now: number,
  ): {
    said: string
    tip: string
    each: { id: string; what: string; kind: string; age: string }[]
  } | null
  export function machineSaid(
    host:
      | {
          cpu: number | null
          memory: { used: number; total: number } | null
          disk?: { free: number; total: number; volumes: number } | null
        }
      | null
      | undefined,
  ): { said: string; tone: 'quiet' | 'need' } | null
  export function bytesSaid(bytes: number): string
  export function liveSaid(
    how: string,
    fresh: { at: string } | null,
    clock: (at: string) => string,
  ): string
  export interface AccountSaid {
    key: string
    name: string
    known: boolean
    why: string
    parts: {
      label: string
      used: number | null
      said: string
      spoken: string
      tone: string
      resets: string
    }[]
  }
  export function accountsSaid(limits: readonly Limit[], now: number): AccountSaid[]
  export function accountIn(
    accounts: readonly AccountSaid[],
    key: string | null,
    by?: number,
  ): AccountSaid | null
  export function accountSpoken(one: AccountSaid): string
  export interface FootPiece {
    width: number
    priority: number
    shown?: boolean
    fixed?: boolean
  }
  export function footFits(pieces: readonly FootPiece[], room: number, gap?: number): boolean[]
  export function todayOf(
    store: Store,
  ): { spend: Record<string, number | boolean>; floor: boolean } | null
  export function todaySaid(today: unknown): { list: string; billed: string }
}

declare module '*/assets/next/agents.js' {
  import type { Row } from '*/assets/next/folds.js'
  import type { Place } from '*/assets/next/place.js'
  import type { Store } from '*/assets/store.js'
  export function projectNow(
    place: Place,
    rows: readonly Row[],
    names: readonly string[],
  ): string | null
  export function countsOf(
    rows: readonly Row[],
    project: string,
  ): { key: string; glyph: string; n: number }[]
  export function tabsView(
    names: readonly string[],
    rows: readonly Row[],
    chosen: string | null,
    place: Place,
    projectAt?: (project: string) => Place,
  ): {
    key: string
    name: string
    accent: number
    on: boolean
    counts: { key: string; n: number }[]
    /** Whether another press of it opens its plan, or puts that away. */
    more: boolean
    open: boolean
    href: string
  }[]
  export function agentSays(row: Row, group: string): string
  export function agentsView(
    store: Store,
    rows: readonly Row[],
    project: string | null,
    place: Place,
    now: number,
    hideFinished?: boolean,
    scope?: string,
  ): {
    project: string
    agents: {
      key: string
      group: string
      name: string
      tokens: string
      runtime: string
      what: string
      on: boolean
      href: string
    }[]
    queue: { key: string; name: string; why: string; href: string }[]
    /** Where `plan` leads: the plan, out of it again, or nowhere. */
    plan: string
    planned: boolean
    paused: boolean
    host: { project: string; row: unknown; desk: unknown } | null
    clocks: {
      key: string
      name: string
      paused: boolean
      bad: boolean
      clock: { id: string; rev: string; timer?: string; when: string; next: string | null }
    }[]
    clocksSaid: string
    links: { key: string; word: string; n: number | null; said: string; need?: boolean }[]
    queued: number
    queueSaid: string
    hideFinished: boolean
    section: string | null
    started: string
  } | null
  export function projectTabsOf(pick?: ((key: string) => void) | null): {
    node: any
    update(tabs: unknown[]): void
  }
  export function agentsSideOf(
    ctx?: unknown,
    pane?: unknown,
  ): {
    node: any
    update(view: unknown): void
  }
}

declare module '*/assets/next/side-folds.js' {
  export function foldsKept(storage?: Pick<Storage, 'getItem'>): Record<string, boolean>
  export function keepFold(
    key: string,
    open: boolean,
    storage?: Pick<Storage, 'getItem' | 'setItem'>,
  ): void
}

declare module '*/assets/next/side-menu.js' {
  export function projectActs(
    ctx: unknown,
    view: unknown,
    hide: () => void,
  ): { label: string; glyph: string; href?: string; off?: string; pick?(): void }[][]
}

declare module '*/assets/next/side-said.js' {
  interface Said {
    n: number | null
    said: string
    none: boolean
    unread?: boolean
  }
  export function docsSaid(body: unknown): Said | null
  export function changesSaid(body: unknown, base: string): Said | null
  export function filesSaid(body: unknown): Said | null
  export function sideSaid(
    ctx: unknown,
    drawn: () => void,
  ): { of(key: string): Said | null; update(view: unknown): void }
}

declare module '*/assets/next/agent-lifecycle.js' {
  export const leaving: Set<string>
  export function hidesFinished(storage?: Pick<Storage, 'getItem'>): boolean
  export function keepFinishedFilter(
    hide: boolean,
    storage?: Pick<Storage, 'setItem' | 'removeItem'>,
  ): void
  export function showsAgent(
    row: { id: string; task?: { mark?: string } },
    focused: string | null,
    hide?: boolean,
  ): boolean
  export function historyOnly(row: { task: { lane: string; mark: string } }): boolean
  export function removeChosen(
    ctx: {
      ask(method: string, path: string, body: Record<string, unknown>): Promise<unknown>
      revOf(): number
      sentence(answer: unknown): string
      rows(): readonly { key: string; task?: { rev?: string; mark?: string } }[]
      paint?(): void
      announce?(words: string): void
    },
    chosen: readonly { name: string; row: { key: string; task: { rev: string } } }[],
    forgot: (key: string) => void,
  ): Promise<void>
}

declare module '*/assets/next/copy-hidden.js' {
  export function copyHiddenKept(): string | null
  export function keepCopyHidden(why: string): void
  export function trustPageOf(at: string): string
}

declare module '*/assets/next/reload-offer.js' {
  export function offerReload(
    restarting: {
      standing(): {
        busy: boolean
        going: boolean
        failed: boolean
        cannot: boolean
        said: string | null
      }
      back(): boolean
      press(): Promise<void>
    },
    ctx: { announce(said: string): void },
    paint: () => void,
    confirm?: (words: string, does: () => void, opts: { sure: string; what: string }) => void,
  ): Promise<void>
}

declare module '*/assets/next/restart-hidden.js' {
  export function restartPutAway(onDisk: string | null, hiddenFor: string | null): boolean
  export function restartHiddenKept(): string | null
  export function keepRestartHidden(version: string): void
}

declare module '*/assets/next/over.js' {
  export function dialogOf(klass: string, label: string, opts?: { swipe?: boolean }): any
}

declare module '*/assets/next/findable.js' {
  export function findableOf(
    ctx: unknown,
    parts: unknown,
  ): (every: boolean) => { key: string; does: () => void }[]
}

declare module '*/assets/next/find.js' {
  export const FIND_PAGE: number
  export interface Found {
    name: string
    said: string
    group: string
    words?: string
  }
  export function passageOf(words: string, found: string): string
  export interface Looked {
    going: boolean
    done: boolean
    failed: boolean
    to: string | null
    /** What agents said could not be read (`withAgents`). */
    agents?: boolean
  }
  export function lookedSaid(far: Looked | null): string
  export function dateSaid(at: string, now?: number): string
  export function findIn<T extends Found>(items: readonly T[], typed: string): readonly T[]
  export const KIND_RANK: Readonly<Record<string, number>>
  export function settingsFound(
    page: unknown,
  ): (Found & { key: string; where: string; at: string })[]
  export function documentsFound(
    page: unknown,
  ): (Found & { key: string; where: string; id: string })[]
  export function threadsFound(
    places: unknown,
    lists: readonly unknown[],
    recent: unknown,
  ): (Found & { key: string; where: string; group: string; thread: string; home: string })[]
}

declare module '*/assets/next/frame.js' {
  export function frameOf(ctx: unknown): {
    top: { node: any; slot: any; here: any; logo: any }
    foot: { node: any; gear: any; plug: any }
    bars: any
    tabs: { node: any }
    drawerTabs: { node: any }
    list: any
    announce: any
    update(view: unknown): void
  }
  export const ASIDE_PX: number
  export function startedTip(openedAt: string | null | undefined, now: number): string
  export function asideOf(at?: {
    left?: number
    right?: number
    segments?: readonly { left: number; top: number; width: number }[]
  }): number
  export function railRight(
    aside: number,
    segments?: readonly { left: number; top: number; width: number }[],
    screen?: { width?: number; height?: number },
  ): boolean
  export function foldScreen(screen?: { width?: number; height?: number }): boolean
  export function pocketScreen(at?: {
    coarse?: boolean
    right?: boolean
    screen?: { width?: number; height?: number }
  }): boolean
  export function terminalsInDrawer(at?: {
    coarse?: boolean
    right?: boolean
    screen?: { width?: number; height?: number }
  }): boolean
}

declare module '*/assets/next/agents-at.js' {
  import type { Place } from '*/assets/next/place.js'
  export interface AgentRow {
    kind: string
    id: string
    project: string
    group?: string
    queued?: unknown
  }
  export function agentsAtOf(place: unknown): string | null
  export function agentsAtIn(kept: unknown): string | null
  export function agentsAtKept(): string | null
  export function agentsAtKeep(place: unknown, was: string | null): string | null
  export function agentsAtHeld(): {
    at(here?: boolean): string | null
    seen(place: unknown, here?: boolean): void
    back(fallback: unknown, from?: unknown): any
    project(from: Place, project: string, rows: readonly AgentRow[], here?: boolean): Place
  }
  export function goneTo(place: unknown, open: unknown, had: boolean): any
  export function backToList(place: unknown): boolean
}

declare module '*/assets/next/picture-view.js' {
  type Drag = { down: number; across: number; fingers: number }
  type View = { scale: number; x: number; y: number }
  type Room = { width: number; height: number; screenWidth: number; screenHeight: number }
  export const SWIPE_CLOSES: number
  export const SWIPE_STEPS: number
  export const ZOOM_MOST: number
  export function swipeCloses(drag: Drag): boolean
  export function swipeSteps(drag: Drag): -1 | 0 | 1
  export function zoomed(view: View, scale: number, at: { x: number; y: number }, room: Room): View
  export function held(view: View, room: Room): View
  export function stepTo(at: number, by: number, count: number): number
  export function showPicture(
    src: string,
    name?: string,
    from?: unknown,
    all?: readonly { src: string; name?: string }[],
  ): Promise<void>
}

declare module '*/assets/next/picture-open.js' {
  export function opensPicture(
    link: unknown,
    name?: () => string,
    all?: () => readonly { src: string; name?: string }[],
  ): void
}

declare module '*/assets/next/settings-home.js' {
  export const PLACES: readonly { view: string; icon: string }[]
  export const APPEARANCE: string
  export function appearancePage(changed: () => void): any
  export function homeRows(view: {
    tabs?: readonly any[]
    screens?: readonly any[]
    facts?: Record<string, any>
    isServer?: boolean
    at?: string
  }): { key: string; title: string; rows: { key: string; title?: string; said?: string }[] }[]
  export function settingsHome(): {
    node: any
    update(view: {
      tabs: readonly any[]
      chips?: readonly any[]
      screens?: readonly any[]
      facts?: Record<string, any>
      typed: string
      on: boolean
      home: boolean
      isServer?: boolean
      at?: string
    }): void
  }
}

declare module '*/assets/next/phone-drawer.js' {
  export function footOn(view: string, now: string): boolean
  export const MORE: readonly string[]
  export const FOOT: readonly { view: string; word: string; icon: string }[]
  export const DRAWER_EDGE: number
  export const DRAWER_SWIPE: number
  export function drawerGestures(
    node: unknown,
    open: () => void,
    close: () => void,
    edge?: unknown,
  ): void
  export function phoneDrawerOf(ctx: unknown): {
    node: any
    open(): void
    close(): void
    screens(tabs: unknown): void
    update(
      tiles: readonly unknown[],
      view?: string,
      disk?: string | null,
      terminals?: { count: number; shown: boolean },
    ): void
  }
}

declare module '*/assets/next/inbox.js' {
  import type { Row, Section } from '*/assets/next/folds.js'
  import type { Place } from '*/assets/next/place.js'
  export const INBOX: readonly { key: string; word: string; open: boolean }[]
  export const NEW_MS: number
  export type Seen = Map<string, { n: number; at: number | null }>
  export function inboxGroupOf(row: Row): string | null
  export function docSaid(
    row: Row,
    about: { name: string; title?: { words: string } | null },
  ): { name: string; kind: string }
  export function aboutOf(row: Row): { task: string; name: string } | null
  export function moreOf(row: Row): string
  export const MORE_FOLDS: number
  export function questionIn(waiting: unknown): string
  export function seenIn(seen: Seen, rows: readonly Row[], now: number): Seen
  export function inboxOf(
    rows: readonly Row[],
    place: Place,
    seen: Seen,
    now: number,
    answered?: readonly Row[],
    left?: { mine: number; tade: number } | null,
  ): (Section & { fresh: number })[]
  export function foldedRows(
    rows: readonly Row[],
    inbox: unknown,
    keyOf: (id: string) => string,
  ): (Row & { folded?: string | null; waiting?: unknown })[]
  export function answeredRows(inbox: unknown, keyOf: (id: string) => string, now?: number): Row[]
  export function answeredSections(
    done: readonly Row[],
    left?: { mine: number; tade: number } | null,
  ): (Section & { fresh: number })[]
  export function answeredWho(one: {
    by: string
    device: string | null
    said?: string | null
    mine?: boolean
  }): string
  export function needCount(rows: readonly Row[], place?: Place | null): number
  export const ROW_COMMAND: number
  export interface Choice {
    word: string
    typed: Record<string, unknown>
    main: boolean
  }
  export const PERSONA_KEY: string
  export const LEFTOVERS_KEY: string
  export function isLeftovers(row: Row | Record<string, any>): boolean
  export const PROPOSALS: { view: string; task: null; at: string }
  export const ROW_CHOICES: number
  export const ROW_CHOICE: number
  export function questionOf(
    row: Row,
  ): { id: string; options: string[]; recommended: number | null } | null
  export function rowPressOf(row: Row): {
    kind: string
    word: string
    what?: string
    choices?: Choice[]
    question?: { id: string; options: string[]; recommended: number | null }
  } | null
  export function emptySaid(filtered: boolean, at: string): string
  export function itemIdOf(row: Row): string
  export function cardQueue(sections: readonly Section[], skip?: ReadonlySet<string>): Row[]
  export function cardIn(
    queue: readonly Row[],
    id: string | null,
    before?: readonly string[],
  ): Row | null
  export function nextOf(queue: readonly Row[], id: string): Row | null
  export function threadIn(queue: readonly Row[], row: Row): Row[]
  export function upNextOf(
    queue: readonly Row[],
    id: string | null,
    most?: number,
  ): { rows: Row[]; all: number }
  export function kindOf(row: Row): { glyph: string; tone: string; said: string }
  export function agentOf(row: Row): string
  export function askedOf(row: Row): string
  export function briefOf(row: Row): string
  export const LATER_CHOICES: readonly { when: string; word: string }[]
  export function laterWhen(until: number | null, now: number): string
  export function itemRev(rev: string): string
  export function followedSaid(
    followed: { lines: readonly string[]; nothingYet: boolean } | null | undefined,
  ): string
  export function thereRows(
    places: readonly unknown[],
    keyOf: (id: string) => string,
    monoOf: (name: string) => string,
  ): (Row & { machine: string; mono: string; there: { place: any; agent: any } })[]
}

declare module '*/assets/next/inbox-press.js' {
  export function rowPress(
    ctx: unknown,
    row: Record<string, any>,
    type: () => void,
  ): {
    word: string
    does: () => void
    choices?: { word: string; main: boolean; does: () => void }[]
  } | null
  export function dismissOn(
    ctx: unknown,
    row: Record<string, any>,
  ): Promise<{ ok: boolean; said: string }>
  export function leftoversOn(
    ctx: unknown,
    row: Record<string, any>,
    decision: 'start' | 'leave',
  ): Promise<{ ok: boolean; said: string }>
  export function answerOn(
    ctx: unknown,
    verb: 'question' | 'persona',
    row: Record<string, any> | null,
    typed: Record<string, unknown>,
  ): Promise<{ ok: boolean; said: string }>
  export function unseenOf(
    rows: readonly unknown[],
    sent: Set<string>,
  ): { item: string; was: string }[]
  export function sayLooked(
    ctx: unknown,
    rows: readonly unknown[],
    sent: Set<string>,
  ): Promise<void>
  export function laterOf(
    ctx: unknown,
    row: Record<string, any>,
  ): ((when: string) => Promise<{ ok: boolean; said: string }>) | null
  export interface CardAnswer {
    word: string
    main: boolean
    go: () => Promise<{ ok: boolean; said: string }>
    /** What pressing it changes, drawn under it: an option's `sets`, or Always allow's one change. */
    sets?: { path: string; says: string; reach: string }[]
  }
  export function cardActsOf(
    ctx: unknown,
    row: Record<string, any>,
  ): {
    answers: CardAnswer[]
    words: { word: string; go: (said: string) => Promise<{ ok: boolean; said: string }> } | null
    main: { word: string; does: () => void } | null
    open: string | null
    openWord: string
    opens: boolean
  }
  export function handDraft(row: Record<string, any>): string
  export function thereActs(ctx: unknown, row: Record<string, any>): ReturnType<typeof cardActsOf>
}

declare module '*/assets/next/threads.js' {
  type Said = Record<string, any>
  type Facts = {
    key: string
    title: string
    age: string
    loud: boolean
    muted: boolean
    pinned: boolean
    who: string
    says: string
    meta: { said: string; tone: string; group?: string }[]
    tip: string
  }
  type Message = {
    fresh?: boolean
    key: string
    author: string
    by: string
    at: string
    clock: string
    /** Its whole moment, which a hover or a held touch on its clock says: `14:05:12 · Wed 30 Dec`. */
    exact: string
    words: { kind: string; says: string; files: Said[]; names: string[] }[]
    job?: Said
    owner?: OwnerMarked
    card?: { waiting: string; rev: string }
  }
  type OwnerMarked = { id: string; name: string; letter: string; tone: number; gone?: true }
  type Owners = ReadonlyMap<string, OwnerMarked>
  export function ownersOf(places: Said | null): Owners | null
  export function ownerNamed(owners: Owners, name: string): string
  export function answersIn(
    thread: Said | null,
    channel: Said | null | undefined,
    owners: Owners | null,
  ): { owner: OwnerMarked; said: string; box: string } | null
  export function threadsPath(of: string, query?: Record<string, string | null | undefined>): string
  export function smallCount(n: number): string
  export function enterSends(box: unknown, send: () => unknown, list?: unknown): void
  export function notifySaid(thread: Said | null | undefined): string
  export function typingOf(thread: Said | null | undefined): string
  export function knowsOf(knows: Said | null | undefined): ({ head: string } | { row: string })[]
  type ThreadsKept = {
    sort: Record<string, string>
    side: boolean
    /** What was open last: a channel, and a thread or none. */
    last?: { of: string; at: string }
  }
  export function threadsKept(): ThreadsKept
  export function keepThreads(kept: ThreadsKept): void
  export const STARTS: readonly string[]
  type Channel = {
    key: string
    glyph: string
    name: string
    n: number
    loud: boolean
    muted: boolean
    newest: Said | null
    owner?: string
  }
  export function railOf(places: Said | null): { channels: Channel[] }
  export function ageSaid(at: string | null | undefined, now: number): string
  export function authorOf(line: Said, thread: Said | null, owners?: Owners | null): string
  export function whoOf(
    view: Said | null,
    owners?: Owners | null,
  ): {
    answers: string
    agents: { task: string; name: string; kind: string; said: string; tone: string }[]
    none: string
  } | null
  export const SORTS: readonly { key: string; said: string }[]
  export function sortedBy<T extends Said>(threads: readonly T[], by?: string): T[]
  export function agentSaid(
    thread: Said,
  ): { mark: string; said: string; tone: string; group: string } | null
  export function factsOf(thread: Said, now: number): Facts
  export function pinnedFirst<T extends Said>(threads: readonly T[]): T[]
  export function sectionsOf(
    rail: ReturnType<typeof railOf>,
    how: { one: boolean; now: number; owners?: Owners | null },
  ): {
    key: string
    name: string
    channel?: Channel
    owner?: OwnerMarked
    under?: string
    age?: string
  }[]
  export function mentionsIn(text: string): { name: string; from: number; length: number }[]
  export function namedIn(
    text: string,
    known: { who: Said[]; left: number; asked?: string[] } | null,
    quoted?: readonly number[],
    owner?: string,
  ): { to: string[]; names: string[]; unread: string[]; trouble: string; stops: boolean }
  export function quotedAfter(
    quoted: readonly number[],
    before: string,
    after: string,
    pasted: boolean,
  ): number[]
  export function typedAs(id: string, name: string): string[]
  export function ownRuns(thread: Said | null | undefined): boolean
  export function asksOf(
    view: Said | null,
  ): { line: number; own: boolean; failed: boolean; why: string; said: string }[]
  export function jobOf(
    job: Said,
    now: number,
  ): {
    name: string
    title: string
    group: string
    tone: string
    said: string
    worked: string
    steps: string
    list: { text: string; state: string }[]
    about: string
  }
  export function spanned(
    snippet: string,
    span: { from: number; length: number } | null | undefined,
  ): [string, string, string]
  export function chipOf(
    thread: Said | null,
    channel: Said | null,
    places: Said | null,
  ): { said: string; told: boolean; pending: boolean } | null
  export function clockOf(at: string): string
  export function firstNew(view: Said | null): string | null
  export function newSaid(n: number | undefined): string
  export function unreadRows(rows: readonly Said[], stays: Set<string>, now: number): Said[]
  export function inTurn(thread: unknown): boolean
  export function whenSaid(at: string, now: number): string
  export function tagOf(one: { by: string; author: string }): string
  export function wentOf(by: string, says: string): 'good' | 'bad' | ''
  export function repliesSaid(n: number | null | undefined): string
  export function repliesOf(view: Said | null): number
  export function newRoot(
    roots: readonly { key: string; by: string; loud: boolean }[],
  ): string | null
  export function messagesOf(
    view: Said | null,
    owners?: Owners | null,
    now?: number,
    first?: string | null,
  ): Message[]
  export function headOf(
    thread: Said | null,
    channels: readonly Said[] | undefined,
    owners?: Owners | null,
  ): { state: { said: string; tone: string; group: string } | null; where: string }
  export function dayOf(at: string, now: number): string
  export function cardRow<T extends Said>(card: { waiting: string }, rows: readonly T[]): T | null
  export function answeringIn(view: Said | null): boolean
  export function pressesOf(
    thread: Said | null,
    channels?: readonly Said[],
  ): { link: Said[]; open: string | null; stop: boolean }
  export function automationRows(
    answer: Said | null,
  ): { key: string; name: string; project: string }[]
}

declare module '*/assets/next/channel-stream.js' {
  type Said = Record<string, any>
  export function happening(
    state: { is: string; who: string | null; says?: string } | null | undefined,
  ): { said: string; tone: string; group: string } | null
  export function rootOf(
    root: Said,
    now: number,
    owners?: ReadonlyMap<string, unknown> | null,
  ): Said
  export function rootsOf(pages: readonly (Said | null)[]): Said[]
}

declare module '*/assets/next/threads-parts.js' {
  export function faceOf(
    who: { by: string; author: string; owner?: { tone: number; letter: string } | null },
    small?: boolean,
  ): any
  export function faceTone(name?: string): number
  export function endOf(
    node: never,
    ...grows: never[]
  ): { newer: any; at(): boolean; leave(): void; reset(): void; drawn(keys: string[]): void }
  /** Where a cut `most` down may end, of where each line does. */
  export function cutAt(ends: readonly { bottom: number; no: boolean }[], most: number): number
  export function boxOf(ctx: unknown, on: never): { node: any; update(...said: unknown[]): void }
}

declare module '*/assets/next/catch-up.js' {
  export const CARD_SWIPE: number
  export function caughtUp(read: number, kept: number): string
}

declare module '*/assets/next/threads-screen.js' {
  export function threadsScreen(
    ctx: unknown,
    shell: unknown,
  ): {
    node: any
    title: any
    update(view: unknown): void
    type(): void
    fold(): void
    close(): void
  }
}

declare module '*/assets/next/machine-screen.js' {
  import type { Row, Section } from '*/assets/next/folds.js'
  import type { Store } from '*/assets/store.js'
  export interface Fact {
    name: string
    words: string
    tight?: boolean
  }
  export function healthOf(host: unknown): Fact[]
  export function signInsOf(
    store: Store,
  ): { key: string; name: string; words: string; tight: boolean; why: string | undefined }[]
  export function machineView(
    store: Store,
    rows: readonly Row[],
    live: boolean,
    inboxRows?: readonly Row[],
  ): {
    name: string
    up: boolean
    said: string
    waits: number
    sections: Section[]
    health: Fact[]
  }
}

declare module '*/assets/next/empty.js' {
  export function emptyActs(project: string | null): { start: string; open: string }
  export function emptyScreen(): {
    node: unknown
    update(view: { inbox: boolean; project: string | null }): void
    rest(): void
  }
  export function emptyOf(shown: {
    alone: boolean
    screen: boolean
    talk: boolean
    read: unknown
    open: unknown
    carded: boolean
    inbox: boolean
  }): { inbox: boolean } | null
  export const MARK_BOX: number
  export function markPixels(frame: { ms: number; rows: string[] }): boolean[][]
  export function poseAt(
    frames: readonly { ms: number; rows: string[] }[],
    ms: number,
  ): { at: number; next: number }
}

declare module '*/assets/tade-mark.js' {
  type Mark = typeof import('@tade/core/tade-mark')
  export const EMPTY_PANE: Mark['EMPTY_PANE']
  export const QUIET_PACE: Mark['QUIET_PACE']
  export const markFrames: Mark['markFrames']
}

declare module '*/assets/next/settings-groups.js' {
  export function listIcon(word: string | undefined): string
  export function iconOf(at: string): string
  export const MACHINE_SCREENS: readonly string[]
  export function changedSaid(tab: { n?: number }): string
  export function chipAt(chip: { at: string; on: boolean }): string
  export function chipSaid(chip: { words: string; n?: number }): string
  export const SECTIONS: readonly { key: string; title: string; holds: readonly string[] }[]
  export function sectionOf(key: string): string
  export function devicesSaid(away: any): string
  export function sharesSaid(shares: any): string
  export function accountsSaid(answer: any): string
  export function setupNeeds(away: any, accounts: any, places: any): string[]
}

declare module '*/assets/next/foot-card.js' {
  import type { AccountSaid } from '*/assets/next/foot.js'
  import type { Store } from '*/assets/store.js'
  export function sinceSaid(at: string | null | undefined, now: number): string
  export function reportedSaid(store: Store, key: string, now: number): string
  export function modelsView(
    store: Store,
    now: number,
  ): {
    models: { key: string; name: string; tokens: number; said: string; share: number }[]
    period: string
    none: string
  }
  export function cardOf(on: { step(by: number): void }): {
    node: any
    update(view: {
      accounts: readonly AccountSaid[]
      chosen: string | null
      store: Store
      now: number
    }): void
    place(anchor: any): void
  }
}

declare module '*/assets/next/jobs-sheet.js' {
  export function jobsRows(
    store: unknown,
    now: number,
  ): {
    running: {
      key: string
      id: string
      what: string
      meta: string
      last: string
      tone: string
      stop: boolean
    }[]
    ended: {
      key: string
      id: string
      what: string
      meta: string
      last: string
      tone: string
      stop: boolean
    }[]
  }
  export function jobsSheetOf(ctx: unknown): {
    node: any
    open(store: unknown, now: number): void
    update(store: unknown, now: number): void
  }
}

declare module '*/assets/next/job-words.js' {
  export function runSaid(job: unknown, now: number): string
  export function endSaid(job: unknown): { said: string; tone: string }
}

declare module '*/assets/next/job-open.js' {
  export function jobWords(
    job: unknown,
    now: number,
  ): { stands: string; tone: string; facts: [string, string][] }
}

declare module '*/assets/next/talk.js' {
  export const COMPACT: string
  export function compactTalk(): boolean
  export function panelHere(): boolean
  export function deskHere(): boolean
  export function lineOf(words: string): string
  export function talkScreen(
    ctx: unknown,
    of?: { id: string | null; name?(): string },
  ): { id: string | null; node: any; head: any; tabsAt: any; update(view: unknown): void }
}

declare module '*/assets/next/talks.js' {
  interface Listed {
    id: string | null
    name: string
    busy: boolean
    last: number | null
    fresh: boolean
    projects: readonly string[]
  }
  export function talksOf(store: any): readonly Listed[]
  export function talkOfProject(talks: readonly Listed[], project: string): string | null
  export function isNew(one: Listed, seen: ReadonlyMap<string | null, number>, on: boolean): boolean
  export function askedOf(
    id: string,
    method: string,
    path: string,
    body?: Record<string, unknown>,
  ): [string, Record<string, unknown> | undefined]
  export function talksIn(
    ctx: unknown,
    deps: { held: any; follow(store: any, on: any): any },
  ): {
    choose(id: string | null): void
    pick(id: string | null): void
    chosen(): string | null
    front(): { node: any; head: any }
    opened(project: string | null): { node: any }
    here(store: any): boolean
    store(store: any): any
    shown(): {
      id: string | null
      name: string
      on: boolean
      busy: boolean
      fresh: boolean
      projects: readonly string[]
    }[]
    update(view: any): void
  }
  export function rowsOfTalk(rows: readonly any[], talks: readonly any[], id: string | null): any[]
  export function tadesOf(
    shown: readonly any[],
    rows: readonly any[],
    busy?: boolean,
    machine?: string,
  ): (Listed & {
    on: boolean
    tip: string
    tipTone: string
    letter: string
    running: number
    waiting: number
    said: string
  })[]
  export function machineTades(
    tiles: readonly any[],
    tades: readonly any[],
    chosen: string,
    on: boolean,
  ): any[]
  export function tabsOf(pick: (id: string | null) => void): {
    node: any
    update(tades: readonly any[]): void
  }
  export function tadeTip(
    counts: Record<string, number>,
    whole: Record<string, number>,
    busy: boolean,
  ): { key: string | null; text: string }
}

declare module '*/assets/next/team.js' {
  interface Team {
    boxes: any[]
    gone: any[]
    running: number
    need: number
    failed: number
    done: number
  }
  export const LEAVES: readonly (number | null)[]
  export const LEAVE: number
  export function toldBy(
    line: any,
    byId: ReadonlyMap<string, any>,
  ): { row: any; words: string } | null
  export function leavesAt(
    row: any,
    seen: ReadonlyMap<string, number>,
    minutes: number | null,
  ): number | null
  export function teamIn(
    rows: readonly any[],
    at: {
      seen: ReadonlyMap<string, number>
      minutes: number | null
      now: number
    },
  ): Team
  export function countsSaid(team: Team): { key: string; said: string }[]
  export function doingOf(
    team: Team,
    lines: readonly any[],
    busy: boolean,
    byId: ReadonlyMap<string, any>,
    next?: string | null,
  ): { state: string; tone: string; now: string }
  export function boxSaid(row: any): { mark: string; state: string; what: string }
  export function lineSaid(row: any): string
  export function headMarks(team: Team): { key: string; n: number }[]
  export function figuresOf(row: any, now: number): { tokens: string; runtime: string }
}

declare module '*/assets/next/todos.js' {
  export function todosFor<T extends { project: string; open: boolean }>(
    todos: readonly T[],
    projects: readonly string[] | null,
    whose?: string | null,
  ): { open: T[]; over: T[] }
  export function projectsOfTalk(
    talks: readonly { id: string | null; projects: string[] }[],
    id: string,
  ): string[] | null
  export function todoList(ctx: any): {
    node: any
    update(project: string): void
  }
  export function todosScreen(
    ctx: any,
    shell: any,
  ): { node: any; title: any; type(): void; update(view: any): void }
}

declare module '*/assets/next/todo-read.js' {
  export function oldestTodo(ctx: any, project: string): string
  export function everyTodoCount(ctx: any): number | null
}

declare module '*/assets/next/todo-sift.js' {
  export function siftTodos<T>(
    todos: readonly T[],
    sift: Partial<Record<'q' | 'project' | 'part' | 'whose', string>> | null,
    talks: readonly { id: string | null; projects: string[] }[],
    now: number,
  ): T[]
  export function leftSaid(left: number, sift: object | null): string
}

declare module '*/assets/next/todo-words.js' {
  export function backAt(when: string, now: number): number
  export function standsSaid(one: any, now: number): { said: string; tone: string }
  export function wordsSplit(words: string): { title: string; rest: string }
}

declare module '*/assets/next/csv.js' {
  export function csvReader(): { feed(text: string): string[][]; end(): string[][] }
  export function csvRows(text: string): string[][]
}

declare module '*/next/inbox-held.js' {
  // biome-ignore lint/suspicious/noExplicitAny: what the page holds, asked a part at a time
  export function inboxHeldOf(ctx: object, at: object): any
  export function noticeKindOf(row: Record<string, unknown>): string | undefined
}

declare module '*/assets/next/inbox-files.js' {
  export function lengthSaid(seconds: number): string
  export function fileSaid(doc: object): string
  export function openedFrom(item: string, of: { task: string; name: string }): string
  // biome-ignore lint/suspicious/noExplicitAny: nodes of whichever document a test installs
  export function inboxFilesOf(ctx: any, node: any, scroll: unknown): { update(...of: any[]): void }
}

declare module '*/assets/next/doc-tile.js' {
  export function dayHead(at: number, now: number): string
  export function byDay<T extends { at: string }>(
    documents: readonly T[],
    now: number,
  ): { key: string; documents: T[] }[]
  // biome-ignore lint/suspicious/noExplicitAny: nodes of whichever document a test installs
  export function tilesOf(ctx: any, scroll: unknown): { make(): any; fill(...of: any[]): void }
}

declare module '*/assets/next/doc-preview.js' {
  // biome-ignore lint/suspicious/noExplicitAny: nodes of whichever document a test installs
  export function previewOf(ctx: any, of: any): { node: any; note(): string; close(): void }
}

declare module '*/assets/next/doc-page.js' {
  export function unwrapped(text: string): string
  // biome-ignore lint/suspicious/noExplicitAny: the blocks are the reader's own shapes
  export function settled(blocks: any[]): any[]
  // biome-ignore lint/suspicious/noExplicitAny: a node of whichever document a test installs
  export function docPage(pages: any): {
    // biome-ignore lint/suspicious/noExplicitAny: the same
    node: any
    words(piece: unknown, text: string): void
    draw(on?: boolean): void
    house(look?: unknown): void
  }
}

declare module '*/assets/next/docs-list.js' {
  export function besideIn(
    documents: readonly { task: string; name: string }[],
    id: string,
  ): { newer: string | null; older: string | null }
}

declare module '*/assets/next/team-screen.js' {
  export function teamOn(
    ctx: any,
    node: any,
    talk: any,
    slot?: any,
    pane?: any,
  ): { look(view: { on: boolean; rows: readonly any[]; store: any; now: number }): void }
}

declare module '*/assets/next/team-kept.js' {
  export function teamKeptIn(text: string | null | undefined): {
    minutes: number | null
    seen: Map<string, number>
  }
}

declare module '*/assets/next/later.js' {
  export function findAhead(
    read: () => Promise<unknown>,
    announce: (said: string) => void,
    reset: () => void,
    ms?: number,
  ): void
  interface LaterScreen {
    node: any
    title: any
    update(view: unknown): void
    type(): void
    press(): void
    close(): void
  }
  export function laterScreen(
    ctx: { paint(): void },
    shell: unknown,
    read: () => Promise<(ctx: unknown, shell: unknown) => unknown>,
    named: (place: unknown) => string | null,
  ): LaterScreen
}

declare module '*/assets/next/screens.js' {
  export const PANE_VIEWS: readonly string[]
  export function screensOf(ctx: unknown): { node: any; update(view: unknown): void }
}

declare module '*/assets/next/pane.js' {
  export const STEER_MOST: number
  export const MAYBE_WENT: string
  export function gateDoing(row: unknown): { what: string } | null
  export function steerSaid(words: string): { goes: boolean; said: string }
  export function paneOf(ctx: unknown): {
    node: any
    update(next: { row: unknown; now: number; none: string; alone?: boolean }): void
    rest(): void
    allow(): void
    deny(): void
    type(): void
    put(key: string, words: string): void
    search(): void
    menu(): void
    rowMenu(row: unknown, href: string, from: unknown, edge?: 'first' | 'last'): void
    rowQuick(row: unknown, action: { verb: string; word: string }, from: unknown): void
  }
  export function factsOf(row: unknown, now: number): { key: string; said: string; href?: string }[]
}

declare module '*/assets/next/agent-action-list.js' {
  export function positionOf(
    anchor: { top: number; bottom: number; right: number },
    width: number,
    height: number,
    viewport: { width: number; height: number },
  ): { left: number; top: number; maxHeight: number }
}

declare module '*/assets/next/agent-row-actions.js' {
  export function rowActions(
    item: unknown,
    ctx: unknown,
    pane: unknown,
    quick: boolean,
  ): { node: any; update(one: unknown): void }
}

declare module '*/assets/next/acts.js' {
  export const leaving: Set<string>
  export function removalSettled(key: string, ok: boolean): void
  export function reconcileRemovals(rows: readonly { key: string }[]): void
  export function standing(
    row: unknown,
    verb: string,
    session: unknown,
  ): { kind: string; why: string; via?: 'tade' }
  export function headActs(
    row: unknown,
    session: unknown,
  ): { verb: string; word: string; sure?: boolean; typed: Record<string, unknown> }[]
  export function sureOf(verb: string, word: string, task: unknown): string
  export function deliver(
    ctx: {
      ask(method: string, path: string, body: Record<string, unknown>): Promise<unknown>
      sentence(answer: unknown): string
    },
    verb: string,
    body: Record<string, unknown>,
  ): Promise<{ ok: boolean; said: string; rev?: string; lost?: boolean; unsure?: boolean }>
  export function press(
    ctx: {
      ask(method: string, path: string, body: Record<string, unknown>): Promise<unknown>
      revOf(): number
      sentence(answer: unknown): string
      rows?(): readonly { key: string }[]
      paint?(): void
      announce?(words: string): void
    },
    row: unknown,
    verb: string,
    typed?: Record<string, unknown>,
    key?: string,
  ): Promise<{
    ok: boolean
    said: string
    lost?: boolean
    unsure?: boolean
    handed?: string | null
  }>
}

declare module '*/assets/next/trigger-list.js' {
  export interface Row {
    word: string
    name: string
    about: string
    from: string
    off: string | null
    group?: string
  }
  export interface Source {
    char: string
    at: 'start' | 'word'
    label: string
    read(): Promise<{ rows: Row[]; note: string }>
  }
  export function triggerAt(
    words: string,
    caret: number,
    sources: readonly Pick<Source, 'char' | 'at'>[],
  ): { source: Pick<Source, 'char' | 'at'>; from: number; typed: string } | null
  export function narrowed(rows: readonly Row[], typed: string): Row[]
  export function slashOf(ctx: unknown, path: () => string, takes?: boolean): Source
  export function mentionsOf(ctx: unknown, path: () => string, heard: (got: any) => void): Source
  export function triggerList(
    input: unknown,
    on: { sources: readonly Source[]; over: unknown; put(words: string): void },
  ): { key(event: unknown): boolean; typed(event?: unknown): void; close(): void }
}

declare module '*/assets/next/in-time.js' {
  export const ANSWER_MS: number
  export const LATE: string
  export function askInTime(
    ask: (...args: any[]) => Promise<unknown>,
    path: string,
    ms?: number,
    later?: (does: () => void, ms: number) => unknown,
    unlater?: (timer: any) => void,
  ): Promise<any>
  export function readSaid(answer: any, sentence: (answer: any) => string): string
}

declare module '*/assets/next/hand.js' {
  export interface Conversation {
    on(): boolean
    send(words: string, inbox?: readonly string[], open?: boolean): string
    state(key: string): { state: string; said: string; answer?: string; busy?: boolean }
    draft(words: string, inbox?: readonly string[]): void
  }
  export function handsTo(conversation: Conversation | null, id?: string | null): void
  export function handing(): boolean
  export function wantSaid(
    verb: string,
    typed?: Record<string, unknown>,
    of?: { task?: string | null; project?: string | null },
  ): string
  export function handSaid(at: { project?: string | null; want: string }): string
  export function draftToTade(
    words: string,
    inbox?: readonly string[],
    project?: string | null,
  ): void
  export function handTo(
    words: string,
    project?: string | null,
    inbox?: readonly string[],
    open?: boolean,
  ): { ok: boolean; said: string; key: string | null }
  export function handedIn(
    is: { state: string; said: string; answer?: string; busy?: boolean } | null,
  ): { said: string; ok: boolean; open: boolean } | null
  export const TADE_OFF: string
}

declare module '*/assets/next/agent-held.js' {
  export const WHY: Record<string, string>
  export const PASSES: readonly string[]
  export function heldOf(): {
    clear(): void
    start(page: any): void
    before(page: any): boolean
    after(page: any): boolean
    trim(most: number): void
    all(): any[]
    has(n: number): boolean
    breaks(): Set<number>
    record(): string | null
    earlier(): number | null
    next(): number
    more(): boolean
  }
}

declare module '*/assets/next/agent-feed.js' {
  import type { heldOf } from '*/assets/next/agent-held.js'
  export const POLL_MS: number
  export const PAGE: number
  export function workPath(id: string): string
  export function feedOf(opts: {
    ask(method: string, path: string, body?: unknown, signal?: AbortSignal): Promise<any>
    path: string
    thread: string | null
    streams: boolean
    changed(): void
    ended?(): void
    source?(path: string): any
    later?(does: () => void, ms: number): any
    unlater?(timer: any): void
  }): {
    held: ReturnType<typeof heldOf>
    look(now: boolean): void
    now(): void
    back(): Promise<boolean>
    forth(): Promise<boolean>
    go(n: number): Promise<boolean>
    newest(): void
    read(): boolean
    era(): number
    why(): string | null
    meta(): { can: Record<string, string | null>; harness: string | null; threads: any[] }
    whole(text: any): { words: string; more: number; busy: boolean; failed: boolean }
    rest(text: any): Promise<void>
    find(words: string, from: number | null, signal: AbortSignal): Promise<any>
  }
}

declare module '*/assets/next/agent-items.js' {
  export function agentItems(
    events: readonly any[],
    opts?: {
      working?: boolean
      breaks?: Set<number>
      threads?: readonly any[]
      waiting?: readonly any[]
      start?: boolean
    },
  ): { items: any[]; todo: any[]; asked: any; ends: string | undefined }
  export function todoSaid(todo: readonly any[]): string
  export function textSaid(text: any): string
  export function helperSaid(item: any): string
  export const HELPERS: Record<string, { word: string; mark: string }>
  export function cannotSaid(can: Record<string, string | null> | undefined): string[]
  export function eventsOf(turns: readonly any[]): any[]
}

declare module '*/assets/next/gate-look.js' {
  export function lookPlace(
    events: readonly object[],
    at: number,
    held: { start: boolean; more: boolean },
  ): number | null
  export function withLooks(
    items: any[],
    events: readonly object[],
    looks: readonly object[],
    held: { start: boolean; more: boolean },
  ): any[]
  export function looksOf(on: {
    ask(method: string, path: string): Promise<{ status: number; body: any }>
    path: string
    place: string
    pictures: boolean
    changed(): void
  }): {
    all(): any[]
    going(): boolean
    look(held: boolean, now?: number): Promise<void>
    opened(at: number): any
    open(at: number): void
    picture(at: number, file: string): string | null
  }
  export function lookRow(): any
  export function lookIn(node: any, item: { look: any }, view: any): void
}

declare module '*/assets/next/agent-head-later.js' {
  export function agentHead(ready?: () => void): any
  export function agentHeadRead(): Promise<any>
  export function agentHeadTrouble(): string | null
  export function agentHeadAgain(): void
}

declare module '*/assets/next/agent-head.js' {
  export const BANNER_SAYS: string
  export function modelSaid(model: string | null): string
  export function bannerOf(
    task: any,
  ): { says: string; task: string; runs: string; where: string } | null
  export function headOf(task: any): {
    model: string
    thinking: string | null
    context: { percent: number; said: string; tone: string; tokens: string | null } | null
    account: string
  }
  export function accountSaid(account: any): string
  export function statusOf(
    task: any,
    doing: string,
    since: number | null,
    now: number,
  ): {
    what: string
    right: string
  }
  export function footOf(task: any, now: number): string
  export function runsOf(on: { model(from: any): void; thinking(from: any): void }): {
    node: any
    box: any[]
    update(task: any): void
  }
  export function aboutOn(pill: unknown, about: unknown): void
  export function phoneVitalPartsOf(task: any, now: number): { key: string; text: string }[]
  export function mobileHeaderOf(parts: {
    ctx: unknown
    over: unknown
    head: unknown
    about: unknown
    tools: unknown
    title: unknown
    row: () => unknown
    on?: { model?(from: any): void; thinking?(from: any): void }
    now?: () => number
  }): any
  export function shownItems(items: readonly any[]): any[]
  export function thoughtNow(events: readonly any[]): string
  export function doingOf(
    made: { items: any[] },
    events: readonly any[],
    task: any,
    now: number,
  ): { what: string; right: string; line: string }
}

declare module '*/assets/next/agent-phone.js' {
  export function dockRoomOn(node: unknown): void
  export function phoneNow(): boolean
  export function seatStop(
    acts: unknown,
    seat: unknown,
    list: readonly { verb: string }[],
    presses: readonly unknown[],
  ): void
}

declare module '*/assets/next/agent-row.js' {
  export function agentRows(on: { retry(): void }): {
    create(item: any): any
    fill(node: any, item: any, view: any): void
    keeps(node: any): boolean
    guess(item: any): number
    show(node: any, n: number): void
  }
  export function holds(item: any, n: number): boolean
  export function restSaid(whole: { more: number; busy: boolean; failed: boolean }): string
}

declare module '*/assets/next/agent-find.js' {
  export function kindSaid(one: { kind: string; tool?: string | null }): string
  export function farSaid(
    state: { found: number; going: boolean; done: boolean; failed: boolean; to: string | null },
    now: number,
  ): string
  export function searchOf(
    feed: { find(words: string, from: number | null, signal: AbortSignal): Promise<any> },
    words: string,
    heard: (state: any) => void,
    wait?: (ms: number) => Promise<void>,
  ): { more(): Promise<void>; stop(): void }
}

declare module '*/assets/next/talk-lines.js' {
  export function linesOf(): {
    newest(rows: readonly any[], epoch: string | null, more: boolean): boolean
    older(page: { rows: readonly any[]; earlier: boolean }): void
    stretch(
      page: { rows: readonly any[]; older: string | null; newer: string | null },
      newer: readonly string[],
    ): void
    on(
      page: { rows: readonly any[]; older: string | null; newer: string | null },
      older: boolean,
    ): void
    further(older: boolean): string | null
    has(id: string): boolean
    from(): string | null
    all(): any[]
    next(): { before: string; gap: boolean } | null
    gap(): string | null
    earlier(): boolean
    moves(): number
  }
  export function partsIn(store: unknown, parts: unknown): boolean
  export function writingOf(store: unknown): string | null
  export function beatOver(store: unknown, beat: unknown, whole: boolean): void
}

declare module '*/assets/next/talk-items.js' {
  export interface Item {
    key: string
    kind: string
    day?: string | null
    /** It begins a stretch, and so draws its time (`times.js`). */
    stamp?: boolean
    line?: any
    calls?: any[]
    waiting?: any
  }
  export function timesNow(): any
  export function timesLater(then: () => void): Promise<void>
  export function itemsOf(
    lines: readonly any[],
    waiting?: readonly any[],
    gap?: string | null,
  ): Item[]
  export function daySaid(day: string, now: number): string
  export const DETAIL_MOST: number
  export function detailOf(brief: string | null | undefined): string
  export function callSaid(tool: string, outcome: string | null): string
  export function fromSaid(line: { from: string | null; device?: string }, device: string): string
  export function threadSaid(line: any, device: string): string
  export function refsIn(words: string, rows: readonly any[]): any[]
  export function wordsOf(line: any): string
}

declare module '*/assets/next/outbox.js' {
  export const AGAIN_MS: number
  export const AGAIN_MOST_MS: number
  export interface Waiting {
    key: string
    words: string
    files: readonly any[]
    at: number
    state: 'waiting' | 'sending' | 'sent' | 'refused' | 'answered' | 'maybe'
    said: string
    maybe: boolean
    lost: number
    /** The Inbox items handed to Tade with it. */
    inbox: readonly string[]
  }
  export function lostSaid(n: number): string
  export function outboxOf(deps: {
    ask(
      method: string,
      path: string,
      body: Record<string, unknown>,
    ): Promise<{ status: number; body: Record<string, unknown> | null }>
    sentence(answer: { body: Record<string, unknown> | null }): string
    rev(): number
    was(): string
    now(): number
    key(): string
    later(does: () => void, ms: number): unknown
    unlater(timer: unknown): void
    changed(): void
    kept: {
      waiting(): any[]
      keys(): Set<string> | null
      add(one: any): boolean
      mark(one: any): boolean
      drop(key: string): boolean
    }
  }): {
    all(): Waiting[]
    losing(): boolean
    send(words: string, files?: readonly any[], inbox?: readonly string[]): string
    restore(): void
    sync(): void
    back(): void
    again(key: string): void
    clear(key: string): void
    take(key: string): Waiting | null
    seen(lines: readonly any[], device: string | null): boolean
  }
}

declare module '*/assets/next/plain-screen.js' {
  export function plainScreen(ctx: unknown, shell: unknown): { update(view: unknown): void }
}

declare module '*/assets/next/ask.js' {
  export function asker(held: {
    session: { csrf: string } | null
    unproven?(): void
    ended?(): void
  }): (
    method: string,
    path: string,
    body?: unknown,
    signal?: AbortSignal,
  ) => Promise<{ status: number; body: any }>
  export function restartVersionOf(data: string): string
}

declare module '*/assets/unsent.js' {
  export const UNSENT_KEY: string
  export function isOver(): boolean
  export function forgetUnsent(): void
  export function removeUnsent(): void
}

declare module '*/assets/next/unsent.js' {
  export interface Kept {
    key: string
    words: string
    at: number
    files: number
    maybe: boolean
    state: string
    said: string
    /** The Inbox items handed with it, by key; absent for none. */
    inbox?: string[]
  }
  interface Draft {
    words: string
    files: number
  }
  export function keptIn(
    text: string,
    device: string,
  ): Map<string, { draft: Draft; waiting: Kept[] }> | null
  export function unsentOf(
    name: string,
    device: () => string | null,
  ): {
    draft(): Draft
    setDraft(words: string, files: number): boolean
    waiting(): Kept[]
    keys(): Set<string> | null
    add(one: Kept): boolean
    mark(one: Kept): boolean
    drop(key: string): boolean
    forget(but?: string): boolean
  }
  export function boxName(key: string | undefined, ...under: string[]): string
  export function boxesOf(
    ctx: { session(): { device: string } | null },
    changed: () => void,
  ): {
    of(name: string): ReturnType<typeof unsentOf>
    words(name: string): string
    isLoose(name: string): boolean
    keep(name: string, words: string): void
    forget(name: string, but?: string): void
  }
}

declare module '*/assets/next/vlist.js' {
  export function spansOf(heights: readonly number[]): Float64Array
  export function itemAt(tops: Float64Array, y: number): number
  export function rangeOf(
    tops: Float64Array,
    top: number,
    room: number,
    over?: number,
  ): { first: number; last: number } | null
  export function vlistOf(opts: {
    scroll: unknown
    node: unknown
    create(item: any): unknown
    fill(node: unknown, item: any): void
    keeps(node: unknown): boolean
    guess(item: any): number
    moved?(): void
    follows?(): boolean
  }): {
    update(items: readonly { key: string }[]): void
    through(does: () => void): void
    toFoot(): void
    reveal(key: string): unknown
    pinned(): boolean
    size(): number
  }
  export function backTo(
    anchor: { at: number; off: number },
    keys: readonly string[],
    now: ReadonlyMap<string, number>,
  ): { at: number; off: number } | null
}

declare module '*/assets/next/attach.js' {
  export const FILES_MOST: number
  export const BYTES_MOST: number
  export function refusedFor(
    file: { name: string; size: number; type: string },
    held: number,
  ): string
  export function drawnAt(
    width: number,
    height: number,
    most?: number,
  ): { width: number; height: number }
  export function shrinks(type: string, size: number, width: number, height: number): boolean
  export function renamed(name: string): string
  export function namedFor(file: { name: string; type: string }, n: number): string
}

declare module '*/assets/next/shells.js' {
  /** A frame, loose: it is the server's own (`src/shells.ts`). */
  type Frame = any
  interface One {
    id: string
    since: number
  }
  export const TYPE_MOST: number
  export const KEEP: number
  export const AGAIN_MS: readonly number[]
  interface Key {
    label: string
    name: string
    key?: string
    ctrl?: boolean
    shift?: boolean
    holds?: boolean
  }
  export const KEYS: readonly Key[]
  export const MORE_KEYS: readonly Key[]
  export function sizeIn(
    width: number,
    height: number,
    cell: { width: number; height: number },
  ): { cols: number; rows: number }
  export function streamPathOf(one: One, from?: string): string
  export function linesPathOf(one: One, before: number): string
  export function shellAt(one: One): string
  export function shellOfAt(at: string | null): One | null
  export function shellsIn<T extends { project: string; task: string; agent?: boolean }>(
    shells: readonly T[],
    project: string,
    task: string,
  ): T[]
  export function shellNamed(one: { name: string; agent?: boolean }): string
  export function heldLines(): {
    took(next: Frame): { anew: boolean; touched: Set<number> }
    forget(): void
    back(page: { from: number; lines: readonly string[] }): number | null
    trim(): number
    first(): number
    lines(): string[]
    frame(): Frame | null
    more(): boolean
  }
  export function followOf(opts: {
    one: One
    took(frame: Frame): void
    over(why: string, said: string): void
    lost(is: boolean): void
    ended?(): unknown
    source?(path: string): unknown
    later?(does: () => unknown, ms: number): unknown
    unlater?(timer: unknown): void
  }): { close(): void }
  export function typingOf(opts: {
    ask(method: string, path: string, body: any): Promise<{ status: number; body: any }>
    keyOf(): string
    one(): One
    sentence(answer: any): string
    said(words: string): void
    later?(does: () => void, ms: number): void
  }): {
    type(data: string, pasted?: boolean): void
    clear(): void
    waiting(): boolean
    send(act: unknown): Promise<{ status: number; body: any }>
  }
  export function refusalSaid(answer: any, sentence: (answer: any) => string): string
  export function bytesFor(one: { key?: string; ctrl?: boolean; shift?: boolean }): string | null
  export function pressed(event: unknown): { leave?: true; bytes?: string } | null
  export function heldBytes(letter: string): string
}

declare module '*/assets/next/terminal-count.js' {
  export const TERMINAL_LIST_MS: number
  interface Held {
    shells: readonly any[]
    acts: boolean
    opens: boolean
    read: boolean
  }
  type Listed = {
    status: number
    body: { shells: unknown[]; acts?: boolean; opens?: boolean } | null
  }
  export function terminalsHeld(opts: {
    ask(method: string, path: string): Promise<Listed>
    place(): string
    paint(): void
    every?: number
  }): {
    now(now: number): Held
    reads(): number
    again(): number
    took(answer: Listed, machine: string): void
  }
}

declare module '*/assets/next/shell-beside.js' {
  export function besideIn<T extends { id: string; since: number; project: string }>(
    shells: readonly T[],
    project: string | null,
    at: string,
  ): T[]
  export function besideOf(
    ctx: unknown,
    deps: { talk: any; terminals: any; read(): Promise<any> },
  ): {
    on(): boolean
    leave(): void
    type(): void
    to(place: any): void
    update(view: { project: string | null; now: number }): void
    rest(): void
  }
}

declare module '*/assets/next/shell-screen.js' {
  export const NO_ACTS: { clear: string; off: string; watching: string }
  export const MODE_WORDS: { full: string; cleaned: string }
  export function shellScreen(
    ctx: unknown,
    shell: unknown,
  ): {
    node: any
    title: any
    type(): void
    make(project: string | null): Promise<void> | void
    shut(row: any): Promise<void>
    menu(row: any): any[]
    update(view: any): void
    close(): void
  }
}

declare module '*/assets/next/talk-model.js' {
  type Edit = {
    kind: string
    value: string
    options: { value: string; words: string }[]
    press: { verb: string }
  }
  type Line = { label: string; glyph: string; on?: boolean; href?: string; pick?: () => void }
  export function talkSettingAt(id: string | null | undefined, key: string): string
  export function editOf(page: unknown): Edit | null
  export function groupsOf(
    model: Edit | null,
    thinking: Edit | null,
    id: string | null,
    send: (edit: Edit, value: string) => void,
  ): Line[][]
  export function talkModelMenu(
    ctx: unknown,
    of: () => { id: string | null },
  ): { open(chip: unknown): Promise<void> }
  export function chipOf(
    ctx: unknown,
    beside: object,
  ): { update(talk: unknown, id: string | null, mine: boolean): void }
}

declare module '*/assets/next/composer.js' {
  export const WORDS_MOST: number
  export function fitWords(field: unknown, input: unknown, narrow?: boolean): void
  export function sendSaid(words: string, files: number): { goes: boolean; said: string }
  export function composerOf(
    ctx: unknown,
    on: {
      send(words: string, files: readonly any[]): void
      stop(): Promise<{ ok: boolean; said: string }>
      keep(words: string, files: number): boolean
      history?(): readonly string[]
    },
  ): {
    node: any
    focus(): void
    put(words: string, given?: readonly any[], gone?: number): void
    restore(words: string, gone: number): void
    losing(): boolean
    update(talk: unknown, name?: string, id?: string | null): void
  }
}

declare module '*/assets/next/mic.js' {
  export const LISTENING: string
  export function heardSaid(error: string): string
  export function joined(before: string, heard: string): string
  export function micOf(
    on: { input: any; put(words: string): void; say(words: string, bad?: boolean): void },
    world?: object,
  ): { node: any; stop(): void }
}

declare module '*/assets/next/drop.js' {
  export function dropOn(node: unknown, take: (files: unknown[]) => void): void
}

declare module '*/assets/next/box-clip.js' {
  export function boxClipOf(
    ctx: unknown,
    came: (said: string) => void,
  ): {
    intoRow(
      into: unknown,
      row: unknown,
      strip: unknown,
      input: unknown,
      ...rest: unknown[]
    ): unknown
  }
}

declare module '*/assets/next/aside.js' {
  export function asideOn(root?: unknown, changed?: () => void): void
}

declare module '*/assets/next/shell-grid.js' {
  export function gridOf(on: { follows(is: boolean): void; back(): void }): {
    node: unknown
    draw(held: unknown, changed: unknown): void
  }
}

declare module '*/assets/next/inbox-card.js' {
  export const UNDO_MS: number
  export function doneSaid(held: { row: unknown; word: string; said: string }): string
  export function inboxCardOf(
    ctx: unknown,
    opts: {
      step(id: string, how: string): void
      answered(id: string): void
      unanswered?(id: string): void
      skip?(id: string): void
    },
  ): {
    node: any
    update(view: { row: unknown; queue: readonly unknown[]; now: number; machine: string }): void
    forget(): void
    holding(): boolean
    answering(): {
      id: string
      said: string
      asked: string
      sending: boolean
      answers: { word: string; main: boolean; go(): void }[]
      words: { word: string; typed: string; type(said: string): void; go(): void } | null
    } | null
    undo(): void
    takeAll(): void
    pick(n: number): void
    recommended(): void
    later(): void
    hand(): void
    open(): void
    more(): void
    step(by: number): void
    away(): boolean
    type(): void
  }
  export function keysSaid(
    acts: { answers: readonly { main: boolean }[]; open: string | null; words: unknown },
    row: Record<string, any>,
    leaves: boolean,
    choosing: boolean,
    takes?: number,
  ): string
}

declare module '*/assets/next/undo.js' {
  export const TOAST_SWIPE: number
  export const TOAST_FLICK: number
  export function undoable(
    ctx: { rows?: () => readonly { key: string }[]; paint?: () => void },
    key: string,
    said: string,
    go: () => Promise<{ ok: boolean; said: string }>,
  ): Promise<void>
}

declare module '*/assets/next/talk-row.js' {
  export function rowsOf(on: {
    ask(words: string): void
    again(key: string): void
    change(key: string): void
    clear(key: string): void
    retry(): void
  }): {
    create(item: unknown): any
    fill(node: unknown, item: unknown, view: unknown): void
    keeps(node: unknown): boolean
    guess(item: unknown): number
  }
}

declare module '*/assets/next/link-copy.js' {
  export type Addressed =
    | { kind: 'task'; task: string }
    | { kind: 'document'; task: string; name: string }
    | { kind: 'inbox'; key: string }
    | { kind: 'finding'; key: string }
    | { kind: 'thread'; key: string }
  export function addressOf(of: Addressed): string
  export function linkOf(
    store: { you?: { link?: { base: string; m: string | null } } } | null,
    of: Addressed,
    origin?: string,
  ): string
  export function itemOf(row: {
    id: string | null
    key: string
    waiting?: { key: string } | null
  }): Addressed
  export function copyLink(
    ctx: { store(): unknown; announce(said: string): void },
    of: Addressed,
  ): Promise<void>
}

declare module '*/assets/next/docs.js' {
  export function docPath(kind: string, asked: Record<string, string>): string
  export function decidedSaid(doc: unknown, now: number): string
  export function sizeSaid(bytes: number | null): string
  export function wroteSaid(doc: unknown, now: number): string
  export function startsOf(rows: readonly unknown[], doc: unknown): string[]
  export function docSections(
    documents: readonly unknown[],
    rows: readonly unknown[],
    place: unknown,
    now: number,
    projects?: readonly string[] | null,
  ): { key: string; word: string; rows: any[] }[]
  export function projectsUnder(
    scopes: readonly { id: string; projects: string[] }[],
    at: string,
  ): string[] | null
  export function drawnAs(name: string): 'page' | 'markdown' | 'plain' | 'picture' | 'pdf' | 'table'
  export function extOf(name: string): string
  export function docWindow(pages: unknown): unknown
  export function readerOf(
    ctx: {
      ask(method: string, path: string): Promise<{ status: number; body: unknown }>
    },
    changed: () => void,
  ): {
    held(): any
    open(one: { task: string; name: string }): void
    close(): void
    more(): void
    retry(): void
    again(): void
    renew(): Promise<void>
    look(): void
  }
}

declare module '*/assets/next/queued-page.js' {
  import type { Row } from '*/assets/next/folds.js'
  import type { QueueView } from '*/assets/next/work.js'
  export const WAITS_SHOWN: number
  export interface Line {
    key: string
    name: string
    /** Its project, only where it is not the page's own. */
    project: string
    why: string
    met: boolean
    /** What its row opens, or null where nothing here can. */
    task: string | null
    mark: string
    now: string
  }
  export function standsSaid(
    row: Row,
    now: number,
    stands?: string,
    byId?: ReadonlyMap<string, Row>,
  ): string
  export function queuedView(
    row: Row,
    rows: readonly Row[],
    now: number,
    stands?: string,
  ): {
    mark: string
    stands: string
    open: Line[]
    done: Line[]
    next: Line[]
    facts: { name: string; said: string }[]
  }
  export function queuedPart(ctx: unknown): {
    node: any
    update(row: Row | null, now: number): void
  }
}

declare module '*/assets/next/pane-later.js' {
  export function docsLater(ctx: unknown): {
    node: any
    update(next: {
      row: unknown
      rows: readonly unknown[]
      place: unknown
      now: number
      alone: boolean
    }): void
    type(): void
  }
}

declare module '*/assets/next/doc-diff.js' {
  type Part = [string, boolean]
  export const ROUND: number
  export function changesOf<T>(was: readonly T[], now: readonly T[], most?: number): [string, T][]
  export function linesOf(
    was: string,
    now: string,
  ): { sign?: string; parts?: Part[]; same?: { sign: string; parts: Part[] }[] }[]
}

declare module '*/assets/next/docs-pane.js' {
  export const LOOK_MS: number
  export const NOTE_MOST: number
  export function docsPaneOf(
    ctx: unknown,
    node?: unknown,
  ): {
    node: any
    update(next: {
      row: unknown
      rows: readonly unknown[]
      place: unknown
      now: number
      alone: boolean
    }): void
    type(): void
  }
}

declare module '*/assets/next/asking.js' {
  interface Pick {
    on: number[]
    words: string
  }
  export function pressable(open: unknown): boolean
  export function isOne(open: unknown): boolean
  export function answerOf(open: unknown, picks: readonly Pick[]): string
  export function unanswered(open: unknown, picks: readonly Pick[]): unknown[]
  export function pickedIn(pick: Pick, n: number, many: boolean): Pick
  export function askFormOf(on: {
    send(words: string, name: string): Promise<{ ok: boolean; said?: string }>
    words(name: string): string
    keep(name: string, words: string): void
  }): {
    node: any
    line: any
    again(): void
    update(open: unknown, view: unknown, may: boolean, name: string | null): boolean
  }
  export function commandIn<T>(node: T, text: string): T
}

declare module '*/assets/full-cells.js' {
  export interface Pen {
    fg: string | null
    bg: string | null
    bold: boolean
    dim: boolean
    italic: boolean
    underline: boolean
    reverse: boolean
  }
  export interface Run {
    text: string
    ink: string
    ground: string | null
    bold: boolean
    italic: boolean
    underline: boolean
    wide: boolean
    link: string | null
  }
  export const THEME: { background: string; foreground: string; ansi: readonly string[] }
  export const PEN: Pen
  export function colour256(n: number): string
  export function applySgr(pen: Pen, codes: readonly number[]): Pen
  export function paintOf(pen: Pen): { ink: string; ground: string | null }
  export function widthOfPoint(point: number): number
  export function widthOf(glyph: string): number
  export function glyphAt(row: string, at: number): string
  export function runsOf(row: string): Run[]
}

declare module '*/assets/full-widths.js' {
  export const UNICODE: string
  export const WIDTHS: readonly number[]
  export const JOINED: readonly number[]
}

declare module '*/assets/full-keys.js' {
  export const BYTES: Record<string, string>
  export const ROW: readonly { label: string; name: string; bytes: string }[]
  export function bytesOf(
    key: string,
    mods?: { ctrl?: boolean; shift?: boolean; alt?: boolean; meta?: boolean },
  ): string | null
}

declare module '*/assets/full-grid.js' {
  export function safeLink(url: unknown): string | null
}

declare module '*/assets/next/rail.js' {
  export const HERE: 'here'
  export function railOf(ctx: unknown): {
    node: any
    update(
      tiles: unknown,
      face?: unknown,
      on?: boolean,
      onThreads?: boolean,
      todo?: { open: number | null; on: boolean },
      work?: { running: number | null; on: boolean; href: string | null },
    ): void
  }
  export function sheetLater(ctx: unknown): {
    node: any
    open(): void
    close(): void
    update(tiles: unknown, face?: unknown, onInbox?: boolean): void
  }
  /** A rail's place, as `PlaceRowSchema` sends one. */
  export interface PlaceAgentRow {
    task: string
    title: string | null
    mark: string
    reason: string
    movedAt: string | null
    rev: string | null
    queued: boolean
    parked: boolean
    can: string[]
    cannot: { verb: string; why: string }[]
    approval?: { id: string; tool: string; command: string | null; notShown: number } | null
    asked?: {
      id: string
      kind: string
      says: string
      questions: {
        ask: string
        header: string | null
        many: boolean
        options: { label: string; detail: string | null }[]
      }[]
      pressable: boolean
      why: string | null
    } | null
  }
  export interface PlaceRow {
    id: string
    name: string
    kind: 'this' | 'server'
    state: 'live' | 'stale' | 'down'
    asOf: string | null
    said: string | null
    inbox: number | null
    rev: number | null
    verbs: string[]
    projects: {
      name: string
      title: string | null
      rev: string | null
      can: string[]
      cannot: { verb: string; why: string }[]
      agents: PlaceAgentRow[]
    }[]
  }
  export interface Tile {
    id: string
    name: string
    mono: string
    state: 'live' | 'stale' | 'down'
    kind: 'this' | 'server'
    tone: number | null
    edge: 'need' | 'fail' | 'work' | null
    need: number | null
    on: boolean
    line: string
    /** The same, part by part: the first to keep first, then what goes sooner. */
    parts: string[]
    rest: string[]
    /** What is going on there (`machineParts`), or null where nothing was heard. */
    status: { parts: { key: string | null; text: string }[]; sep: string } | null
    /** The one count under its tile, and the tone it is drawn in. */
    tip: string
    tipTone: string | null
    said: string
    href: string
  }

  export function placesIn(places: unknown): PlaceRow[]
  export function railShown(places: unknown): boolean
  export function chosenOf(search: string, places: unknown): string
  export function placePath(id: string, agent?: { project: string; task: string } | null): string
  export function monogramOf(name: string): string
  export const TIP_ROOM: number
  type Line = { parts: { key: string | null; text: string }[]; sep: string }
  export function countsOf(
    place: PlaceRow,
    hereAgents?: readonly { mark: string | null; stalled?: boolean }[],
  ): ReturnType<typeof import('@tade/core/rail-said').machineCounts>
  export function statusOf(
    counts: ReturnType<typeof import('@tade/core/rail-said').machineCounts>,
    room?: number,
  ): Line
  export function placeParts(
    place: PlaceRow,
    need: number | null,
    now: number,
    status?: Line | null,
  ): { parts: string[]; rest: string[] }
  export function partsIn(node: unknown, parts: readonly string[]): void
  export function placeLine(
    place: PlaceRow,
    need: number | null,
    now: number,
    status?: Line | null,
  ): string
  export function tileSaid(
    place: PlaceRow,
    need: number | null,
    now: number,
    status?: Line | null,
  ): string
  export function badgeSaid(need: number | null): string
  export function tilesOf(
    places: unknown,
    chosen: string,
    hereNeed: number | null,
    now: number,
    hereAgents?: readonly (string | { mark: string | null; stalled?: boolean })[],
    needThere?: ((place: PlaceRow) => number | null) | null,
  ): Tile[]
  export const MACHINE_TONE_COUNT: number
  export function hashOf(name: string): number
  export function badgesOf(
    places: readonly { id: string; name: string }[],
  ): { letter: string; tone: number }[]
  export function edgeOf(
    marks: readonly string[],
    reached?: boolean,
  ): 'need' | 'fail' | 'work' | null
  export function inboxFace(
    counts: { total: number; unseen: number; tade: number },
    groups?: readonly { group: string }[] | null,
  ): {
    mood: 'clear' | 'tade' | 'new' | 'seen'
    label: string
    edge: 'need' | 'work' | null
    line: string
    tip: string | null
    tipTone: string | null
    status: Line | null
    said: string
  }
  export function elsewhereNeed(tiles: readonly Tile[]): number
  export const ALL_MACHINES: string
  export function pillSaid(
    tiles: readonly Tile[],
    inbox: boolean,
  ): { mono: string; name: string; n: number; said: string } | null
  export function bodyThere(
    verb: string,
    place: PlaceRow,
    agent: PlaceAgentRow,
    key: string,
  ): Record<string, unknown> | null
  export function nthPlace(places: unknown, n: number): string | null
}

declare module '*/assets/next/rail-sheet.js' {
  import type { inboxFace } from '*/assets/next/rail.js'
  export function sheetFace(ctx: unknown): ReturnType<typeof inboxFace>
  export function sheetOnInbox(ctx: unknown): boolean
  export function sheetOf(ctx: unknown): {
    node: any
    open(): void
    close(): void
    update(tiles: unknown, face?: unknown, onInbox?: boolean): void
  }
}

declare module '*/assets/next/rail-there.js' {
  import type { PlaceAgentRow, PlaceRow } from '*/assets/next/rail.js'
  export function pressesThere(
    agent: PlaceAgentRow,
  ): { verb: string; word: string; sure: boolean }[]
  export function whereOn(machine: string, where: string | undefined): string
  export function actsThere(
    places: unknown,
    chosen: string,
    every: boolean,
  ): {
    key: string
    name: string
    said: string
    where: string
    group: string
    place: string
    task: string
    verb: string
    word: string
    sure: boolean
  }[]
  export function pressThere(
    ctx: unknown,
    place: PlaceRow | undefined,
    task: string,
    verb: string,
  ): Promise<string>
}

declare module '*/assets/next/times.js' {
  export const STRETCH_MS: number
  export const WORTH_MS: number
  export function agoSaid(at: string | null | undefined, now: number): string
  export function exactSaid(at: string | null | undefined, now: number, end?: string | null): string
  export function spanSaid(ms: number | null | undefined): string
  export function callTook(
    at: string | null | undefined,
    end: string | null | undefined,
    running: boolean,
    now: number,
  ): string
  export function timeShown(node: any, at: string, said: string, exact: string): any
  export function stamp(items: any[]): void
  export function timesIn(when: any, turn: any, item: any, now: number): void
  export function stretchStarts<T extends { at?: string | null }>(
    lines: readonly T[],
    voice: (line: T) => string,
    you?: (line: T) => boolean,
  ): Set<number>
}

declare module '*/assets/next/make.js' {
  export function onPocket(): boolean
  export function saysIn(node: any, said: string, gate?: readonly string[]): void
  export const MARK_GLYPHS: Record<string, string>
  export const KEEP_IT: string
  export const SHEET_SWIPE: number
  export function button(
    words: string,
    opts?: {
      kind?: string
      icon?: string
      label?: string
      key?: string
      does?: (event: any) => void
    },
  ): any
  export function tooltipsOn(root?: any): () => void
  export function sheetGestures(
    node: any,
    close: () => void,
    opts?: { swipe?: boolean; outside?: any; handle?: any },
  ): { close: () => void }
  export function confirmsOn(name: string): void
  export function sureButton(
    words: string,
    does: () => void,
    opts?: { sure?: string; what?: string },
  ): any
  export function sureQuestion(words: string, sure: string | undefined): string
  export function sureMain(words: string, on?: string): string
}

declare module '*/assets/next/file-links.js' {
  export const SENSITIVE: readonly RegExp[]
  export function sensitive(path: string): boolean
  export function opensAt(
    path: string,
    roots: readonly { at: string; documents: boolean }[],
  ): { at: string; documents: boolean } | null
  export function pathsIn(
    text: string,
    roots: readonly { at: string; documents: boolean }[],
  ): { from: number; to: number; path: string }[]
}

declare module '*/assets/next/doc-comments.js' {
  export const PASSAGES_MOST: number
  export const PASSAGE_MOST: number
  export const ANNOTATE_MOST: number
  export function passageOf(text: string): string
  export function passagesName(key: string, name: string): string
  export interface KeptPassage {
    name: string
    passage: string
    words: string
  }
  export function commentOf(kept: { name: string; words: string }): KeptPassage
  export function annotateOf(comments: readonly KeptPassage[]): {
    passages: { passage: string; words: string }[]
    names: string[]
    over: string | null
  }
  export function docComments(
    ctx: unknown,
    parts: { pages: unknown; scroll: unknown; node: unknown },
  ): {
    isWriting(): boolean
    share(): (() => void) | null
    update(row: unknown, view?: unknown, doc?: unknown): void
  }
}

declare module '*/assets/next/talk-find.js' {
  export function withAgents(
    ask: (method: string, path: string, body?: unknown, signal?: AbortSignal) => Promise<any>,
    search: (typed: string, heard: (said: any) => void) => { more(): void; stop(): void },
  ): (typed: string, heard: (said: any) => void) => { more(): void; stop(): void }
}

declare module '*/assets/next/share.js' {
  export function tokenOf(hash: string | null | undefined): string | null
  export function refusalSaid(status: number, why?: string): string
  export function diffLines(words: string): { line: string; kind: string }[]
}

declare module '*/assets/next/shares.js' {
  export function linkHere(link: string, origin?: string): string
  export function guestPress(
    ctx: unknown,
    row: Record<string, any>,
    at: number,
  ): Promise<{ ok: boolean; said: string }>
}

declare module '*/assets/next/machine-at.js' {
  type Place = import('*/assets/next/place.js').Place
  export function agentsIn(place: Place): Place | null
  export function machineAtIn(kept: unknown): Map<string, string>
  export function machineAtHeld(): {
    seen(place: Place): void
    back(id: string, fallback?: Place): Place
  }
  export function storesFor(): { store: unknown; own: unknown; stores: Map<string, unknown> }
  export function chosenPlace(
    at: { back(id: string, fallback?: Place): Place },
    id: string,
    agent: { project: string; task: string } | null,
    now: Place,
    history: () => { pushState(state: unknown, title: string, path: string): void },
    beside?: boolean,
  ): Place
  export function followIn(held: unknown, place: Place, open: unknown): void
  export function onMachine(next: Place, now: Place): Place
  export const QUIET: Readonly<Record<string, unknown>>
}

declare module '*/assets/next/queue-tree.js' {
  export const QUEUE_SCOPES: readonly string[]
  export function queueTreeOf<T extends { id: string }>(
    rows: readonly T[],
  ): { row: T; depth: number; parent: string | null }[]
  export function shownBy(scope: string, one: { row: any; parent: string | null }): boolean
  export function stemsOf(
    shown: readonly { row: { id: string }; depth: number; parent: string | null }[],
  ): { stem: string; bars: string }[]
  export function askedMark(origin: { kind: string; name: string } | null | undefined): string
  export function queueSays(row: any, project: string): string
  export function queueLook(
    row: any,
    front: boolean,
    clock: (at: string) => string,
  ): { glyph: string; tone: string; when: string }
  export function toldOf(row: any): string
  export function waitsOf(queued: any): { task: string; why: { words: string } | null }[]
  export function worksIn(row: any, project: string): boolean
  export function waitsIn(
    rows: readonly any[],
    project: string,
  ): { from: string; to: string; why: string }[]
}

declare module '*/assets/next/clash.js' {
  export const CLASH: string
  export function clashOf(
    task:
      | { conflicts?: readonly { with: string; files: readonly string[] }[] | null }
      | null
      | undefined,
  ): string
  export function clashIn(item: unknown, top: unknown, task: unknown): void
}

declare module '*/assets/next/keys.js' {
  export function heldKeys(on?: {
    addEventListener(type: string, fn: (event: any) => void, capture: boolean): void
    removeEventListener(type: string, fn: (event: any) => void, capture: boolean): void
  }): { stop(): { typed: string; enter: boolean } }
  export function wireKeys(ctx: unknown, parts: unknown): void
}

declare module '*/assets/next/project-cards.js' {
  export function projectCardsPage(
    answer: {
      projects: readonly unknown[]
      accounts?: readonly string[]
      own?: string
      levels?: readonly string[]
    },
    at: string,
    asking?: unknown,
  ): any
}

declare module '*/assets/next/groups-page.js' {
  export function groupsPage(
    answer: unknown,
    settings: { parts: readonly unknown[] },
    at: string,
    asking?: unknown,
  ): any
}

declare module '*/assets/next/account-marks.js' {
  export function marksOf(names: readonly string[]): Map<string, { letter: string; tone: number }>
}

declare module '*/assets/next/side-lists.js' {
  export function sideLists(
    ctx: unknown,
    fold: (
      word: string,
      open?: boolean,
      key?: string,
      glyph?: string,
    ) => { node: any; body: any; count(n: number, words?: string, is?: object): void },
  ): { node: any; reviews: any; update(project: string | null): void }
}

declare module '*/assets/next/threads-find.js' {
  export function threadsFind(
    ctx: unknown,
    parts: unknown,
  ): { threadMenu(from: unknown, view: unknown, does: object): Promise<void> }
}
