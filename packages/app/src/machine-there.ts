import type { ConnectSource, InboxState, SourceState } from '@tade/core'
import {
  CONNECT_SOURCES,
  CONNECT_TITLES,
  compareVersions,
  INBOX_STATES,
  printable,
  printableLines,
  SOURCE_STATES,
} from '@tade/core/pure'
import type { Held } from '@tade/remotes-core'
import type { ConnectAnswer, EvaluationsAnswer, MachineAnswer, RecordsAnswer } from '@tade/web'
import {
  type CardsThere,
  type ConnectThere,
  cardsOf,
  connectOf,
  heldSaid,
  type LookHeld,
  type RecordsThere,
  recordsOf,
} from './machine-looks.ts'
import {
  listIn,
  type Machine,
  machineOf,
  numberIn,
  objectIn,
  saidIn,
  stringIn,
  text,
} from './machines.ts'

// Everything else another machine says about itself and its work, beside its
// projects and agents (`machines.ts`): what its judge flagged and what came of
// each, the requests handed to it and its doors, its plan windows, its own
// warnings, its check runs, the documents its work produced — out of the
// projection the link holds — and what it says it is when asked as an owner
// (`/api/machine`, `wire/remote-machine.ts`): its version, its public name's
// health, its problems, its schedules and watches with their last looks.
//
// **Everything here was written on another machine**, so it is read for its
// shape, bounded, and every string a person reads is reduced to text first —
// through `machines.ts`' readers, which are the only way anything here reads a
// projection. Every moment is moved into this machine's clock by the skew the
// projection was told with, so an age drawn from one is an age here.
//
// **A machine that stopped answering keeps what it last said**: the held
// projection and the last answer are both kept, with when (`asOf`, `about.at`),
// so a page drawn while its link is down says *as of 14:02* and never *none*.
//
// Pure: what was held, in; the fields `Machine.detail` draws, out.

/** One finding its judge raised, and what came of it there. */
export interface FindingThere {
  key: string
  /** The question's own id, out of that machine's rubric. */
  question: string
  project: string
  tasks: readonly string[]
  /** When it was raised, in this machine's clock. */
  at: number | null
  /** The judge's probability: ordered by, never a verdict. */
  probability: number
  file: string
  stillThere: boolean
  /** Which way its agent answered, where it accounted for it: never the agent's sentence, which does not cross (`snapshot.ts`). */
  account: { did: 'fixed' | 'not real' } | null
  /** What somebody there decided about it. */
  verdict: 'confirmed' | 'false positive' | null
}

/** One question's findings that have a verdict there, counted: they never cross as rows. */
export interface SettledThere {
  question: string
  confirmed: number
  falsePositive: number
}

/** One request handed to that machine from outside, and where it stands there. */
export interface RequestThere {
  item: string
  source: string
  project: string
  state: InboxState
  /** That machine's own clause for why it stands there. */
  because: string
  /** What the request called itself, and who filed it: somebody else's words, as text. */
  title: string | null
  who: string | null
  at: number | null
  tasks: readonly string[]
  /** What its source calls it, which is what a person looks it up by there. */
  externalId: string
  /** Its source's own page for it, as text and only where it is `https`; null for none. */
  url: string | null
  /** The dotted path of that machine's grant that let it in; null where none did. */
  grant: string | null
  /** The published workflow it was stamped from there, and which version. */
  stamp: { name: string; version: number } | null
  /** The newest revision of it seen there, and whether that moved since its work was made. */
  revision: string
  moved: boolean
  /** The watch it came through there. */
  watch: string
  /** How many times carrying it out failed there, out of how many it tries. */
  attempts: number
  tries: number
  /** What became of each task it made there: still parked, started, finished, or held and why. */
  work: readonly {
    task: string
    parked: boolean
    started: boolean
    finished: boolean
    held: string | null
  }[]
  /**
   * The request itself, as that machine sent it — a stranger's words, as text
   * a line at a time, its line breaks kept — and whether it sent all of it.
   * Null where it sent none, with its own clause for why in `materialSays`.
   */
  material: { words: string; more: boolean } | null
  materialSays: string | null
  /** What approving it would start there, as that machine worked it out; null where it did not. */
  would: WouldThere | null
}

