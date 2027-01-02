import { access, constants, stat } from 'node:fs/promises'
import { join, relative, resolve } from 'node:path'
import {
  type Addressed,
  DOCUMENT_EVENTS,
  type Document,
  documentsDir,
  expandHome,
  isAPage,
  orchestratorName,
  orchestratorsOf,
  perCompany,
  type SettingGroup,
  settingLabel,
  slashed,
} from '@tade/core'
import type { WorkOut } from '@tade/web'
import { inTime } from '@tade/web'
import { documentsOf, saidWords } from '@tade/workbench'
import { readThreadWords } from '@tade/workbench/thread-words'
import { grep, listDocuments, listFiles, type Match, type SearchRoot } from '../finder.ts'
import type { Frame, SaidView, ThreadsFacts } from '../frame.ts'
import { happeningIn, happeningOn } from '../happening.ts'
import type { Target } from '../hits.ts'
import type { Machines } from '../machines.ts'
import { askedAbout, shortlist, worthAsking } from '../meant.ts'
import { glyph, MARK_TONES, markGlyph, markOf, openCard, projects } from '../model.ts'
import { saidPanel } from '../panels/said/state.ts'
import { searchPanel } from '../panels/search/state.ts'
import { keysPanel } from '../panels/small/state.ts'
import { type PlanRow, standingOf } from '../plans.ts'
import {
  documentEntry,
  type FoundDocument,
  LINK_CHOICE,
  looksLikePath,
  type PathLook,
  parseOpenId,
  parseQuery,
  parseSaidId,
  parseThreadId,
  pathTyped,
  planEntries,
  type SaidRow,
  type SearchDocument,
  type SearchEntry,
  type SearchFile,
  type SearchThread,
  searchDocuments,
  searchFile,
  searchResults,
  TEXT_MIN,
  threadQuery,
} from '../search.ts'
import { there } from '../there.ts'
import { doing } from '../view/rows.ts'
import { placeLabel, THREADS_ACTIONS } from '../view/threads.ts'
import { type Actions, notify, type Subject, type Submits, type Wiring, why } from './context.ts'
import type { SaidReading } from './said.ts'

// Search matches letters, and asking is what happens when they are not enough.
//
// `ctrl+k` is a pure ranking of what Tade already has, and that is what answers
// instantly and what answers when nobody is set up. Everything slow here —
// looking inside files, putting a sentence to whoever reads one — only ever
// *adds* rows, a moment after typing stops, and an answer that arrives after
// the box changed is dropped: somebody is watching it, and a list that moves
// under their hands is worse than one that says nothing.
//
// What the letters match is wider than what things are called: every entry
// carries what is happening about it, composed here on every look out of what
// the window has already polled. That costs nothing anybody would notice and
// leaves the machine only where it is *asked* about, below.

/**
 * At most this many entries are put to whoever reads a sentence.
 *
 * With `ABOUT_ASKED` this is the whole of what one ask costs: 24 options, each
 * a name, where it is, and at most 300 characters of what is happening — under
 * ten kilobytes, a couple of thousand tokens, one question. And it happens at
 * most once per settled query: a quarter of a second after the last keystroke,
 * never twice for the same sentence, never while one about that sentence is in
 * flight, and the one before it abandoned the moment the box changes.
 */
const MEANT_CHOICES = 24

/** How long the list of files search looks through is good for. */
const FILES_FOR_MS = 10_000

/**
 * How long listing a documents folder, or reading what the journal says of
 * them, may take before search goes on without it. Neither is waited on by
 * anything drawn — the deadline is what keeps a home on a mount that went away
 * from holding the list open for ever.
 */
const DOCUMENTS_MS = 5_000

/** How long after the last keystroke the files are looked inside. */
const GREP_AFTER_MS = 150

/** How long after the last keystroke agents' records are looked in: each look reads every one. */
const SAID_AFTER_MS = 300

/** How many of what agents said one look brings back. */
const SAID_FOUND = 30

/** How long after the last keystroke a sentence is put to anybody. */
const ASK_AFTER_MS = 250

/**
 * How long a look at a path somebody typed may go unanswered before the row
 * says so.
 *
 * A `stat` of a local file is microseconds; a `stat` of one on a mount that has
 * gone away answers to nothing at all. Nothing is waiting on it — the row is
 * drawn either way and nothing here blocks — so what the deadline buys is the
 * row *saying* `cannot tell` rather than sitting silent, because a look that
 * could not say is not a look that found nothing.
 */
const PROBE_MS = 500

