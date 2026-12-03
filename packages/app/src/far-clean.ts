import type { FarExtras, FarHeart } from './far.ts'
import type { ActionsView, CheckView, Frame } from './frame.ts'
import type { AgentPane } from './model.ts'
import type { Entry, Transcript } from './transcript.ts'

// What a phone's full view is sent, with the keys taken out: the one place.
//
// **Every field that crosses is named here, and the compiler holds it.** A rule
// names every field of what it is about, so a field added to the frame, to the
// shared state or to anything below that a rule reaches into does not compile
// until somebody says which it is:
// - `text`: what a lane printed, a terminal shows, or a conversation or a
//   command holds. Cleaned.
// - `drawn`: the rows of a terminal, which are cleaned as rows it wrapped.
// - `kept`: crosses as it is. Ids and places a press is sent back with, what a
//   person wrote or reads to edit — a file, a setting, a note, their own words
//   — and what Tade or a service said about the work. A `…` in one of those
//   would be saved, or would be pressed and mean nothing.
// - `gone`: never drawn, so never sent; `empty`, where a list must still be there.
//
// **Cheap, because it runs on every frame.** A text is cleaned once while it is
// on screen, a list of lines and a piece of the state once for as long as it is
// the same object — which a value that moved never is — and all of it again
// when the keys Tade knows of change. What a piece of the state comes out as is
// the same object too, so nothing cleaned reads as moved (`farChange`).
//
// Pure: no `node:` import, no clock, nothing async.

type Keys<T> = T extends unknown ? keyof T : never
type At<T, K extends PropertyKey> = T extends { [P in K]?: infer V } ? V : never

/**
 * What becomes of one value: a word for all of it, or a rule for each of its
 * fields or items. Asked of a union whole (`[T]`), so its rule must name the
 * fields of every one of its members.
 */
type Rule<T> =
  | 'text'
  | 'drawn'
  | 'kept'
  | 'gone'
  | 'empty'
  | ([T] extends [readonly (infer E)[]]
      ? { each: Rule<NonNullable<E>> } | { by: (one: E) => Rule<NonNullable<E>> }
      : [T] extends [ReadonlyMap<unknown, infer V>]
        ? { each: Rule<V> }
        : { fields: Fields<T> })

/** A rule for every field there is, whichever of a union's it belongs to. */
type Fields<T> = { readonly [K in Keys<T>]-?: Rule<NonNullable<At<T, K>>> }

/** The same rules as the walk reads them, their types already held. */
interface Walked {
  each?: Ruled
  by?: (one: unknown) => Ruled
  fields?: Readonly<Record<string, Ruled>>
}
type Ruled = 'text' | 'drawn' | 'kept' | 'gone' | 'empty' | Walked

const TERMINAL: Rule<NonNullable<Frame['terminal']>> = {
  fields: {
    screen: 'drawn',
    find: { fields: { lines: 'drawn', line: 'kept', query: 'kept' } },
    view: 'kept',
  },
}

const CHECK: Rule<CheckView> = {
  fields: {
    id: 'kept',
    title: 'kept',
    run: 'kept',
    state: 'kept',
    required: 'kept',
    skip: 'kept',
    chosen: 'kept',
    needs: 'kept',
    summary: 'text',
    seconds: 'kept',
    startedAt: 'kept',
    at: 'kept',
    commit: 'kept',
    carried: 'kept',
    counts: 'kept',
    places: { each: { fields: { path: 'kept', at: 'kept', note: 'text' } } },
    more: 'kept',
    tail: 'text',
  },
}

const ACTIONS: Rule<ActionsView> = {
  fields: {
    task: 'kept',
    branch: 'kept',
    base: 'kept',
    ahead: 'kept',
    behind: 'kept',
    dirty: 'kept',
    shared: 'kept',
    commit: 'kept',
    mine: 'kept',
    others: 'kept',
    review: 'kept',
    checks: { each: CHECK },
    rollup: 'kept',
    pending: 'kept',
    source: 'kept',
    unread: 'kept',
    running: 'kept',
    notes: 'kept',
  },
}