/** What approving a request would start on that machine, in its words. */
export interface WouldThere {
  starts: readonly {
    task: string
    workspace: string
    done: string
    produces: string | null
    after: readonly { task: string; why: string }[]
    parked: boolean
  }[]
  grant: readonly string[]
  limits: readonly string[]
  problems: readonly string[]
  warnings: readonly string[]
}

/** One door outside work comes through there, and how it stands. */
export interface DoorThere {
  source: string
  state: SourceState
  because: string
  lookedAt: number | null
  found: number
  fresh: number
}

/** One sign-in's plan there, and how much of each window it has used. */
export interface PlanThere {
  id: string
  harness: string
  account: string | null
  pays: 'plan' | 'per-token'
  /** How much of each window is used, 0 to 100, as the service said (`PlanWindow.used`). */
  windows: readonly { label: string; used: number; resetsAt: number | null }[]
  at: number | null
  /** Why there is nothing to show, in that machine's words. */
  cannotTell: string | null
  /** Whose subscription it is (`PlanRow.identity`): the same mark as a plan here signed in as the same. */
  identity: string | null
}

/** How one check has gone in one tree of a project there: its newest answer and its streak. */
export interface CheckThere {
  project: string
  /** The task whose worktree it ran in, or null for the project's own checkout. */
  task: string | null
  check: string
  required: boolean
  /** Its newest run that said anything, and since when it has said it. Null where none did. */
  streak: { state: 'pass' | 'fail'; since: number | null; runs: number } | null
  /** Its newest run of all, a skipped one included. */
  last: { state: 'pass' | 'fail' | 'other'; at: number | null } | null
  /** Who asked for the newest run there. */
  by: string | null
}

/** A document a task there says it produces, and whether it is written yet. */
export interface ProducedThere {
  task: string
  project: string
  name: string
  written: boolean
}

/** A schedule there, and what its last looks found. */
export interface ScheduleThere {
  id: string
  name: string
  project: string
  kind: 'agent' | 'ask' | 'watch'
  when: string
  paused: boolean
  next: number | null
  watch: {
    id: string
    looks: readonly {
      at: number | null
      found: number
      fresh: number
      problem: string | null
      said: string | null
      on: string | null
    }[]
    found: readonly { at: number | null; key: string; title: string | null; task: string | null }[]
  } | null
}

/** A document that machine's journal says its work produced, by its file's name. */
export interface DocumentThere {
  task: string
  project: string
  name: string
  state: 'written' | 'missing' | 'deleted' | 'gone'
  at: number | null
  bytes: number | null
  triaged: boolean
}

/** What it said it is, asked as its owner, and when. */
export interface MachineAbout {
  /** When it answered, in this machine's clock. */
  at: number
  /** How long the ask took there and back, in milliseconds. */
  roundTrip: number | null
  version: string
  newer: string | null
  /** The commit its checkout started on (`MachineAnswer.checkout`); null for an install or an older Tade. */
  commit: string | null
  public: { name: string; up: boolean; health: readonly { said: string; loud: boolean }[] } | null
  /** Whether its away view listens, and its devices paired and connected; absent from an older Tade. */
  away?: { on: boolean; paired: number; connected: number }
  problems: readonly { from: string; at: number | null; said: string }[]
  schedules: readonly ScheduleThere[]
  documents: readonly DocumentThere[]
}

/** What the link's owner asks hold for one remote: its last answer, and why there is none. */
export interface AboutHeld {
  answer: MachineAnswer | null
  /** When it came, in this machine's clock. */
  at: number | null
  roundTrip: number | null
  /** Why it could not be asked, or did not answer: Tade's words, or that machine's as text. */
  said: string | null
  /** Its public name's records, asked while Settings › Remotes is open here (`machine-looks.ts`). */
  records?: LookHeld<RecordsAnswer> | null
  /** Its scorecards, asked while /evals is open here on a grouping. */
  cards?: LookHeld<EvaluationsAnswer> | null
  /** Connecting each source there, asked with the records while Settings › Remotes is open here. */
  connects?: Partial<Record<ConnectSource, LookHeld<ConnectAnswer> | null>>
}