/** What this subject needs from the rest of the window. */
export interface SearchDeps {
  /** Every setting there is, so one can be found by its name. */
  settings(): SettingGroup[]
  /** A result's address on the clipboard, and said (`wire/links.ts`). */
  copyLink(of: Addressed, server: string | null): Promise<void>
  /** Open a file in the viewer, at a line. */
  openFile(path: string, line: number | null): void
  /** Find text in a terminal's scrollback. */
  openFind(id: string, query: string, index: number): Promise<void>
  /** What a click on something does, so a result does exactly that. */
  clicked(target: Target): void
  /** Stop an agent. */
  stopAgent(task: string): Promise<void>
  /** Show one of an agent's changes. */
  openChanges(task: string): Promise<boolean>
  /** Open Settings on a category, and on one project of it where it has them. */
  openSettings(category: string, search?: string, project?: string): Promise<string>
  /** Put a terminal in front. */
  showTerminal(id: string): Promise<void>
  /** Close Tade. */
  quit(): void
  /** Do a named action, exactly as its button would. */
  run(action: string): Promise<void>
  /** Other machines and their projects, where there are any (`Remotes.machines`). */
  machines(): Machines
  /** Every plan, as the Plans screen folds them (`Plans.rows`), or null before the first look. */
  plans(): readonly PlanRow[] | null
  /** What agents said and did, read on the thread their records are read on; null with none. */
  said?(): SaidReading | null
  /** Every thread, as the Threads place folds them (`Threads.shown`), or null while it reads. */
  threads?(): ThreadsFacts | null
}

export class Search implements Subject {
  private readonly wire: Wiring
  private readonly deps: SearchDeps
  /** Search's results for the last query, so a redraw does not rank every file again. */
  private results: { key: string; entries: SearchEntry[] } | null = null
  /** Lines found inside files, for the text they were found for. */
  private grepped: { text: string; matches: Match[] } = { text: '', matches: [] }
  private grepping: string | null = null
  private grepTimer: NodeJS.Timeout | null = null
  /**
   * What agents said and did with the text being searched for, and which text it was; `behind`
   * where some agent's record was not all read into the index of what was said yet, so the same
   * text is looked for again a moment later and finds the rest.
   */
  private saidFound: { text: string; rows: SaidRow[]; behind?: boolean } = { text: '', rows: [] }
  private saying: string | null = null
  private sayTimer: NodeJS.Timeout | null = null
  /** The event a search result opened, read in place with what came either side of it. */
  private saidShown: { task: string; n: number; view: SaidView } | null = null
  /**
   * What somebody made of the last sentence typed into search, and which
   * sentence it was about: shown only while that sentence is still in the box,
   * because an answer to what was there before moves the list under your hands.
   */
  private meant: { said: string; entries: SearchEntry[] } | null = null
  private askingAbout: string | null = null
  private askingWith: AbortController | null = null
  private askTimer: NodeJS.Timeout | null = null
  /** Every file in every place search looks, and when they were listed. */
  private files: { at: number; files: SearchFile[] } | null = null
  /**
   * The documents tasks produced, and when they were listed. `handedOver` is
   * those the journal has as rows, for what a sentence is put to: the rest are
   * an agent's extra files, as many as forty thousand of them.
   */
  private documents: { at: number; all: SearchDocument[]; handedOver: SearchEntry[] } | null = null
  /** Whether the documents are being listed now, so a second open does not list them twice. */
  private listing = false
  /**
   * Every thread with the words in its file, read when search opens and the last
   * read is old: the fold is the Threads place's, the files are read here, and
   * nothing is kept that a later open does not read again.
   */
  private threads: { at: number; all: SearchThread[] } | null = null
  private readingThreads = false
  /** What each project's documents folder last held, for a look that could not say. */
  private readonly listed = new Map<string, FoundDocument[]>()
  /** What the journal said of documents, and the newest line it read to say so. */
  private told: { seq: number; documents: Document[] } | null = null
  /** What each terminal has printed, read when search opens. */
  private terminalTexts: { id: string; name: string; project: string; text: string }[] = []
  /**
   * What a look at a typed path found, and which path it was about. Kept by
   * path rather than by query, so backspacing the `:42` off the end does not
   * look again at a file that has not moved.
   */
  private looked: { path: string; is: PathLook } | null = null
  /** The path a look has been started for: whose answers are still wanted. */
  private looking: string | null = null

  constructor(wire: Wiring, deps: SearchDeps) {
    this.wire = wire
    this.deps = deps
  }

  /** What the box shows for what is typed in it, and whether files are still being read. */
  panel(): Frame['panel'] {
    const open = this.wire.state.panel
    if (open?.kind === 'said') {
      const shown = this.saidShown
      return { saidView: shown?.task === open.task && shown.n === open.n ? shown.view : null }
    }
    if (open?.kind !== 'search') return {}
    return { entries: this.entries(), searching: this.searching }
  }

  inputs() {
    return { entries: this.entries() }
  }

  actions(): Actions {
    // `search:` with words after it opens with them in the box: the Threads place's `/` (`is:thread`).
    return { search: () => this.open(), 'search:': (query) => this.open(query) }
  }

  submits(): Submits {
    return {
      search: (_panel, choice) => this.from(choice ?? ''),
      said: (panel) => {
        if (panel.kind !== 'said') return
        this.wire.put({ ...this.wire.state, panel: null })
        this.deps.clicked({ kind: 'task', task: panel.task })
        this.wire.draw()
      },
    }
  }

  /**
   * Opened: the slow halves start, a moment after typing stops. Both only ever
   * add rows to what the letters already matched.
   */
  opened(): void {
    this.lookInFiles()
    this.lookInWhatWasSaid()
    this.lookAtPath()
    this.askWhatIsMeant()
  }

  /** Whether a look inside files is going, for the panel to say so. */
  get searching(): boolean {
    return this.grepping !== null || this.saying !== null || this.listing || this.readingThreads
  }

