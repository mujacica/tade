import type { CheckRun } from '@tade/checks-core'
import {
  type Access,
  type AppRepository,
  type CommitMark,
  type FilePatch,
  type Forge,
  type ForgeCapabilities,
  ForgeError,
  type ForgeTrouble,
  hostOf,
  type Note,
  type NoteReceipt,
  type OpenRequest,
  type Page,
  type Patch,
  REMARKS_MOST,
  type RemarkPage,
  type RemarkQuery,
  type RemotePlace,
  type Review,
  type ReviewDetail,
  type ReviewQuery,
  type ReviewRef,
  type Rights,
  type Ticket,
  type TicketAnswer,
  type TicketAnswered,
  type TicketDetail,
  type TicketPage,
  type TicketQuery,
  type TicketRef,
  type TicketRemark,
} from '@tade/forges-core'

// A forge that answers from a table.
//
// It is what every test uses, what makes the loop demoable with no account at
// all, and the second implementation the port needs to stay honest. Nothing
// here reaches anything: writes change the table, so a test can ask what
// Tade would have done to somebody's repository without doing it.

/** One review the table holds, as much of it as a test cares to say. */
export type ScriptedReview = Partial<ReviewDetail> & { ref: ReviewRef }

/**
 * One ticket the table holds. `labelled` says who applied which label, which
 * is the half nothing can be read off a label list — and left out, the table's
 * answer is that nobody can be named for any of them, which is the case a
 * caller deciding on a labeller has to handle.
 */
export type ScriptedTicket = Partial<TicketDetail> & { ref: TicketRef }

/** Something the forge was asked to change, kept so a test can ask what Tade did. */
export type Wrote =
  | { kind: 'opened'; request: OpenRequest }
  | { kind: 'said'; ref: ReviewRef; body: string; thread?: string }
  /** A review's description changed (`Forge.describe`), as it reads after. */
  | { kind: 'described'; ref: ReviewRef; body: string }
  /** A picture kept (`Forge.attach`), and where. */
  | { kind: 'attached'; repo: string; name: string; type: string; bytes: number; url: string }
  | { kind: 'marked'; ref: ReviewRef; what: Record<string, unknown> }
  | { kind: 'merged'; ref: ReviewRef; how: string }
  /** A mark on a commit (`Forge.markCommit`). */
  | { kind: 'marked commit'; repo: string; commit: string; mark: CommitMark }
  /** A person's approval, at the commit they read (`Forge.approve`). */
  | { kind: 'approved'; ref: ReviewRef; head: string }
  /** One conversation settled (`Forge.resolve`). */
  | { kind: 'resolved'; ref: ReviewRef; thread: string }
  /** One of Tade's own sentences on a ticket, as the app (`Forge.answer`). */
  | { kind: 'answered'; ref: TicketRef; by: string; body: string; mark: string }
  | {
      kind: 'noted'
      ref: ReviewRef
      /** The commit the notes were written against, as the caller said. */
      on: string
      notes: readonly Note[]
      body: string | undefined
    }