/** Connecting one source there: when it last said, why there is nothing, whether it is being asked. */
export interface ConnectShown {
  source: ConnectSource
  title: string
  seen: ConnectThere | null
  said: string | null
  looking: boolean
}

export interface MachineDetail {
  /** The findings it sent as rows: since 2026-11-28 only those with no verdict yet. */
  findings: readonly FindingThere[]
  /** The ones with a verdict, counted per question: none where it is an older Tade, which sends them as rows. */
  settled: readonly SettledThere[]
  /** Findings it holds and neither sent nor counted. */
  findingsMore: number
  requests: readonly RequestThere[]
  doors: readonly DoorThere[]
  plans: readonly PlanThere[]
  /** Status's own warnings there, with what is path-shaped already taken out. */
  warnings: readonly string[]
  checks: readonly CheckThere[]
  produced: readonly ProducedThere[]
  about: MachineAbout | null
  aboutSaid: string | null
  /**
   * Its schedules, where it sends them on their own — a linked server's, by
   * `look` — rather than in what it says it is (`about`). Read through
   * `schedulesOf`, never either alone.
   */
  schedules?: readonly ScheduleThere[]
  /** Its public name's records when it last looked, why there are none, and whether it is looking now. */
  records: RecordsThere | null
  recordsSaid: string | null
  recordsLooking: boolean
  /** Its scorecards when it last said, and why there are none. */
  cards: CardsThere | null
  cardsSaid: string | null
  /** Connecting each source there, one a source, in the order the pages are. */
  connects: readonly ConnectShown[]
}

/** A machine's schedules, wherever it sent them. */
export function schedulesOf(
  detail: Pick<MachineDetail, 'about' | 'schedules'>,
): readonly ScheduleThere[] {
  return detail.schedules ?? detail.about?.schedules ?? []
}

/** What one machine's judge raised, counted out of the rows it sent and the settled ones it counted. */
export interface FindingCounts {
  fired: number
  /** The ones with no verdict yet, which are rows. */
  open: readonly FindingThere[]
  confirmed: number
  falsePositive: number
  /** Per question, in question order. */
  questions: readonly {
    question: string
    fired: number
    confirmed: number
    falsePositive: number
  }[]
}

/** The counts the Judge tab and the remote status draw, from an older Tade's rows or a newer one's tally alike. */
export function findingCounts(detail: Pick<MachineDetail, 'findings' | 'settled'>): FindingCounts {
  const by = new Map<
    string,
    { question: string; fired: number; confirmed: number; falsePositive: number }
  >()
  const of = (question: string) => {
    const one = by.get(question) ?? { question, fired: 0, confirmed: 0, falsePositive: 0 }
    by.set(question, one)
    return one
  }
  for (const found of detail.findings) {
    const one = of(found.question)
    one.fired += 1
    if (found.verdict === 'confirmed') one.confirmed += 1
    if (found.verdict === 'false positive') one.falsePositive += 1
  }
  for (const counted of detail.settled) {
    const one = of(counted.question)
    one.fired += counted.confirmed + counted.falsePositive
    one.confirmed += counted.confirmed
    one.falsePositive += counted.falsePositive
  }
  const questions = [...by.values()].sort((a, b) =>
    a.question < b.question ? -1 : a.question > b.question ? 1 : 0,
  )
  const sum = (field: 'fired' | 'confirmed' | 'falsePositive') =>
    questions.reduce((total, one) => total + one[field], 0)
  return {
    fired: sum('fired'),
    open: detail.findings.filter((found) => found.verdict === null),
    confirmed: sum('confirmed'),
    falsePositive: sum('falsePositive'),
    questions,
  }
}

/** How long a name may be here; a sentence, a little longer. */
const NAME_MOST = 80
const SAID_MOST = 400

/** One remote, as what its link holds and what it said of itself say it is now. */
export function machineThere(held: Held, skew: number, about: AboutHeld | null): Machine {
  const machine = machineOf(held, skew)
  return { ...machine, detail: detailIn(held.projection, skew, about) }
}