  /** Open search, listing the files it looks through again when that list is old. */
  open(query = ''): void {
    this.wire.put({ ...this.wire.state, panel: searchPanel(query) })
    this.wire.draw()
    // What every terminal has printed, to find lines in.
    void Promise.all(
      this.wire.state.terminals.map(async (terminal) => ({
        ...terminal,
        text: await this.wire.opts.client.readTerminal(terminal.id, 5_000).catch(() => ''),
      })),
    ).then((texts) => {
      this.terminalTexts = texts
      this.results = null
      this.wire.draw()
    })
    if (!this.documents || this.wire.now() - this.documents.at >= FILES_FOR_MS) {
      void this.listDocuments()
    }
    if (!this.threads || this.wire.now() - this.threads.at >= FILES_FOR_MS) {
      void this.readThreads()
    }
    if (this.files && this.wire.now() - this.files.at < FILES_FOR_MS) return
    const roots = this.roots()
    void Promise.all(
      roots.map(async (root) =>
        (await listFiles(root.path).catch(() => [])).map((path) => searchFile(root, path)),
      ),
    ).then((lists) => {
      this.files = { at: this.wire.now(), files: lists.flat() }
      this.results = null
      this.wire.draw()
    })
  }

  /** What search shows for the query in the box. */
  entries(): SearchEntry[] {
    const panel = this.wire.state.panel
    if (panel?.kind !== 'search') return []
    const text = parseQuery(panel.query).text
    const matches = this.grepped.text === text ? this.grepped.matches : []
    const said = this.saidFound.text === text ? this.saidFound.rows : []
    const key = [
      panel.query,
      this.saidFound.text,
      said.length,
      this.looked ? `${this.looked.path}\u0001${this.looked.is}` : '',
      this.meant?.said === panel.query ? this.meant.entries.length : -1,
      this.files?.at ?? 0,
      this.documents?.at ?? 0,
      this.threads?.at ?? 0,
      this.grepped.text,
      matches.length,
      this.wire.state.panes.length,
      // The reason as well as the state: what is happening is composed out of
      // it, so a list that did not move when it changed would be showing why a
      // row matched from a minute ago.
      this.wire.state.panes
        .map((pane) => `${pane.task}${pane.state}${pane.waiting}${pane.reason ?? ''}`)
        .join(),
      (this.deps.plans() ?? [])
        .map((plan) => `${plan.run}${plan.finished}/${plan.total}${standingOf(plan)}`)
        .join(),
    ].join('\0')
    if (this.results?.key !== key) {
      this.results = {
        key,
        entries: searchResults(panel.query, {
          entries: this.searchable(),
          files: this.files?.files ?? [],
          documents: this.documents?.all ?? [],
          threads: this.threads?.all ?? [],
          matches,
          said,
          terminals: this.terminalTexts,
          // Core's own reading of what `~` means, so the box and a project
          // root in the config cannot disagree about where home is.
          home: expandHome('~'),
          look: this.looked,
          ...(this.meant?.said === panel.query ? { meant: this.meant.entries } : {}),
        }),
      }
    }
    return this.results.entries
  }

  /**
   * Every document the open projects' tasks produced: what is in each one's
   * documents folder, and where the journal says each stands. Once when search
   * opens and the last list is old, never per keystroke or per frame.
   */
  private async listDocuments(): Promise<void> {
    if (this.listing) return
    this.listing = true
    this.wire.draw()
    try {
      const found = await this.foundDocuments()
      const now = this.wire.now()
      const all = searchDocuments(found.files, found.journal, now)
      const handedOver = all
        .filter((one) => one.handedOver)
        .sort((a, b) => Number(b.waits) - Number(a.waits) || b.at.localeCompare(a.at))
        .map((one) => documentEntry(one))
      this.documents = { at: now, all, handedOver }
      this.results = null
    } finally {
      this.listing = false
      this.wire.draw()
    }
  }

  /**
   * Every thread the Threads place has folded, each with the words in its own
   * file (`thread.jsonl`, outside every project). A file that could not be read
   * is said, and its thread is still found by what the fold holds.
   */
  private async readThreads(): Promise<void> {
    if (this.readingThreads) return
    const facts = this.deps.threads?.() ?? null
    // The place is still reading the journal: the next open asks again.
    if (facts === null) return
    this.readingThreads = true
    this.wire.draw()
    try {
      const home = this.wire.opts.home
      const unread: string[] = []
      const all = await Promise.all(
        facts.fold.threads.map(async (thread): Promise<SearchThread> => {
          const words = await inTime(readThreadWords(home, thread.key), DOCUMENTS_MS, null).catch(
            (err: unknown) => {
              unread.push(`${thread.key}: ${why(err)}`)
              return []
            },
          )
          if (words === null) unread.push(`${thread.key}: no answer in ${DOCUMENTS_MS / 1_000}s`)
          return {
            thread,
            // The channels it is filed in, as a filter word says them: `#releases`.
            places: thread.channels.map((key) => placeLabel(key, facts.area).replace('# ', '#')),
            words: words ?? [],
          }
        }),
      )
      if (unread.length > 0) {
        const more = unread.length > 1 ? ` and ${unread.length - 1} more` : ''
        notify(this.wire, `Search could not read the words of ${unread[0]}${more}`)
      }
      this.threads = { at: this.wire.now(), all }
      this.results = null
    } finally {
      this.readingThreads = false
      this.wire.draw()
    }
  }