export interface ScriptedForgeOptions {
  /** Who we are here; null for nobody signed in. */
  me?: string | null
  /**
   * The app's own account, which answers on a ticket where nobody is signed
   * in (`Forge.answer`): a server's. Unsaid, there is no app, and an answer
   * is `auth`. Not `app`, which every forge is made with as `ForgeOptions.app`.
   */
  appAccount?: string
  /**
   * What an app made here was given to read, with what git fetches it by:
   * `appRepositories` and `appFetch` answer from it. Unsaid, a table makes no
   * apps. Goes with `capabilities: { apps: true }`.
   */
  granted?: {
    repositories: readonly AppRepository[]
    secret: string
    complete?: boolean
  }
  can?: 'read' | 'write'
  /** What is wrong with everything it is asked, when something is. */
  trouble?: ForgeTrouble | null
  /** When a rate limit lifts, as a moment. */
  retryAt?: number
  reviews?: readonly ScriptedReview[]
  tickets?: readonly ScriptedTicket[]
  /** Comments written on its tickets and reviews, as `ticketRemarks` lists them. */
  remarks?: readonly TicketRemark[]
  /** What ran on a review's head, by `<repo>#<number>`. */
  checks?: Readonly<Record<string, readonly CheckRun[]>>
  /**
   * What ran on a commit, by `<repo>@<commit>` — a branch nobody opened
   * anything for included, which is what watching CI on `main` reads.
   */
  commits?: Readonly<Record<string, readonly CheckRun[]>>
  /** The tail of a check's log, by `<repo>@<commit>:<check>`. */
  logs?: Readonly<Record<string, string>>
  /**
   * The patch of a review, by `<repo>#<number>`. A review the table says
   * nothing about has an empty patch rather than a missing one — a branch
   * whose commits are all on the base already is an ordinary thing to open.
   */
  patches?: Readonly<Record<string, readonly FilePatch[]>>
  /**
   * Notes the forge will not take, by `<path>:<line>` — `src/a.ts:12`, or
   * `src/a.ts:file` for a note about a whole file. What a line that has moved
   * under the patch looks like, so a partial failure can be exercised.
   */
  refuses?: Readonly<Record<string, string>>
  hosts?: readonly string[]
  /**
   * What people may do in a repository, by `<repo>:<account>`: anybody it
   * does not name may do `none` there. A value of `cannot tell` is the forge
   * not answering for them.
   */
  rights?: Readonly<Record<string, 'admin' | 'write' | 'read' | 'none' | 'cannot tell'>>
  /**
   * Which repositories are private and which public, by `owner/name`: one it
   * does not name is one it cannot say about (`isPrivate` answers null).
   */
  visibility?: Readonly<Record<string, 'private' | 'public'>>
  /** Repositories this sign-in cannot see, for the `no access` answer. */
  unseen?: readonly string[]
  /**
   * Whether it publishes a review's head as a ref of its own. Off, so the
   * default table is the other kind of forge — one a review can only be checked
   * out from its own head branch — which is the half nothing else would cover.
   */
  headRefs?: boolean
  capabilities?: Partial<ForgeCapabilities>
  now?: () => number
}

export type ScriptedForge = Forge & {
  /** Everything it was asked to change, in order. */
  readonly wrote: readonly Wrote[]
}