const PANE: Rule<AgentPane> = {
  fields: {
    task: 'kept',
    project: 'kept',
    name: 'kept',
    title: 'kept',
    intent: 'kept',
    branch: 'kept',
    lane: 'kept',
    state: 'kept',
    reason: 'kept',
    waiting: 'kept',
    approval: {
      fields: { tool: 'kept', summary: 'text', id: 'kept', notShown: 'kept', notSent: 'kept' },
    },
    // A lane's title is the program's in it to set.
    lanes: { each: { fields: { id: 'kept', kind: 'kept', title: 'text' } } },
    finished: 'kept',
    done: 'kept',
    by: 'kept',
    queued: 'kept',
    waitsOn: 'kept',
    effort: 'kept',
    servers: 'kept',
    conflicts: 'kept',
    starting: 'kept',
  },
}

/** Any line but the person's own, which is theirs and crosses as they said it. */
const ENTRY: Rule<Entry> = {
  fields: {
    kind: 'kept',
    at: 'kept',
    there: 'kept',
    read: 'kept',
    text: 'text',
    images: 'kept',
    from: 'kept',
    waits: 'kept',
    key: 'kept',
    // The whole of what Tade told it, for the away view: drawn by no face.
    whole: 'gone',
    streaming: 'kept',
    by: 'kept',
    id: 'kept',
    tool: 'kept',
    detail: 'text',
    // The call itself, for the away view's own reading of it: drawn by no face.
    input: 'gone',
    yours: 'kept',
    state: 'kept',
    result: 'text',
    progress: 'text',
    ask: 'text',
  },
}

const TRANSCRIPT: Rule<Transcript> = {
  fields: {
    entries: { by: (entry) => (entry.kind === 'you' ? 'kept' : ENTRY) },
    thinking: 'kept',
    stopped: 'kept',
    // Tade's own lines by their words, for not saying one twice here.
    heard: 'empty',
    earlier: 'kept',
  },
}

/** A conversation's first words, where a chat is offered to be brought back. */
const CHAT_ROWS = {
  each: {
    fields: { key: 'kept', kind: 'kept', name: 'kept', cwd: 'kept', at: 'kept', first: 'text' },
  },
} as const