  /** What is in each open project's documents folder, and what the journal says of documents. */
  private async foundDocuments(): Promise<{ files: FoundDocument[]; journal: Document[] }> {
    const home = this.wire.opts.home
    const open = projects(this.wire.state)
    // A list that could not be read is said, and search goes on with the
    // rest: the rows it did find are still the ones somebody can open.
    const couldNot = (what: string, reason: unknown) =>
      notify(this.wire, `Search could not read ${what}: ${why(reason)}`)
    const lists = await Promise.all(
      open.map(async (project): Promise<FoundDocument[]> => {
        const dir = documentsDir(home, project)
        const last = this.listed.get(project) ?? []
        try {
          const within = await inTime(listDocuments(dir), DOCUMENTS_MS, null)
          // Out of time is not an empty folder: what it held last is still there.
          if (!within) {
            couldNot(`${project}'s documents`, `no answer in ${DOCUMENTS_MS / 1_000}s`)
            return last
          }
          const found = within.map((path) => ({ project, path: join(dir, path), within: path }))
          this.listed.set(project, found)
          return found
        } catch (err) {
          couldNot(`${project}'s documents`, err)
          return last
        }
      }),
    )
    // Where it could not say, what it last said is still where each one stands.
    let journal = this.told?.documents ?? []
    try {
      const said = await inTime(this.saidOfDocuments(), DOCUMENTS_MS, null)
      if (said) journal = said
      else couldNot('what the journal says of documents', `no answer in ${DOCUMENTS_MS / 1_000}s`)
    } catch (err) {
      couldNot('what the journal says of documents', err)
    }
    const files = lists.flat()
    return { files: [...files, ...(await this.handedOverElsewhere(files, journal, open))], journal }
  }

  /**
   * What the journal says of documents, read again only where it has a line
   * about them since. The index answers on the window's thread, and folding
   * every task anybody ever started costs a frame or more; asking for the
   * newest of those lines costs nothing.
   */
  private async saidOfDocuments(): Promise<Document[]> {
    const client = this.wire.opts.client
    const newest = await client.log.read({ types: [...DOCUMENT_EVENTS], limit: 1 })
    const seq = newest[0]?.seq ?? 0
    if (this.told?.seq === seq) return this.told.documents
    const documents = await documentsOf(client)
    this.told = { seq, documents }
    return documents
  }

  /**
   * The documents the journal has as handed over and the folders did not list:
   * buried below `DOCUMENTS_MAX` or kept somewhere else. Whatever else a folder
   * holds, these are what search is for, and it looks to see they are there.
   */
  private async handedOverElsewhere(
    listed: readonly FoundDocument[],
    journal: readonly Document[],
    open: readonly string[],
  ): Promise<FoundDocument[]> {
    const seen = new Set(listed.map((one) => one.path))
    const wanted = journal.filter(
      (one) =>
        one.state === 'written' &&
        !seen.has(one.path) &&
        open.includes(one.task.split('/')[0] ?? ''),
    )
    const home = this.wire.opts.home
    const found = await Promise.all(
      wanted.map(async (one): Promise<FoundDocument | null> => {
        const project = one.task.split('/')[0] ?? ''
        const there = await stat(one.path).catch((err: NodeJS.ErrnoException) => {
          // Deleted by hand since it was handed over is not worth a word.
          if (err.code !== 'ENOENT') {
            notify(this.wire, `Search could not look at ${one.path}: ${why(err)}`)
          }
          return null
        })
        if (!there?.isFile()) return null
        const within = slashed(relative(documentsDir(home, project), one.path))
        return {
          project,
          path: one.path,
          within: within.startsWith('..')
            ? (slashed(one.path).split('/').at(-1) ?? within)
            : within,
        }
      }),
    )
    return found.filter((one) => one !== null)
  }

  /**
   * Look inside files for what is typed, a moment after typing stops: every
   * keystroke starting git grep across every worktree would be most of the work
   * the machine does while you type.
   */
  lookInFiles(): void {
    const panel = this.wire.state.panel
    if (panel?.kind !== 'search') return
    const query = parseQuery(panel.query)
    const text = query.text
    if (
      query.scope === 'agents' ||
      query.scope === 'actions' ||
      text.length < TEXT_MIN ||
      query.line
    )
      return
    // `in:tade` and the rest are about threads: no file holds what they mean.
    if (threadQuery(text).filters.length > 0) return
    // A path somebody named outright is not text to look for inside files:
    // `git grep` across every worktree for an absolute path finds nothing, in
    // every repository at once, on every keystroke.
    if (looksLikePath(panel.query)) return
    if (text === this.grepped.text || text === this.grepping) return
    if (this.grepTimer) clearTimeout(this.grepTimer)
    this.grepTimer = setTimeout(() => {
      this.grepping = text
      this.wire.draw()
      const roots = this.roots()
      void Promise.all(roots.map((root) => grep(root, text, 50).catch(() => []))).then((found) => {
        if (this.grepping !== text) return
        this.grepped = { text, matches: found.flat() }
        this.grepping = null
        this.results = null
        this.wire.draw()
      })
    }, GREP_AFTER_MS)
  }