export function makeScriptedForge(options: ScriptedForgeOptions = {}): ScriptedForge {
  const now = options.now ?? Date.now
  const me = options.me === undefined ? 'you' : options.me
  const hosts = options.hosts ?? ['scripted.test']
  const wrote: Wrote[] = []
  /** What each review's description says, by `<repo>#<number>`. */
  const bodies = new Map<string, string>()
  const table: ReviewDetail[] = (options.reviews ?? []).map((one) => full(one, me))
  const filed: TicketDetail[] = (options.tickets ?? []).map((one) => wholeTicket(one, me))
  const capabilities: ForgeCapabilities = {
    assigned: true,
    checks: true,
    commitChecks: true,
    checkLogs: true,
    threads: true,
    remarks: true,
    drafts: true,
    rules: true,
    mergeQueue: false,
    stacks: false,
    write: true,
    approve: true,
    since: true,
    pictures: true,
    // A table has one sign-in and no URLs to read one out of. Declaring it
    // false is the answer the port wants: `placeOf` then never names an
    // account, and nothing above has to wonder.
    accounts: false,
    tickets: true,
    patches: true,
    notes: true,
    // A table makes no apps: the four methods say so, and a forge made with
    // one asks everything as the table's one sign-in.
    apps: false,
    costPerPoll: 1,
    ...options.capabilities,
  }

  const complain = (): void => {
    if (!options.trouble) return
    throw new ForgeError(options.trouble, `the scripted forge is ${options.trouble}`, {
      ...(options.trouble === 'rate' ? { retryAt: options.retryAt ?? now() + 60_000 } : {}),
    })
  }
  const writable = (): void => {
    complain()
    if (!capabilities.write || (options.can ?? 'write') === 'read') {
      throw new ForgeError('refused', 'this account may only read here')
    }
  }
  const found = (ref: ReviewRef): ReviewDetail => {
    complain()
    const one = table.find(
      (review) => review.ref.repo === ref.repo && review.ref.number === ref.number,
    )
    if (!one) throw new ForgeError('missing', `there is no review ${ref.repo}#${ref.number}`)
    return one
  }

  /** Where a remote goes. A table has one sign-in, so it never names an account. */
  function placeOf(remote: string): RemotePlace | null {
    const where = hostOf(remote)
    return where !== null && hosts.includes(where) ? { host: where, account: null } : null
  }

  return {
    id: 'scripted',
    capabilities,
    words: { one: 'review', many: 'reviews', short: 'review', number: (n) => `#${n}` },
    get wrote() {
      return wrote
    },
    serves(remote) {
      return placeOf(remote) !== null
    },
    placeOf,
    async whoami() {
      if (options.trouble === 'auth' || me === null) {
        return { problem: 'nobody is signed in to the scripted forge' }
      }
      return { login: me, can: options.can ?? 'write' }
    },
    async rights(repo, account): Promise<Rights> {
      if (options.trouble)
        return { kind: 'cannot tell', said: `the scripted forge is ${options.trouble}` }
      if (!/^[A-Za-z0-9][A-Za-z0-9-]{0,38}$/.test(account))
        return { kind: 'cannot tell', said: `${JSON.stringify(account)} is nobody the table names` }
      const said = options.rights?.[`${repo}:${account}`] ?? 'none'
      return said === 'cannot tell'
        ? { kind: 'cannot tell', said: `the table does not answer for ${account} on ${repo}` }
        : { kind: 'known', can: said }
    },
    async access(repo): Promise<Access> {
      if (options.trouble === 'auth' || me === null) {
        return { kind: 'not signed in', account: null, said: 'nobody is signed in' }
      }
      if (options.trouble) return { kind: 'cannot tell', said: `the table says ${options.trouble}` }
      // Whatever the table has been told about is visible; anything else is a
      // repository this sign-in cannot see, which is what a test wants to say.
      const known =
        options.unseen === undefined ? true : !options.unseen.some((one) => one === repo)
      return known
        ? { kind: 'signed in', account: me, can: options.can ?? 'write' }
        : { kind: 'no access', account: me, said: `${repo} is not shown to ${me}` }
    },
    async isPrivate(repo) {
      if (options.trouble) return null
      const said = options.visibility?.[repo]
      return said === undefined ? null : said === 'private'
    },
    async reviews(query: ReviewQuery): Promise<Page<Review>> {
      complain()
      let items = table.filter((review) => wanted(review, query))
      if (query.cursor) {
        const from = items.findIndex((review) => review.url === query.cursor)
        items = from < 0 ? items : items.slice(from + 1)
      }
      const limit = query.limit ?? items.length
      const page = items.slice(0, limit)
      return {
        items: page.map(plain),
        cursor: items.length > limit ? (page.at(-1)?.url ?? null) : null,
        more: items.length > limit,
      }
    },
    async review(ref) {
      const one = found(ref)
      return capabilities.remarks ? one : { ...one, remarks: null }
    },
    async reviewOf(repo, branch) {
      complain()
      const one = table.find((review) => review.ref.repo === repo && review.head.branch === branch)
      return one ? plain(one) : null
    },
    headRef(ref) {
      return options.headRefs ? `refs/pull/${ref.number}/head` : null
    },
    async checks(ref) {
      if (!capabilities.checks) {
        throw new ForgeError('unsupported', 'this forge does not report checks')
      }
      const one = found(ref)
      return (
        options.checks?.[`${ref.repo}#${ref.number}`] ??
        options.commits?.[`${ref.repo}@${one.head.sha}`] ??
        one.checksRan
      )
    },
    async checksOn(repo, commit) {
      if (!capabilities.commitChecks) {
        throw new ForgeError('unsupported', 'this forge cannot say what ran on a commit')
      }
      complain()
      // Nothing in the table for a commit is nothing having run on it, never
      // `missing`: on a branch that is the ordinary answer for the first
      // minute after every push.
      return options.commits?.[`${repo}@${commit}`] ?? []
    },
    async checkLog(ref, check, lines) {
      if (!capabilities.checkLogs) {
        throw new ForgeError('unsupported', 'this forge cannot hand back a check log')
      }
      return this.checkLogOn(ref.repo, found(ref).head.sha, check, lines)
    },
    async checkLogOn(repo, commit, check, lines) {
      if (!capabilities.checkLogs) {
        throw new ForgeError('unsupported', 'this forge cannot hand back a check log')
      }
      complain()
      const text = options.logs?.[`${repo}@${commit}:${check}`]
      if (text === undefined) {
        throw new ForgeError('missing', `${check} did not run on ${repo}@${commit}`)
      }
      return text.split('\n').slice(-lines).join('\n')
    },
    async open(request) {
      writable()
      const already = table.find(
        (review) => review.ref.repo === request.repo && review.head.branch === request.head,
      )
      if (already) return plain(already)
      const number = Math.max(0, ...table.map((review) => review.ref.number)) + 1
      const made = full(
        {
          ref: { repo: request.repo, number, host: hosts[0] ?? 'scripted.test' },
          title: request.title,
          state: request.draft ? 'draft' : 'open',
          author: me ?? 'you',
          mine: true,
          head: { branch: request.head, sha: 'head' },
          base: { branch: request.base, sha: null },
          url: `https://${hosts[0] ?? 'scripted.test'}/${request.repo}/pull/${number}`,
          task: taskIn(request.body),
        },
        me,
      )
      table.push(made)
      bodies.set(`${request.repo}#${number}`, request.body)
      wrote.push({ kind: 'opened', request })
      return plain(made)
    },
    async describe(ref, change) {
      writable()
      found(ref)
      const key = `${ref.repo}#${ref.number}`
      const now = bodies.get(key) ?? ''
      const next = change(now)
      if (next === now) return
      bodies.set(key, next)
      wrote.push({ kind: 'described', ref, body: next })
    },
    async attach(repo, picture) {
      if (!capabilities.pictures) {
        throw new ForgeError('unsupported', 'the scripted forge was told it keeps no pictures')
      }
      writable()
      const { name, type, bytes } = picture
      if (bytes.length === 0) throw new ForgeError('refused', `${name} is empty`)
      const url = `https://${hosts[0] ?? 'scripted.test'}/pictures/${wrote.length + 1}/${name}`
      wrote.push({ kind: 'attached', repo, name, type, bytes: bytes.length, url })
      return url
    },
    async markCommit(repo, commit, mark) {
      writable()
      wrote.push({ kind: 'marked commit', repo, commit, mark })
    },
    async say(ref, what) {
      writable()
      const one = found(ref)
      if (!what.body.trim()) throw new ForgeError('refused', 'there is nothing to say')
      if (what.thread === undefined) {
        const was = one.remarks ?? { newest: [], older: false }
        const remark = {
          id: `said-${wrote.length + 1}`,
          by: me ?? '',
          bot: false,
          at: new Date(now()).toISOString(),
          body: what.body,
        }
        const all = [...was.newest, remark]
        one.remarks = {
          newest: all.slice(-REMARKS_MOST),
          older: was.older || all.length > REMARKS_MOST,
        }
      }
      wrote.push({
        kind: 'said',
        ref,
        body: what.body,
        ...(what.thread === undefined ? {} : { thread: what.thread }),
      })
    },
    async patch(ref, limit): Promise<Patch> {
      if (!capabilities.patches) {
        throw new ForgeError('unsupported', 'the scripted forge was told it hands over no patch')
      }
      const one = found(ref)
      const all = options.patches?.[`${ref.repo}#${ref.number}`] ?? []
      const want = limit?.files !== undefined && limit.files > 0 ? limit.files : all.length
      return {
        head: one.head.sha,
        base: one.base.sha,
        files: all.slice(0, want),
        more: all.length > want,
      }
    },

    async note(ref, what): Promise<readonly NoteReceipt[]> {
      if (!capabilities.notes) {
        throw new ForgeError('unsupported', 'the scripted forge was told it cannot anchor a note')
      }
      writable()
      found(ref)
      if (!what.on.trim()) throw new ForgeError('refused', 'say which commit the notes are of')
      const receipts = what.notes.map((note): NoteReceipt => {
        const refused = options.refuses?.[`${note.path}:${note.line ?? 'file'}`]
        return refused === undefined
          ? { path: note.path, line: note.line, posted: true }
          : { path: note.path, line: note.line, posted: false, said: refused }
      })
      wrote.push({
        kind: 'noted',
        ref,
        on: what.on,
        // Only what actually went up, so a test asking what Tade put in
        // somebody's repository reads the same thing the receipts say.
        notes: what.notes.filter((_, at) => receipts[at]?.posted),
        body: what.body,
      })
      return receipts
    },

    async mark(ref, what) {
      writable()
      const one = found(ref)
      if (what.ready) one.state = 'open'
      if (what.draft) one.state = 'draft'
      wrote.push({ kind: 'marked', ref, what: { ...what } })
    },
    async merge(ref, how, head) {
      writable()
      if (how === 'queue' && !capabilities.mergeQueue) {
        throw new ForgeError('unsupported', 'this forge has no merge queue')
      }
      const one = found(ref)
      if (head !== undefined && one.head.sha !== head) {
        throw new ForgeError('refused', 'its head moved: what would be merged is not what was read')
      }
      one.state = 'merged'
      wrote.push({ kind: 'merged', ref, how })
    },
    async approve(ref, head) {
      writable()
      if (!capabilities.approve) throw new ForgeError('unsupported', 'this forge approves nothing')
      const one = found(ref)
      if (one.head.sha !== head) {
        throw new ForgeError(
          'refused',
          'its head moved: what would be approved is not what was read',
        )
      }
      one.decision = 'approved'
      wrote.push({ kind: 'approved', ref, head })
    },
    async resolve(ref, thread) {
      writable()
      const one = found(ref)
      const at = one.threads.findIndex((each) => each.id === thread)
      if (at < 0) throw new ForgeError('missing', `there is no conversation ${thread} on it`)
      one.threads = one.threads.map((each, n) => (n === at ? { ...each, resolved: true } : each))
      wrote.push({ kind: 'resolved', ref, thread })
    },
    async tickets(query: TicketQuery): Promise<TicketPage> {
      complain()
      if (!capabilities.tickets) {
        throw new ForgeError('unsupported', 'the scripted forge was told it has no tickets')
      }
      const matching = filed
        .filter((one) => {
          if (one.ref.repo !== query.repo) return false
          const state = query.state ?? 'open'
          if (state !== 'any' && one.state !== state) return false
          if (query.labels?.some((label) => !one.labels.includes(label))) return false
          if (query.since && Date.parse(one.updatedAt) < Date.parse(query.since)) return false
          return true
        })
        // Newest movement first, like every other implementation: a table that
        // answered in the order a test happened to write its rows would let a
        // caller depend on an order the port does not promise, and then the
        // real forge would be the one that looked broken.
        .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))
      const limit = Math.max(1, query.limit ?? 30)
      const from = Number(query.cursor ?? '0')
      const page = matching.slice(from, from + limit)
      const end = from + page.length
      return {
        // Who applied a label is not in a list, the way it is not on GitHub: it
        // costs a second ask there, and a table that handed it over free would
        // let a caller forget to make one.
        items: page.map((one) => asListed(one)),
        cursor: end < matching.length ? String(end) : null,
        more: end < matching.length,
        // A table has no validator, and a forge with none must never say
        // `unchanged` — the one answer that would make a caller forget
        // everything the last look found.
        unchanged: false,
        validator: null,
      }
    },

    async ticket(ref: TicketRef): Promise<TicketDetail> {
      complain()
      if (!capabilities.tickets) {
        throw new ForgeError('unsupported', 'the scripted forge was told it has no tickets')
      }
      const one = filed.find(
        (ticket) => ticket.ref.repo === ref.repo && ticket.ref.number === ref.number,
      )
      if (!one) throw new ForgeError('missing', `there is no ticket ${ref.repo}#${ref.number}`)
      return one
    },

    async ticketRemarks(query: RemarkQuery): Promise<RemarkPage> {
      complain()
      if (!capabilities.tickets) {
        throw new ForgeError('unsupported', 'the scripted forge was told it has no tickets')
      }
      const matching = (options.remarks ?? [])
        .filter(
          (one) =>
            one.on.repo === query.repo &&
            (!query.since || Date.parse(one.updatedAt) >= Date.parse(query.since)),
        )
        .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))
      const limit = Math.max(1, query.limit ?? 30)
      return {
        items: matching.slice(0, limit),
        more: matching.length > limit,
        unchanged: false,
        validator: null,
      }
    },

    async answer(ref: TicketRef, what: TicketAnswer): Promise<TicketAnswered> {
      writable()
      if (!capabilities.tickets) {
        throw new ForgeError('unsupported', 'the scripted forge was told it has no tickets')
      }
      if (!what.body.trim() || !what.mark.trim()) {
        throw new ForgeError(
          'refused',
          'an answer needs something to say and a marker to know it by',
        )
      }
      // As the port says, and in this order: a person signed in is never
      // written as, and with nobody it is the app's or nobody's.
      if (me !== null) {
        throw new ForgeError(
          'refused',
          `${me} is signed in here, and Tade never answers as a person`,
        )
      }
      if (!options.appAccount) {
        throw new ForgeError('auth', 'nobody is signed in and there is no app')
      }
      const by = options.appAccount
      const had = wrote.find(
        (one) =>
          one.kind === 'answered' &&
          one.ref.repo === ref.repo &&
          one.ref.number === ref.number &&
          one.mark === what.mark,
      )
      if (had) return { posted: `answer-${wrote.indexOf(had) + 1}`, already: true }
      wrote.push({ kind: 'answered', ref, by, body: what.body, mark: what.mark })
      return { posted: `answer-${wrote.length}`, already: false }
    },

    appForm() {
      throw new ForgeError('unsupported', 'the scripted forge makes no apps')
    },

    async appMade() {
      throw new ForgeError('unsupported', 'the scripted forge makes no apps')
    },

    appInstallUrl() {
      throw new ForgeError('unsupported', 'the scripted forge makes no apps')
    },

    async appInstallations() {
      throw new ForgeError('unsupported', 'the scripted forge makes no apps')
    },

    async appRepositories() {
      if (!options.granted) {
        throw new ForgeError('unsupported', 'the scripted forge makes no apps')
      }
      complain()
      const { repositories, complete = true } = options.granted
      return { repositories, complete }
    },

    async appAuthor() {
      throw new ForgeError('unsupported', 'the scripted forge makes no apps')
    },

    async appPush() {
      throw new ForgeError('unsupported', 'the scripted forge makes no apps')
    },

    async appFetch(repo) {
      if (!options.granted) {
        throw new ForgeError('unsupported', 'the scripted forge makes no apps')
      }
      complain()
      return options.granted.repositories.some((one) => one.repo === repo)
        ? { user: 'x-access-token', secret: options.granted.secret }
        : null
    },

    limits() {
      return options.trouble === 'rate'
        ? { remaining: 0, of: 5_000, resetsAt: options.retryAt ?? now() + 60_000 }
        : { remaining: 4_900, of: 5_000, resetsAt: now() + 3_600_000 }
    },
  }
}