/** Everything else a machine said, out of its projection and its answer. */
export function detailIn(
  projection: unknown,
  skew: number,
  about: AboutHeld | null,
): MachineDetail {
  const held = objectIn(projection)
  const at = (value: unknown) => momentIn(value, skew)
  const findings = held === null ? [] : findingsIn(held, at)
  const settled = held === null ? [] : settledIn(held)
  const counted = settled.reduce((sum, one) => sum + one.confirmed + one.falsePositive, 0)
  const omitted = numberIn(objectIn(objectIn(held?.pages)?.findings), 'omitted') ?? 0
  return {
    findings,
    settled,
    findingsMore: Math.max(0, omitted - counted),
    requests: held === null ? [] : requestsIn(held, at),
    doors: held === null ? [] : doorsIn(held, at),
    plans: held === null ? [] : plansIn(held, at),
    warnings: listOf(objectIn(held?.fresh)?.warnings, SAID_MOST).slice(0, 40),
    checks: held === null ? [] : checksIn(held, at),
    produced: held === null ? [] : producedIn(held),
    about: about?.answer ? aboutOf(about.answer, about.at ?? 0, about.roundTrip, skew) : null,
    aboutSaid:
      about?.said === undefined || about.said === null ? null : text(about.said, SAID_MOST),
    records: recordsOf(about?.records),
    recordsSaid: heldSaid(about?.records),
    recordsLooking: about?.records?.busy === true,
    cards: cardsOf(about?.cards),
    cardsSaid: heldSaid(about?.cards),
    connects: CONNECT_SOURCES.map((source) => {
      const one = about?.connects?.[source]
      return {
        source,
        title: CONNECT_TITLES[source],
        seen: connectOf(one),
        said: heldSaid(one),
        looking: one?.busy === true,
      }
    }),
  }
}

/** A moment it sent, in this machine's clock, or null where it is not one. */
function momentIn(value: unknown, skew: number): number | null {
  const at = typeof value === 'string' ? Date.parse(value) : Number.NaN
  return Number.isFinite(at) ? at + skew : null
}

/** The strings in a list, as text, bounded; nothing else that was in it. */
function listOf(value: unknown, most: number): string[] {
  if (!Array.isArray(value)) return []
  return value.flatMap((one) => {
    const said = text(one, most)
    return said === '' ? [] : [said]
  })
}

/** What it counted of its settled findings, per question; nothing that is not a count. */
function settledIn(projection: Record<string, unknown>): SettledThere[] {
  return listIn(projection.settled).flatMap((row) => {
    const question = text(row.question, NAME_MOST)
    const confirmed = numberIn(row, 'confirmed')
    const falsePositive = numberIn(row, 'falsePositive')
    if (question === '' || confirmed === null || falsePositive === null) return []
    // `numberIn` already refuses a negative or a non-finite one.
    return [
      { question, confirmed: Math.floor(confirmed), falsePositive: Math.floor(falsePositive) },
    ]
  })
}

function findingsIn(
  projection: Record<string, unknown>,
  at: (value: unknown) => number | null,
): FindingThere[] {
  return listIn(projection.findings).flatMap((row) => {
    const key = text(row.key, 200)
    const probability = numberIn(row, 'probability')
    if (key === '' || probability === null) return []
    const did = stringIn(objectIn(row.account), 'did')
    const was = stringIn(objectIn(row.verdict), 'was')
    return [
      {
        key,
        question: text(row.question, NAME_MOST),
        project: text(row.project, NAME_MOST),
        tasks: listOf(row.tasks, 200).slice(0, 20),
        at: at(row.at),
        probability: Math.min(1, probability),
        file: text(row.file, 400),
        stillThere: row.stillThere === true,
        account: did === 'fixed' || did === 'not real' ? { did } : null,
        verdict: was === 'confirmed' || was === 'false positive' ? was : null,
      },
    ]
  })
}

/** How much of a request's own words one page holds: the most that machine sends one (`budget.material`). */
const MATERIAL_MOST = 8_000