  /**
   * Look in what agents said and did for what is typed, a moment after typing stops: on the
   * thread their records are read on, every record each time, so never per keystroke. Every word
   * is in what is found, and never what a command printed (`@tade/workbench`'s `said.ts`).
   */
  lookInWhatWasSaid(): void {
    const panel = this.wire.state.panel
    if (panel?.kind !== 'search') return
    const reading = this.deps.said?.() ?? null
    if (!reading) return
    const query = parseQuery(panel.query)
    const text = query.text
    if (query.scope === 'actions' || text.length < TEXT_MIN || query.line) return
    if (looksLikePath(panel.query) || threadQuery(text).filters.length > 0) return
    if ((text === this.saidFound.text && !this.saidFound.behind) || text === this.saying) return
    if (this.sayTimer) clearTimeout(this.sayTimer)
    this.sayTimer = setTimeout(() => {
      this.saying = text
      this.wire.draw()
      reading
        .search({ words: saidWords(text), project: null, limit: SAID_FOUND })
        .then(
          (answer) => {
            if (this.saying !== text) return
            this.saidFound = { text, rows: answer.found, behind: (answer.behind ?? []).length > 0 }
            for (const one of answer.unread) {
              notify(this.wire, `Search could not read what ${one.task} said: ${one.why}`)
            }
          },
          (err: unknown) => {
            // Never the reason search shows nothing: it shows what it always did.
            if (this.saying === text)
              notify(this.wire, `Search could not read what agents said: ${why(err)}`)
          },
        )
        .finally(() => {
          if (this.saying !== text) return
          this.saying = null
          this.results = null
          this.wire.draw()
          // Some records are not all read in yet: they are read on while the same text is there.
          if (this.saidFound.text === text && this.saidFound.behind) this.lookInWhatWasSaid()
        })
    }, SAID_AFTER_MS)
  }

  /**
   * One thing an agent said or did, read in place: the panel opens at once saying it is reading,
   * and the event with what came either side of it is asked of the records' thread.
   */
  private async openSaid(task: string, n: number, query: string): Promise<void> {
    this.saidShown = null
    this.wire.put({ ...this.wire.state, panel: saidPanel(task, n, query) })
    this.wire.draw()
    const settle = (problem: string | null) => {
      const open = this.wire.state.panel
      if (open?.kind !== 'said' || open.task !== task || open.n !== n) return
      this.wire.put({ ...this.wire.state, panel: { ...open, busy: false, problem } })
      this.wire.draw()
    }
    const reading = this.deps.said?.() ?? null
    if (!reading) return settle('Agents’ records cannot be read here.')
    try {
      const around = await reading.around(task, n)
      const name = task.split('/').slice(1).join('/') || task
      this.saidShown = {
        task,
        n,
        view: {
          agent: name,
          project: task.split('/')[0] ?? '',
          events: around.events.map(saidEvent),
          found: around.at,
        },
      }
      settle(null)
    } catch (err) {
      settle(why(err))
    }
  }

  /**
   * Look at the path in the box: is it there, is it a file, can it be read.
   *
   * A `stat` and an `access`, and not a byte of the file. A path somebody
   * pasted is as likely to be a key as a document, and what the row needs to
   * say is what it *is* — reading one to find out would be Tade opening a
   * credential file because somebody typed where it was. The read happens when
   * the row is chosen, which is the whole of what makes this explicit
   * navigation and not an index of your home directory.
   *
   * Nothing waits on it: the row is already drawn, and the answer fills its
   * note in a frame or two.
   */
  lookAtPath(): void {
    const panel = this.wire.state.panel
    if (panel?.kind !== 'search') return
    const found = pathTyped(panel.query, expandHome('~'))
    if (!found) return
    const path = found.path
    if (this.looked?.path === path || this.looking === path) return
    this.looking = path
    // The deadline *says* something rather than ending the look: a path on a
    // mount that is thinking about it reads `cannot tell` and then the truth,
    // where giving up would have left it `cannot tell` for as long as the
    // box held it — a wrong answer about a file that opens perfectly well.
    const late = setTimeout(() => this.tell(path, 'unknown'), PROBE_MS)
    late.unref?.()
    void look(path).then((is) => {
      clearTimeout(late)
      this.tell(path, is)
    })
  }

  /** What a look found, taken only while that path is still the one asked about. */
  private tell(path: string, is: PathLook): void {
    // They have typed since, and are asking about something else.
    if (this.looking !== path) return
    this.looked = { path, is }
    this.results = null
    this.wire.draw()
  }