function wanted(review: ReviewDetail, query: ReviewQuery): boolean {
  if (query.who === 'mine' && !review.mine) return false
  if (query.who === 'waiting on you' && !review.waitingOnYou) return false
  if (query.state && !query.state.includes(review.state)) return false
  if (query.repos && query.repos.length > 0) {
    const ok = query.repos.some((glob) =>
      new RegExp(`^${glob.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')}$`).test(
        review.ref.repo,
      ),
    )
    if (!ok) return false
  }
  if (query.since && review.updatedAt < query.since) return false
  return true
}

/** The review without its detail: what a list hands back. */
function plain(review: ReviewDetail): Review {
  const {
    checksRan: _checks,
    verdicts: _verdicts,
    threads: _threads,
    remarks: _remarks,
    files: _files,
    ...rest
  } = review
  return rest
}

/** One ticket as a list hands it over: everything but who applied its labels. */
function asListed(one: TicketDetail): Ticket {
  const { labelled: _labelled, ...rest } = one
  return rest
}

function wholeTicket(one: ScriptedTicket, me: string | null): TicketDetail {
  const host = one.ref.host || 'scripted.test'
  return {
    ref: { ...one.ref, host },
    title: one.title ?? `ticket ${one.ref.number}`,
    body: one.body ?? '',
    url: one.url ?? `https://${host}/${one.ref.repo}/issues/${one.ref.number}`,
    state: one.state ?? 'open',
    author: one.author ?? { login: me ?? 'somebody', bot: false },
    labels: one.labels ?? [],
    assignees: one.assignees ?? [],
    createdAt: one.createdAt ?? '2026-09-18T05:00:00.000Z',
    updatedAt: one.updatedAt ?? '2026-09-19T05:00:00.000Z',
    // Nobody named for any of them unless the table says so: a label list
    // carries no provenance, and inventing the author as its labeller is
    // exactly the mistake the port's own comment is about.
    labelled: one.labelled ?? [],
  }
}