function requestsIn(
  projection: Record<string, unknown>,
  at: (value: unknown) => number | null,
): RequestThere[] {
  return listIn(projection.intake).flatMap((row) => {
    const item = text(row.item, 200)
    const state = INBOX_STATES.find((one) => one === row.state)
    if (item === '' || state === undefined) return []
    const stamp = objectIn(row.stamp)
    const named = text(stamp?.name, NAME_MOST)
    const version = numberIn(stamp, 'version')
    const url = text(row.url, 400)
    const says = text(row.materialSays, SAID_MOST)
    return [
      {
        item,
        source: text(row.source, NAME_MOST),
        project: text(row.project, NAME_MOST),
        state,
        because: text(row.because, SAID_MOST),
        title: saidIn(row.title, 200),
        who: saidIn(row.who, NAME_MOST),
        at: at(row.at),
        tasks: listOf(row.tasks, 200).slice(0, 20),
        externalId: text(row.externalId, 200),
        url: /^https:\/\//.test(url) ? url : null,
        grant: text(row.grant, 200) || null,
        stamp: named === '' || version === null ? null : { name: named, version },
        revision: text(row.revision, NAME_MOST),
        moved: row.moved === true,
        watch: text(row.watch, NAME_MOST),
        attempts: numberIn(row, 'attempts') ?? 0,
        tries: numberIn(row, 'tries') ?? 0,
        work: listIn(row.work)
          .slice(0, 20)
          .flatMap((one) => {
            const task = text(one.task, 200)
            if (task === '') return []
            const held = text(one.held, SAID_MOST)
            return [
              {
                task,
                parked: one.parked === true,
                started: one.started === true,
                finished: one.finished === true,
                held: held === '' ? null : held,
              },
            ]
          }),
        material: materialIn(row.material),
        materialSays: says === '' ? null : says,
        would: wouldIn(row.would),
      },
    ]
  })
}

/**
 * A request's own words as that machine sent them: text a line at a time, so
 * its paragraphs are kept and nothing a terminal would read as an instruction
 * is; bounded, and `more` where it or that machine cut it.
 */
function materialIn(value: unknown): { words: string; more: boolean } | null {
  const said = objectIn(value)
  const words = stringIn(said, 'words')
  if (words === null) return null
  const points = [...printableLines(words)]
  const cut = points.length > MATERIAL_MOST
  return {
    words: cut ? points.slice(0, MATERIAL_MOST).join('') : points.join(''),
    more: said?.more === true || cut,
  }
}

/** What approving it would start there, read for its shape, every word of it as text. */
function wouldIn(value: unknown): WouldThere | null {
  const would = objectIn(value)
  if (would === null) return null
  const said = (list: unknown) => listOf(list, SAID_MOST).slice(0, 20)
  return {
    starts: listIn(would.starts)
      .slice(0, 20)
      .flatMap((one) => {
        const task = text(one.task, 200)
        if (task === '') return []
        return [
          {
            task,
            workspace: one.workspace === 'worktree' ? 'worktree' : 'checkout',
            done: text(one.done, NAME_MOST),
            produces: text(one.produces, 200) || null,
            after: listIn(one.after)
              .slice(0, 20)
              .flatMap((wait) => {
                const on = text(wait.task, 200)
                return on === '' ? [] : [{ task: on, why: saidIn(wait.why, SAID_MOST) ?? '' }]
              }),
            parked: one.parked === true,
          },
        ]
      }),
    grant: said(would.grant),
    limits: said(would.limits),
    problems: said(would.problems),
    warnings: said(would.warnings),
  }
}

function doorsIn(
  projection: Record<string, unknown>,
  at: (value: unknown) => number | null,
): DoorThere[] {
  return listIn(projection.sources).flatMap((row) => {
    const source = text(row.source, NAME_MOST)
    const state = SOURCE_STATES.find((one) => one === row.state)
    if (source === '' || state === undefined) return []
    return [
      {
        source,
        state,
        because: text(row.because, SAID_MOST),
        lookedAt: at(row.lookedAt),
        found: numberIn(row, 'found') ?? 0,
        fresh: numberIn(row, 'fresh') ?? 0,
      },
    ]
  })
}