const FRAME: Rule<Frame & FarExtras> = {
  fields: {
    width: 'kept',
    height: 'kept',
    skin: 'kept',
    wholeOnly: 'kept',
    cardRead: 'empty',
    clock: 'kept',
    date: 'kept',
    now: 'kept',
    input: 'kept',
    screen: 'drawn',
    paneScreen: 'kept',
    orchestrator: 'drawn',
    terminal: TERMINAL,
    splitScreen: 'drawn',
    splitTerminal: TERMINAL,
    held: { each: { fields: { lane: 'kept', lines: 'drawn', at: 'kept', asked: 'kept' } } },
    remoteScreen: {
      fields: { task: 'kept', lines: 'drawn', at: 'kept', above: 'kept', why: 'kept' },
    },
    actions: ACTIONS,
    side: {
      fields: {
        machine: 'kept',
        project: 'kept',
        said: 'kept',
        rev: 'kept',
        there: {
          fields: {
            project: 'kept',
            looking: 'kept',
            panes: { each: PANE },
            spent: 'kept',
            changes: 'kept',
            base: 'kept',
            files: 'kept',
            marks: 'kept',
            where: 'kept',
            notes: 'kept',
            retired: 'kept',
            schedules: 'kept',
            intake: 'kept',
            intakeEmpty: 'kept',
            agent: 'kept',
            actions: ACTIONS,
          },
        },
      },
    },
    talk: {
      fields: { machine: 'kept', transcript: TRANSCRIPT, missed: 'kept', says: 'kept' },
    },
    panel: {
      fields: {
        chats: { fields: { looking: 'kept', rows: CHAT_ROWS, problems: 'kept' } },
        items: 'kept',
        changes: 'kept',
        ahead: 'kept',
        branch: 'kept',
        base: 'kept',
        diff: 'kept',
        comments: 'kept',
        commentTo: 'kept',
        choices: 'kept',
        settings: 'kept',
        accounts: 'kept',
        accountTabs: 'kept',
        accountsSaid: 'kept',
        updates: 'kept',
        updatesBusy: 'kept',
        remotes: 'kept',
        awayTabs: 'kept',
        awayThere: 'kept',
        inventories: 'kept',
        lanesSurvive: 'kept',
        configPath: 'kept',
        releases: 'kept',
        budgetWarnings: 'kept',
        levels: 'kept',
        openRows: 'kept',
        browsing: 'kept',
        homeDir: 'kept',
        entries: 'kept',
        talkKey: 'kept',
        talkMode: 'kept',
        running: 'kept',
        searching: 'kept',
        viewing: 'kept',
        branches: 'kept',
        checkout: 'kept',
        found: 'kept',
        terminalName: 'kept',
        extensions: 'kept',
        harnessExtensions: 'kept',
        servers: 'kept',
        extensionsRoot: 'kept',
        models: 'kept',
        modelsFrom: 'kept',
        modelTarget: 'kept',
        currentModel: 'kept',
        waits: 'kept',
        written: 'kept',
        setup: 'kept',
        extensionView: 'kept',
        summary: 'kept',
        intake: 'kept',
        workflow: 'kept',
        away: 'kept',
        domain: 'kept',
        connect: 'kept',
      },
    },
    inputs: {
      fields: {
        chatRows: CHAT_ROWS,
        choices: 'kept',
        items: 'kept',
        settings: 'kept',
        accountActions: 'kept',
        accountTabs: 'kept',
        updateActions: 'kept',
        remoteActions: 'kept',
        machineActions: 'kept',
        rows: 'kept',
        entries: 'kept',
        text: 'kept',
        body: 'kept',
        columns: 'kept',
        diffRows: 'kept',
        patch: 'kept',
        comments: 'kept',
        drafted: 'kept',
        commentTo: 'kept',
        branches: 'kept',
        found: 'kept',
        extensions: 'kept',
        harnessExtensions: 'kept',
        servers: 'kept',
        scrollable: 'kept',
        listRoom: 'kept',
        models: 'kept',
        waitRows: 'kept',
        written: 'kept',
        setupFields: 'kept',
        devices: 'kept',
        asking: 'kept',
        awayMachines: 'kept',
        drawnFrom: 'kept',
        bindings: 'kept',
        workflowFields: 'kept',
        workflowRows: 'kept',
        viewTabs: 'kept',
        viewWindowed: 'kept',
        races: 'kept',
        raceFiles: 'kept',
      },
    },
    keys: 'kept',
    files: 'kept',
    fileMarks: 'kept',
    where: 'kept',
    changes: 'kept',
    roomHeld: 'kept',
    lists: 'kept',
    intake: 'kept',
    intakeEmpty: 'kept',
    base: 'kept',
    notes: 'kept',
    retiredNotes: 'kept',
    spend: 'kept',
    looking: 'kept',
    plan: 'kept',
    route: 'kept',
    vitals: 'kept',
    offers: 'kept',
    // Their agents' approvals were cleaned by the machine that sent them.
    machines: 'kept',
    startsOn: 'kept',
    startsAgain: 'kept',
    queuedThere: 'kept',
    talkTabs: 'kept',
    races: 'kept',
    spendView: 'kept',
    evaluations: 'kept',
    replays: 'kept',
    voice: 'kept',
    home: 'kept',
    orchestratorAccount: 'kept',
    muted: 'kept',
    awake: 'kept',
    remote: 'kept',
    updates: 'kept',
    clipboardImage: 'kept',
    extensionsNeedYou: 'kept',
    bindings: 'kept',
    statuses: 'kept',
    mcp: 'kept',
    orchestratorModel: 'kept',
    orchestratorThinking: 'kept',
    orchestratorOffers: 'kept',
    linkers: 'kept',
    flash: 'text',
    unread: 'kept',
    schedules: 'kept',
    plans: 'kept',
    layout: 'kept',
  },
}