function taskIn(body: string): string | null {
  return /^Tade-Task:\s*(\S+)\s*$/m.exec(body)?.[1] ?? null
}

function full(one: ScriptedReview, me: string | null): ReviewDetail {
  const host = one.ref.host || 'scripted.test'
  return {
    ref: { ...one.ref, host },
    title: one.title ?? `review ${one.ref.number}`,
    url: one.url ?? `https://${host}/${one.ref.repo}/pull/${one.ref.number}`,
    state: one.state ?? 'open',
    author: one.author ?? me ?? 'somebody',
    mine: one.mine ?? (one.author ?? me) === me,
    waitingOnYou: one.waitingOnYou ?? false,
    head: one.head ?? { branch: `branch-${one.ref.number}`, sha: 'headsha' },
    base: one.base ?? { branch: 'main', sha: null },
    updatedAt: one.updatedAt ?? '2026-09-19T05:00:00.000Z',
    openedAt: one.openedAt === undefined ? '2026-09-18T05:00:00.000Z' : one.openedAt,
    checks: one.checks ?? 'none',
    decision: one.decision ?? 'none',
    conflicts: one.conflicts ?? false,
    blocked: one.blocked ?? null,
    task: one.task ?? null,
    checksRan: one.checksRan ?? [],
    verdicts: one.verdicts ?? [],
    threads: one.threads ?? [],
    remarks: one.remarks === undefined ? { newest: [], older: false } : one.remarks,
    files: one.files ?? [],
    ...(one.below === undefined ? {} : { below: one.below }),
  }
}