function plansIn(
  projection: Record<string, unknown>,
  at: (value: unknown) => number | null,
): PlanThere[] {
  return listIn(projection.plans).flatMap((row) => {
    const id = text(row.id, 200)
    if (id === '') return []
    const cannot = text(row.cannotTell, SAID_MOST)
    return [
      {
        id,
        harness: text(row.harness, NAME_MOST),
        account: saidIn(row.account, NAME_MOST),
        pays: row.pays === 'per-token' ? 'per-token' : 'plan',
        windows: listIn(row.windows)
          .slice(0, 8)
          .flatMap((one) => {
            const used = typeof one.used === 'number' && Number.isFinite(one.used) ? one.used : null
            const label = text(one.label, NAME_MOST)
            return used === null || label === ''
              ? []
              : [{ label, used: Math.min(100, Math.max(0, used)), resetsAt: at(one.resetsAt) }]
          }),
        at: at(row.at),
        cannotTell: cannot === '' ? null : cannot,
        identity: /^[0-9a-f]{16}$/.test(String(row.identity)) ? String(row.identity) : null,
      },
    ]
  })
}

/** Every check's newest answer in every tree of every open project there. */
function checksIn(
  projection: Record<string, unknown>,
  at: (value: unknown) => number | null,
): CheckThere[] {
  return listIn(projection.projects).flatMap((project) => {
    const name = text(project.name, NAME_MOST)
    if (name === '' || project.open === false) return []
    return listIn(project.checks).flatMap((tree) => {
      const task = typeof tree.task === 'string' ? text(tree.task, 200) : null
      return listIn(tree.checks).flatMap((track) => {
        const check = text(track.check, NAME_MOST)
        if (check === '') return []
        const runs = listIn(track.runs)
        const newest = runs.at(-1)
        const state = stringIn(newest, 'state')
        const streak = objectIn(track.streak)
        const said = stringIn(streak, 'state')
        return [
          {
            project: name,
            task,
            check,
            required: track.required === true,
            streak:
              said === 'pass' || said === 'fail'
                ? { state: said, since: at(streak?.since), runs: numberIn(streak, 'runs') ?? 0 }
                : null,
            last:
              newest === undefined
                ? null
                : {
                    state: state === 'pass' || state === 'fail' ? state : 'other',
                    at: at(newest.at),
                  },
            by: typeof track.by === 'string' ? text(track.by, 200) : null,
          },
        ]
      })
    })
  })
}

/** What each task there says it produces. */
function producedIn(projection: Record<string, unknown>): ProducedThere[] {
  return listIn(projection.tasks).flatMap((row) => {
    const produces = objectIn(row.produces)
    const task = text(row.id, 200)
    const name = text(produces?.name, 200)
    if (task === '' || name === '') return []
    return [
      { task, project: text(row.project, NAME_MOST), name, written: produces?.written === true },
    ]
  })
}

/** How another machine's Tade stands against this one's: behind it, or ahead. */
export interface Versus {
  /** Null where git here could not tell (`CommitOrder`), which is never drawn as either. */
  behind: boolean | null
  /** As it is said beside its version: `behind this Mac’s 0.2.4`. */
  said: string
  /**
   * Said of its checkout's commit rather than its version, where the two
   * versions are the same: a reload of every machine moves it
   * (`fleet-reload.ts`), never its own `tade host upgrade`, which follows its
   * upstream, and this machine's HEAD is often ahead of that.
   */
  commit?: true
}

/**
 * Another machine's Tade against this one's, by version, or null where they
 * are the same or either is not a version. A remote behind is the one to
 * upgrade (`tade host upgrade` there, which Settings › Remotes runs over the
 * link); one ahead says that this machine is the one behind, which its own
 * Updates check answers.
 */
export function versusHere(there: string, here: string, hereName: string): Versus | null {
  const version = /^\d+\.\d+(?:\.\d+)*(?:[-+][0-9A-Za-z.-]+)?$/
  if (!version.test(there) || !version.test(here)) return null
  const order = compareVersions(there, here)
  if (order === 0) return null
  return order < 0
    ? { behind: true, said: `behind ${hereName}’s ${here}` }
    : { behind: false, said: `ahead of ${hereName}’s ${here}` }
}