const HEART: Rule<FarHeart> = {
  fields: {
    panes: { each: PANE },
    known: 'kept',
    titles: 'kept',
    projectOrder: 'kept',
    transcript: TRANSCRIPT,
    attached: 'kept',
    listening: 'kept',
    lastInputAt: 'kept',
    lastKeyAt: 'kept',
    presses: 'kept',
    question: 'kept',
    // What the person is typing or saying.
    dictation: 'kept',
    held: 'kept',
    orchestratorDraft: 'kept',
    notice: 'text',
    flash: { fields: { text: 'text', at: 'kept' } },
    answered: 'kept',
    hushed: 'kept',
    talkingSince: 'kept',
    hearing: 'kept',
    levels: 'kept',
    toasts: 'kept',
    terminals: 'kept',
    splits: 'kept',
    terminalSplit: 'kept',
    order: 'kept',
    talkBusy: 'kept',
    turnThere: 'kept',
  },
}

/** One object, so that nothing read as it is read as moved. */
const EMPTY = {}

/** The keys taken out of what one machine's phones are sent. */
export class FarClean {
  private readonly scrub: (text: string, drawn: boolean) => string
  private readonly known: () => readonly string[]
  private keys = ''
  /** Texts cleaned for this frame and the one before it: what left the screen goes. */
  private texts = new Map<string, string>()
  private before = new Map<string, string>()
  /** Lists of lines, and pieces of the state: replaced when they move, never changed. */
  private kept = new WeakMap<object, { rule: Ruled; out: unknown }>()

  constructor(scrub: (text: string, drawn: boolean) => string, known: () => readonly string[]) {
    this.scrub = scrub
    this.known = known
  }

  /** A frame is being made: what the last two did not ask for is let go of. */
  begin(): void {
    const keys = this.known().join('\0')
    if (keys !== this.keys) {
      this.keys = keys
      this.texts = new Map()
      this.kept = new WeakMap()
    }
    this.before = this.texts
    this.texts = new Map()
  }

  frame<T extends Frame & FarExtras>(frame: T): T {
    return this.walk(frame, FRAME as Ruled, false) as T
  }

  heart(heart: FarHeart): FarHeart {
    return this.walk(heart, HEART as Ruled, true) as FarHeart
  }

  private walk(value: unknown, rule: Ruled, keeps: boolean): unknown {
    if (rule === 'kept' || value === null || value === undefined) return value
    if (rule === 'gone') return undefined
    if (rule === 'empty') return EMPTY
    const lines = rule === 'text' || rule === 'drawn'
    if (lines && !Array.isArray(value)) {
      return typeof value === 'string' ? this.text(value, rule === 'drawn') : value
    }
    if (typeof value !== 'object') return value
    if (!lines && !keeps) return this.made(value, rule, keeps)
    const was = this.kept.get(value)
    if (was?.rule === rule) return was.out
    const out = lines
      ? this.lines(value as readonly string[], rule === 'drawn')
      : this.made(value, rule, keeps)
    this.kept.set(value, { rule, out })
    return out
  }

  /** Each part by its own rule: the same object where none of them moved. */
  private made(value: object, rule: Walked, keeps: boolean): unknown {
    let moved = false
    const part = (one: unknown, by: Ruled): unknown => {
      const out = this.walk(one, by, keeps)
      if (out !== one) moved = true
      return out
    }
    if (value instanceof Map) {
      const out = new Map([...value].map(([key, one]) => [key, part(one, rule.each ?? 'kept')]))
      return moved ? out : value
    }
    if (Array.isArray(value)) {
      const out = value.map((one) => part(one, rule.by?.(one) ?? rule.each ?? 'kept'))
      return moved ? out : value
    }
    const out: Record<string, unknown> = {}
    for (const [name, one] of Object.entries(value)) {
      const cleaned = part(one, rule.fields?.[name] ?? 'kept')
      if (cleaned !== undefined) out[name] = cleaned
    }
    return moved ? out : value
  }

  /** Lines cleaned together, since a key's block is many of them; as many come back as went in. */
  private lines(lines: readonly string[], drawn: boolean): readonly string[] {
    const text = lines.join('\n')
    const out = this.scrub(text, drawn)
    return out === text ? lines : out.split('\n')
  }

  private text(text: string, drawn: boolean): string {
    // The same words may be a terminal's on one part and somebody's on another.
    const key = `${drawn ? 'drawn' : 'text'} ${text}`
    const out = this.texts.get(key) ?? this.before.get(key) ?? this.scrub(text, drawn)
    this.texts.set(key, out)
    return out
  }
}