  /**
   * Put a sentence to whoever reads sentences, a moment after typing stops.
   *
   * Only a sentence, and only one whose letters found nothing — search matches
   * letters, and that is still what answers first and what answers instantly.
   * This can only ever add rows to what is already there, and if it is late,
   * or wrong, or nobody answers, search is what it has always been.
   */
  askWhatIsMeant(): void {
    const panel = this.wire.state.panel
    if (panel?.kind !== 'search') return
    const said = panel.query
    const host = this.wire.opts.extensions
    if (!host) return
    if (this.meant?.said === said || this.askingAbout === said) return
    // A thread filter is an exact ask, not a sentence anybody need read.
    if (threadQuery(parseQuery(said).text).filters.length > 0) return
    if (!worthAsking(said, this.entries())) return
    if (this.askTimer) clearTimeout(this.askTimer)
    this.askTimer = setTimeout(() => {
      const choices = shortlist(said, this.searchable(), MEANT_CHOICES)
      if (choices.length === 0) return
      this.askingAbout = said
      // Whatever was being asked about the line before this one is not wanted
      // now: they have typed since, and are looking at something else.
      this.askingWith?.abort()
      const stop = new AbortController()
      this.askingWith = stop
      // What is happening goes with each choice unless somebody has said it may
      // not: it is the half that makes a sentence answerable, and it is the
      // half that leaves the machine. Read here and not once at startup,
      // because Settings replaces the config object when a value changes.
      const context = this.wire.opts.config.surfaces.search.context
      void host
        .meant({
          said,
          choices: choices.map((entry) => {
            const about = context ? askedAbout(entry.about) : undefined
            return {
              id: entry.id,
              label: entry.label,
              ...(entry.detail ? { detail: entry.detail } : {}),
              ...(about ? { about } : {}),
            }
          }),
          signal: stop.signal,
        })
        .then((answer) => {
          if (this.askingAbout !== said) return
          // What was typed while it was thinking is what they are looking at
          // now, and this is not about that.
          const open = this.wire.state.panel
          if (open?.kind !== 'search' || open.query !== said) return
          const by = new Map(choices.map((entry) => [entry.id, entry]))
          const entries = answer.ids
            .map((id) => by.get(id))
            .filter((entry): entry is SearchEntry => entry !== undefined)
          this.meant = { said, entries }
          this.results = null
          for (const problem of answer.problems) notify(this.wire, problem)
          this.wire.draw()
        })
        .catch((err: unknown) => {
          // Never the reason search shows nothing: it shows what it always did.
          notify(this.wire, why(err))
        })
        .finally(() => {
          if (this.askingAbout === said) this.askingAbout = null
        })
    }, ASK_AFTER_MS)
  }

  /** Where a search result goes. */
  async from(id: string): Promise<void> {
    // ctrl+l: the chosen result's link on the clipboard, and search left open.
    if (id.startsWith(LINK_CHOICE)) {
      const entry = this.entries().find((one) => one.id === id.slice(LINK_CHOICE.length))
      if (entry?.address) await this.deps.copyLink(entry.address.of, entry.address.server ?? null)
      return
    }
    const place = parseOpenId(id)
    if (place) {
      this.deps.openFile(place.path, place.line)
      return
    }
    const thread = parseThreadId(id)
    if (thread) {
      this.wire.put({ ...this.wire.state, panel: null })
      await this.deps.run(`${THREADS_ACTIONS.thread}${thread}`)
      return
    }
    const said = parseSaidId(id)
    if (said) {
      const open = this.wire.state.panel
      const query = open?.kind === 'search' ? parseQuery(open.query).text : ''
      await this.openSaid(said.task, said.n, query)
      return
    }
    if (id.startsWith('terminal\0')) {
      const [, terminal, query, back] = id.split('\0')
      if (terminal) await this.deps.openFind(terminal, query ?? '', Number(back) || 0)
      return
    }
    const [verb, ...rest] = id.split(':')
    const arg = rest.join(':')
    this.wire.put({ ...this.wire.state, panel: null })
    switch (verb) {
      case 'task':
        this.deps.clicked({ kind: 'task', task: arg })
        return
      case 'approve':
        await this.openCard(arg)
        return
      case 'stop':
        await this.deps.stopAgent(arg)
        return
      case 'changes':
        if (!(await this.deps.openChanges(arg))) {
          notify(this.wire, `${arg} has not changed anything yet`)
        }
        break
      case 'project':
        this.deps.clicked({ kind: 'project', project: arg })
        return
      case 'remote': {
        // `remote:<machine>:<project>`, and `\0<agent>` after it for one of its
        // agents: a machine's name has no colon in it. An agent moves the whole
        // selection; a project alone stands in that project and no agent.
        const [place = '', agent] = arg.split('\0')
        const [machine = '', ...project] = place.split(':')
        if (agent) {
          await this.deps.run(`show-agent:${there(machine, agent)}`)
          return
        }
        this.deps.clicked({ kind: 'remote-project', machine, project: project.join(':') })
        return
      }
      case 'keys':
        this.wire.put({ ...this.wire.state, panel: keysPanel(arg) })
        break
      case 'setting': {
        // `setting:<category>` or `setting:<category>:<project>`: a project's
        // own row opens the page on that project, rather than on whichever it
        // happened to show first.
        const [category = '', project = ''] = arg.split(':')
        await this.deps.openSettings(category, '', project)
        return
      }
      case 'show-terminal':
        await this.deps.showTerminal(arg)
        return
      case 'plan':
        await this.deps.run(`plan:${arg}`)
        return
      case 'run':
        if (arg === 'keys') this.wire.put({ ...this.wire.state, panel: keysPanel() })
        else if (arg === 'quit') this.deps.quit()
        else await this.deps.run(arg)
        break
      default:
        break
    }
    this.wire.draw()
  }