/**
 * Where a checkout there stands against HEAD here, as git here can place it:
 * `behind` where its commit is an ancestor of HEAD, `ahead` where HEAD is one
 * of its, and `apart` otherwise — diverged, or a commit this machine has not
 * got, which git cannot place without fetching and is not behind either way;
 * `cannot tell` where git here failed or timed out asking.
 */
export type CommitOrder = 'behind' | 'ahead' | 'apart' | 'cannot tell'

/**
 * A checkout there against this machine's HEAD, by commit, where its version
 * said nothing. Only one behind is moved by a reload (`fleet-reload.ts`), which
 * moves a checkout forward and never back, so only that one says a reload
 * moves it; ahead or apart are said as they stand. Null where they are the
 * same commit.
 */
export function versusByCommit(
  there: string,
  here: string,
  hereName: string,
  order: CommitOrder,
): Versus | null {
  if (there === here) return null
  const at = `at ${there.slice(0, 9)}`
  const head = `${hereName}’s ${here.slice(0, 9)}`
  if (order === 'behind') {
    return { behind: true, commit: true, said: `${at}, behind ${head}: a reload moves it` }
  }
  if (order === 'ahead') return { behind: false, commit: true, said: `${at}, ahead of ${head}` }
  if (order === 'cannot tell') {
    return { behind: null, commit: true, said: `${at}, against ${head}: cannot tell` }
  }
  return { behind: false, commit: true, said: `${at}, not behind ${head}` }
}

/** What it said it is, as text, in this machine's clock. */
export function aboutOf(
  answer: MachineAnswer,
  at: number,
  roundTrip: number | null,
  skew: number,
): MachineAbout {
  const when = (value: string | null) => momentIn(value, skew)
  const said = (value: string | null) => (value === null ? null : printable(value).trim() || null)
  return {
    at,
    roundTrip,
    version: printable(answer.version),
    newer: said(answer.newer),
    commit: answer.checkout?.commit ?? null,
    public:
      answer.public === null
        ? null
        : {
            name: printable(answer.public.name),
            up: answer.public.up,
            health: answer.public.health.map((one) => ({
              said: printable(one.said),
              loud: one.loud,
            })),
          },
    ...(answer.away === undefined ? {} : { away: answer.away }),
    problems: answer.problems.map((one) => ({
      from: one.from,
      at: when(one.at),
      said: printable(one.said),
    })),
    schedules: answer.schedules.map((one) => ({
      id: printable(one.id),
      name: printable(one.name),
      project: printable(one.project),
      kind: one.kind,
      when: printable(one.when),
      paused: one.paused,
      next: when(one.next),
      watch:
        one.watch === null
          ? null
          : {
              id: printable(one.watch.id),
              looks: one.watch.looks.map((look) => ({
                at: when(look.at),
                found: look.found,
                fresh: look.fresh,
                problem: said(look.problem),
                said: said(look.said),
                on: said(look.on),
              })),
              found: one.watch.found.map((found) => ({
                at: when(found.at),
                key: printable(found.key),
                title: said(found.title),
                task: said(found.task),
              })),
            },
    })),
    documents: answer.documents.map((one) => ({
      task: printable(one.task),
      project: printable(one.project),
      name: printable(one.name),
      state: one.state,
      at: when(one.at),
      bytes: one.bytes,
      triaged: one.triaged,
    })),
  }
}

/** What a watch's newest look there came to, in a few words; empty for a schedule that is not one. */
export function lookSaid(one: ScheduleThere, date: (at: number) => string): string {
  if (one.watch === null) return ''
  const look = one.watch.looks[0]
  if (look === undefined) return 'has not looked'
  if (look.problem !== null) return `! ${look.problem}`
  if (look.on !== null) return `on ${look.on}`
  const found =
    look.fresh > 0 ? `${look.fresh} new` : look.found === 0 ? 'found nothing' : 'nothing new'
  return look.at === null ? found : `${found} ${date(look.at)}`
}