  /**
   * The agent with its card in front, for a, d or a press to answer. A row is
   * one line of what may be a long command, so choosing it answers nothing.
   */
  private async openCard(task: string): Promise<void> {
    await this.deps.run(`show-agent:${task}`)
    this.wire.put(openCard(this.wire.state, task))
    this.wire.draw()
  }

  /** Everything search knows without looking at the disk, what needs you first. */
  private searchable(): SearchEntry[] {
    const entries: SearchEntry[] = []
    const panes = [...this.wire.state.panes].sort((a, b) => Number(b.waiting) - Number(a.waiting))
    const toneOf = (pane: (typeof panes)[number]): SearchEntry['tone'] => MARK_TONES[markOf(pane)]
    const happening = this.happening()
    for (const pane of panes) {
      if (pane.approval) {
        entries.push({
          id: `approve:${pane.task}`,
          kind: 'approval',
          label: `Allow or deny: ${pane.approval.summary}`,
          detail: pane.name,
          mark: '▲',
          tone: 'waiting',
          ...about(happening.tasks.get(pane.task)),
          address: { of: { kind: 'task', task: pane.task } },
        })
      }
    }
    // What the extensions can do, where you are.
    for (const { extension, action: one } of this.wire.opts.extensions?.actions() ?? []) {
      entries.push({
        id: `run:extension:${extension.name}:${one.id}`,
        kind: 'action',
        label: one.title,
        detail: extension.title,
        mark: '◆',
        complete: `>${one.title}`,
      })
    }
    for (const pane of panes) {
      entries.push({
        id: `task:${pane.task}`,
        kind: 'agent',
        label: pane.name,
        detail: `in ${pane.project}`,
        mark: glyph(pane),
        tone: toneOf(pane),
        complete: `@${pane.name}`,
        ...(pane.waiting ? { note: 'waiting on you' } : {}),
        ...about(happening.tasks.get(pane.task)),
        address: { of: { kind: 'task', task: pane.task } },
      })
    }
    const action = (id: string, label: string, mark = '›') =>
      entries.push({ id, kind: 'action', label, mark, complete: `>${label}` })
    // Another orchestrator to talk to, by name, where there are several.
    const { config } = this.wire.opts
    if (perCompany(config))
      for (const id of orchestratorsOf(config))
        action(`run:talk-with:${id}`, `Talk to ${orchestratorName(config, id)}`, '◇')
    for (const [id, label] of [
      ['run:new-agent', 'New agent'],
      ['run:new-terminal', 'New terminal'],
      ['run:new-thread', 'New thread'],
      ['run:new-thread-agent', 'New thread with an agent'],
      ['run:open-project', 'Open project'],
      ['run:every-todo', 'To-do'],
      ['run:plans', 'Plans'],
      ['run:spend', 'Spend'],
      ['run:extensions', 'Extensions'],
      ['run:brief', 'Brief'],
      ['run:settings', 'Settings'],
      ['run:keys', 'Shortcuts'],
      ['run:quit', 'Quit'],
    ] as const) {
      action(id, label)
    }
    entries.push(...planEntries(this.deps.plans() ?? [], this.wire.now()))
    entries.push(...(this.documents?.handedOver ?? []))
    for (const pane of panes) {
      if (pane.lane) action(`stop:${pane.task}`, `Stop ${pane.name}`, '■')
      action(`changes:${pane.task}`, `Show the changes in ${pane.name}`, '±')
    }
    for (const terminal of this.wire.state.terminals) {
      action(`show-terminal:${terminal.id}`, `Terminal: ${terminal.name}`, '›')
    }
    // Where there are other machines, every project and agent says which it is
    // on: two projects called `tade` are otherwise two rows nobody can choose
    // between. What another machine said goes nowhere but the row.
    const { here, remotes } = this.deps.machines()
    for (const project of projects(this.wire.state)) {
      entries.push({
        id: `project:${project}`,
        kind: 'project',
        label: project,
        ...(remotes.length > 0 ? { detail: here } : {}),
        mark: '▣',
        ...about(happening.projects.get(project)),
      })
    }
    for (const machine of remotes) {
      for (const project of machine.projects) {
        const id = `remote:${machine.name}:${project.name}`
        const label = project.title ?? project.name
        entries.push({
          id,
          kind: 'project',
          label,
          detail: `on ${machine.name}`,
          mark: '▣',
        })
        for (const agent of project.agents) {
          entries.push({
            id: `${id}\0${agent.id}`,
            kind: 'agent',
            label: agent.name,
            detail: `in ${project.name} on ${machine.name}`,
            mark: markGlyph(agent.mark),
            tone: MARK_TONES[agent.mark],
            address: { of: { kind: 'task', task: agent.id }, server: machine.name },
          })
        }
      }
    }
    for (const group of this.deps.settings()) {
      for (const setting of group.settings) {
        entries.push({
          // A shortcut opens the keys sheet on it: that is where keys are changed.
          id: !isAPage(group)
            ? `keys:${setting.path}`
            : setting.scope
              ? `setting:${group.id}:${setting.scope}`
              : `setting:${group.id}`,
          kind: 'setting',
          // Which project's brief: a list across scopes says which per row, or
          // it is three rows nobody can tell apart.
          label: `${group.title} › ${settingLabel(setting)}`,
          mark: '◇',
        })
      }
    }
    return entries
  }

  /**
   * What is happening, per task and per project, out of what the window has
   * already looked at.
   *
   * Derived on every look, like everything else here: what an agent is doing
   * changes while you type, and a store of it would be wrong the moment one of
   * them did anything. Nothing in it reaches the disk — the panes are status's
   * last poll, the work is a fold over the journal already in memory, the
   * checks are the last look and never a new one, and the notes are the
   * memory Tade holds open.
   */
  private happening(): {
    tasks: Map<string, string>
    projects: Map<string, string>
  } {
    const live = this.wire.live
    const panes = this.wire.state.panes
    const known = projects(this.wire.state)
    // Read once per project rather than once per pane: a note that applies
    // everywhere comes back under every project it is asked for.
    const mine = new Map<string, { text: string; summary?: string }[]>()
    const theirs = new Map<string, { text: string; summary?: string }[]>()
    for (const project of known) {
      const notes = live?.notes(project) ?? []
      theirs.set(
        project,
        notes.filter((note) => !note.scope?.includes('/')),
      )
      for (const note of notes) {
        if (!note.scope?.includes('/')) continue
        mine.set(note.scope, [...(mine.get(note.scope) ?? []), note])
      }
    }
    const tasks = new Map<string, string>()
    for (const pane of panes) {
      const seen = live?.seenActions(pane.task) ?? null
      tasks.set(
        pane.task,
        happeningOn(pane, {
          doing: doing(pane),
          work: live?.workOn(pane.task) ?? null,
          checks: seen
            ? {
                rollup: seen.rollup,
                commit: seen.commit,
                failing: seen.checks.filter((one) => one.state === 'failed').map((one) => one.id),
              }
            : null,
          notes: mine.get(pane.task) ?? [],
        }),
      )
    }
    const byProject = new Map<string, string>()
    for (const project of known) {
      byProject.set(project, happeningIn(project, { panes, notes: theirs.get(project) ?? [] }))
    }
    return { tasks, projects: byProject }
  }

  /** Every place an agent works, and every project, for search to look in: each once. */
  private roots(): SearchRoot[] {
    const roots: SearchRoot[] = Object.entries(this.wire.opts.config.projects).map(
      ([name, project]) => ({
        path: expandHome(project.root),
        label: name,
        task: null,
      }),
    )
    for (const pane of this.wire.state.panes) {
      const worktree = this.wire.live?.worktreeOf(pane.task)
      if (worktree)
        roots.push({ path: worktree, label: `${pane.project} › ${pane.name}`, task: pane.task })
    }
    // In a shared checkout every agent's worktree *is* the project's root, so
    // ten agents had it listed, grepped and every file in it matched eleven
    // times a keystroke. The first name a folder came under is the one it
    // keeps, and the projects come first. By the path made absolute and
    // normal, not a look at the disk: status names a shared checkout with the
    // very string the config does.
    const seen = new Set<string>()
    return roots.filter((root) => {
      const at = resolve(root.path)
      return !seen.has(at) && seen.add(at) !== undefined
    })
  }
}

/** What is happening about something, where there is anything to say. */
function about(said: string | undefined): { about?: string } {
  return said ? { about: said } : {}
}

/**
 * What a path is, as the disk answers.
 *
 * Never throws: every way a path can fail to be a readable file is one of
 * these five answers, and `unknown` — a look that could not say — is a
 * different thing from `missing` and is said as one.
 */
async function look(path: string): Promise<PathLook> {
  try {
    const found = await stat(path)
    if (found.isDirectory()) return 'folder'
    // Being there is not being readable, and `stat` answers about a file whose
    // mode says no.
    await access(path, constants.R_OK)
    return 'file'
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code
    if (code === 'ENOENT' || code === 'ENOTDIR') return 'missing'
    if (code === 'EACCES' || code === 'EPERM') return 'unreadable'
    return 'unknown'
  }
}

/** One event as the panel says it: what it was in a word, when, and its words. */
function saidEvent(event: WorkOut): SaidView['events'][number] {
  const at = event.at ? event.at.slice(0, 16).replace('T', ' ') : null
  const words = (text: { words: string; more: number } | null | undefined) =>
    text ? (text.more > 0 ? `${text.words}…` : text.words) : ''
  switch (event.kind) {
    case 'sent':
      return { as: 'told', at, text: words(event.text) }
    case 'reply':
      return { as: 'said', at, text: words(event.text) }
    case 'thought':
      return { as: 'thought', at, text: words(event.text) }
    case 'call':
      return { as: 'ran', at, text: event.brief ? `${event.tool}: ${event.brief}` : event.tool }
    case 'result':
      // What a command printed is never shown here either: that it answered, and whether it worked.
      return {
        as: 'got back',
        at,
        text: event.ok === false ? 'it failed' : event.ok === true ? 'it worked' : 'an answer',
      }
    case 'question':
      return { as: 'asked', at, text: event.asks.map((one) => words(one.ask)).join('\n') }
    case 'answered':
      return {
        as: 'answered',
        at,
        text: event.answers.map((one) => words(one.answer)).join('\n') || words(event.text),
      }
    case 'turn':
      return { as: 'turn', at, text: event.state }
    default:
      return { as: event.kind, at, text: '' }
  }
}
