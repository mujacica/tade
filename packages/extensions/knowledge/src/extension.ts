import {
  type Answered,
  acceptBaseline,
  answer,
  answerId,
  DEFAULT_ROUTE,
  type Drafter,
  type DraftTier,
  decide,
  type EvalReport,
  evalReport,
  evalRunsFile,
  evalsFile,
  findAnswer,
  type Gathered,
  gather,
  keepAnswer,
  PROPOSABLE,
  type Proposable,
  proposalsFile,
  proposalsIn,
  propose,
  type Readable,
  readEvalBaselines,
  readEvalRuns,
  readEvalSet,
  recordOf,
  replyOf,
  repoOfCite,
  reportText,
  routeOf,
  runEvals,
} from '@tade/answers'
import { type Holds, holdsBoth } from '@tade/core'
import type { Note } from '@tade/core/memory'
import {
  agentProject,
  type Finding,
  NO_SUCH_PROJECT,
  type TadeExtension,
  type ToolContext,
} from '@tade/extensions-core'
import type { Judge } from '@tade/judges-core'
import { type Database, indexNotes } from '@tade/knowledge'

// Knowledge and answers on a Tade Server (design §5): `knowledge_ask` answers
// a question from what the knowledge layer holds — cheap draft, Jev's
// grounding check, dear re-draft on doubt, research beyond that — with every
// claim cited at a commit; *Correct this* makes the person's words a note;
// agents propose notes and a person keeps them; and a project's eval set of
// questions is run and scored against the run before.
//
// **A server's alone**, like intake: only the server's own Tade loads it
// (`loadExtensions({ also })`, `cli/src/server-tade.ts`), handed the parts it
// needs by the server — its knowledge index, its notes and a way to a model
// lent by its node — so nothing here holds a key or opens a socket.
//
// **The words written down are a person's.** A correction is their words,
// verbatim; a kept proposal is in their name, as the agent proposed it, and
// only when they say keep. The orchestrator is told to call these only on
// their say-so, as it is for `tade_remember`; an agent may only propose.

/** The parts the server hands it. */
export interface KnowledgeParts {
  /** The knowledge index (`knowledge.db`), opened once. */
  db(): Database
  /** A way to a model for drafts, on the models chosen for each tier, or why there is none. */
  drafter(models: Partial<Record<DraftTier, string>>): Promise<Drafter | string>
  /** Jev, or null where it has no key (the cascade then always takes the dearer step, and says so). */
  judge(): Judge | null
  /**
   * The projects these repositories are checked out as here, `every` where one is
   * none's: who may be sent what was read from them (`outside-door.ts`). Absent is `every`.
   */
  projectsIn?(repos: readonly string[]): Promise<Holds>
  /** The user an orchestrator's call is on behalf of: in personal mode, the owner. */
  user(): string
  /**
   * What `user` may read of the index now (design §13.1): on a team's server,
   * the repositories and projects their grants and their forge account reach.
   * Null, or absent, is everything — a personal server, or the owner.
   */
  readable?(user: string): Promise<Readable | null>
  /**
   * Every indexed repository and the projects here checked out from it, for an
   * agent while projects are linked to accounts (`confinedTo`). Absent is that
   * nobody can say, and then it is not answered.
   */
  repos?(): Promise<readonly { repo: string; projects: readonly string[] }[]>
  notes: {
    /** A user's own notes, live and retired. */
    personal(user: string): { all(): Note[] }
    /** The project, organisation and task notes. */
    shared(): { all(): Note[] }
    remember(opts: {
      by: string
      kind: 'personal' | 'project' | 'organisation' | 'task'
      text: string
      scope?: string
      summary?: string
      now?: number
    }): unknown
  }
  /**
   * Whether Notion is on with its connection set up, asked at each answer, so
   * *Save to Notion* is offered under one only where `notion_save` can save it
   * (design §5.4 step 6, §5.5). Absent is no.
   */
  notion?(): boolean
  /** Where a user's answers are kept (`users/<id>/answers.jsonl`). */
  answersFile(user: string): string
  /** A project's own folder in the server's home, where its eval set is. */
  projectDir(project: string): string
  /**
   * Keep the knowledge layer up with one project's repository (design §5.2,
   * §8.3): fetch its mirror where a push rang or ten minutes passed, index its
   * new commit, write its pages again where what they cite changed — and,
   * where `sync_repo` names one, sync with that private repository (§6.5).
   * Answers what a person should hear of, and why nothing was found where
   * that is a standing fact. Absent where nothing keeps the layer here.
   */
  keep?(
    project: { name: string; root: string },
    look: { pushed: boolean; settings: Readonly<Record<string, unknown>>; now: number },
  ): Promise<{ found: Finding[]; said?: string }>
}

const str = (description: string) => ({ type: 'string', description })
const list = (description: string) => ({ type: 'array', items: { type: 'string' }, description })

function words(input: Record<string, unknown>, key: string): string {
  const value = input[key]
  if (typeof value !== 'string' || value.trim() === '') throw new Error(`say ${key}`)
  return value
}

function repos(input: Record<string, unknown>): string[] {
  const value = input.repos
  if (value === undefined) return []
  if (
    !Array.isArray(value) ||
    value.some(
      (one) => typeof one !== 'string' || !/^[A-Za-z0-9][\w.-]*\/[A-Za-z0-9][\w.-]*$/.test(one),
    )
  )
    throw new Error('repos are owner/name, like ["acme/payments", "acme/ledger"]')
  return value as string[]
}

/** Only what both let be read; null is everything. */
function both(one: Readable | null, other: Readable | null): Readable | null {
  if (!one || !other) return one ?? other
  return {
    repo: (repo) => one.repo(repo) && other.repo(repo),
    project: (project) => one.project(project) && other.project(project),
    documents: (system) => (one.documents?.(system) ?? true) && (other.documents?.(system) ?? true),
    everything: (one.everything ?? true) && (other.everything ?? true),
    page: (text) => (one.page?.(text) ?? true) && (other.page?.(text) ?? true),
  }
}

/** Brings the index's notes in line with the notes as they are now: the shared ones and the asker's own. */
function refreshNotes(parts: KnowledgeParts, user: string, now: number): void {
  const db = parts.db()
  indexNotes(db, parts.notes.shared().all(), now)
  indexNotes(db, parts.notes.personal(user).all(), now, user)
}

/** The projects what was gathered is from. A note or a document says none, so it may be any. */
async function heldIn(parts: KnowledgeParts, gathered: Gathered): Promise<Holds> {
  const cites = gathered.excerpts.flatMap((one) => one.cites)
  const repos = cites.map(repoOfCite)
  const known = [...new Set(repos.filter((one) => one !== null))]
  const from = (await parts.projectsIn?.(known)) ?? { projects: [], every: true }
  return repos.includes(null) ? { ...from, every: true } : from
}

/** What an agent is answered from while projects here are linked to accounts. */
interface Confined {
  /** The repositories it is about where the question names none. */
  scope: readonly string[]
  readable: Readable
}

/**
 * An agent of a linked project is answered from that project's repositories and
 * notes and the connections turned on for it; one of any other project from
 * everything but what is a linked project's. Null where nobody has links.
 */
async function confinedTo(parts: KnowledgeParts, ctx: ToolContext): Promise<Confined | null> {
  const project = agentProject(ctx)
  const { linked } = ctx
  if (project === null || !linked) return null
  if (!parts.repos)
    throw new Error('which repositories are this project’s cannot be told here: read its files')
  const all = await parts.repos()
  const mayRead = (projects: readonly string[]) =>
    projects.includes(project) || (!linked.own && projects.every((one) => linked.knows(one)))
  const readable = new Set(
    all.filter((one) => mayRead(one.projects)).map((one) => one.repo.toLowerCase()),
  )
  // A page says what its repository shares with others, by their names.
  const others = all
    .filter((one) => !mayRead(one.projects))
    .map((one) => (one.repo.split('/').at(-1) ?? one.repo).toLowerCase())
  return {
    scope: linked.own
      ? all.filter((one) => one.projects.includes(project)).map((one) => one.repo)
      : [],
    readable: {
      repo: (repo) => readable.has(repo.toLowerCase()),
      project: (one) => linked.knows(one),
      documents: (system) => linked.connection(system),
      everything: !linked.own,
      page: (text) => {
        const words = (text.toLowerCase().match(/[\p{L}\p{N}_.-]+/gu) ?? []).map((one) =>
          one.replace(/^[.-]+|[.-]+$/g, ''),
        )
        return !others.some((one) => words.includes(one))
      },
    },
  }
}

/** One question through the whole flow. */
async function ask(
  parts: KnowledgeParts,
  question: string,
  scope: readonly string[],
  user: string,
  ctx: Pick<ToolContext, 'signal' | 'now' | 'progress' | 'settings' | 'outside'>,
  /** What the question's own words may have in them. */
  asked: Holds,
  /** Models other than the settings', for an eval run on another route. */
  route?: Partial<Record<DraftTier, string>>,
  confined: Confined | null = null,
): Promise<Answered> {
  refreshNotes(parts, user, ctx.now())
  const readable = both((await parts.readable?.(user)) ?? null, confined?.readable ?? null)
  const found = gather(parts.db(), {
    question,
    scope: scope.length === 0 ? (confined?.scope ?? []) : scope,
    as: user,
    ...(readable ? { readable } : {}),
  })
  // How much was left out says there is something elsewhere, which its agent is not told.
  const gathered = confined ? { ...found, withheld: 0 } : found
  ctx.progress(`read ${gathered.excerpts.length} excerpts; drafting`)
  const models: Partial<Record<DraftTier, string>> = {}
  for (const [tier, key] of [
    ['cheap', 'cheap_model'],
    ['dear', 'dear_model'],
  ] as const) {
    const said = route?.[tier] ?? ctx.settings[key]
    if (typeof said === 'string' && said.trim() !== '') models[tier] = said.trim()
  }
  return answer({
    gathered,
    drafter: await parts.drafter(models),
    judge: parts.judge(),
    // Whose repositories they are is only worked out where it decides anything.
    about: ctx.outside.inUse() ? holdsBoth(asked, await heldIn(parts, gathered)) : asked,
    signal: ctx.signal,
  })
}

/**
 * The routes a project's evals run on: the server's own, then each the person
 * listed in `eval_routes` as `<cheap>→<dear>` (or `->`), either side `default`
 * for the setting's model. One that does not read is said, never run.
 */
export function evalRoutes(settings: Readonly<Record<string, unknown>>): {
  routes: { name: string; models: Partial<Record<DraftTier, string>> }[]
  unread: string[]
} {
  const routes: { name: string; models: Partial<Record<DraftTier, string>> }[] = [
    { name: DEFAULT_ROUTE, models: {} },
  ]
  const unread: string[] = []
  const listed = Array.isArray(settings.eval_routes) ? settings.eval_routes : []
  for (const one of listed) {
    const parts = typeof one === 'string' ? one.split(/→|->/).map((s) => s.trim()) : []
    if (parts.length !== 2 || parts.some((s) => s === '')) {
      unread.push(String(one))
      continue
    }
    const pick = (s: string) => (s === DEFAULT_ROUTE ? undefined : s)
    const models = { cheap: pick(parts[0] ?? ''), dear: pick(parts[1] ?? '') }
    const named = Object.fromEntries(Object.entries(models).filter(([, v]) => v)) as Partial<
      Record<DraftTier, string>
    >
    const name = routeOf(named)
    if (!routes.some((r) => r.name === name)) routes.push({ name, models: named })
  }
  return { routes, unread }
}

/**
 * Run a project's eval set on each route and report each against its
 * baseline. Null for a project with no questions; a string for a set that
 * does not read.
 */
async function evalProject(
  parts: KnowledgeParts,
  project: string,
  routes: readonly { name: string; models: Partial<Record<DraftTier, string>> }[],
  ctx: Pick<ToolContext, 'signal' | 'now' | 'progress' | 'settings' | 'outside'>,
): Promise<EvalReport[] | string | null> {
  const dir = parts.projectDir(project)
  const set = await readEvalSet(evalsFile(dir))
  if (!set.ok) return set.why
  if (set.questions.length === 0) return null
  const user = parts.user()
  const file = evalRunsFile(dir)
  for (const route of routes) {
    ctx.progress(`asking ${set.questions.length} questions on ${route.name}`)
    await runEvals(
      set.questions,
      (q) => ask(parts, q.ask, q.scope, user, ctx, { projects: [project] }, route.models),
      {
        file,
        now: ctx.now,
        route: route.name,
      },
    )
  }
  const runs = await readEvalRuns(file)
  const baselines = await readEvalBaselines(file)
  return routes
    .map((route) => evalReport(runs, { baselines, route: route.name }))
    .filter((one): one is EvalReport => one !== null)
}

/** What a weekly look found: a question that passed at the baseline and fails now, and a route under its baseline. */
export function evalFindings(project: string, reports: readonly EvalReport[]): Finding[] {
  const found: Finding[] = []
  for (const r of reports) {
    const on = r.route === DEFAULT_ROUTE ? '' : ` on ${r.route}`
    for (const id of r.regressed) {
      found.push({
        key: `${r.route}:${r.run}:${id}`,
        title: `${project}'s eval question ${id} passed at the baseline and fails now${on}`,
        detail: reportText(project, r),
      })
    }
    if (r.below && r.baseline) {
      found.push({
        key: `${r.route}:${r.run}:below`,
        title: `${project}'s answers${on} pass ${r.passed} of ${r.of}, under the baseline's ${r.baseline.passed} of ${r.baseline.of}`,
        detail: reportText(project, r),
      })
    }
  }
  return found
}

export function knowledgeExtension(parts: KnowledgeParts): TadeExtension {
  return {
    name: 'knowledge',
    title: 'Knowledge',
    description:
      'Answers questions about your repositories from what the server knows, with every claim cited at a commit.',
    settings: [
      {
        key: 'cheap_model',
        kind: 'string',
        means: 'The model that drafts an answer first (Haiku 5.5 unless said).',
        reach: {
          reach: 'asked',
          because: 'which model your questions are sent to',
        },
      },
      {
        key: 'dear_model',
        kind: 'string',
        means:
          'The model that drafts again when Jev doubts the first draft (Sonnet 5.5 unless said).',
        reach: {
          reach: 'asked',
          because: 'which model your questions are sent to',
        },
      },
      {
        key: 'sync_repo',
        kind: 'string',
        means:
          'A private GitHub repository (owner/name) the server keeps its pages, notes, personas and templates in, two ways: an edit there becomes a note, a retirement, a draft or a proposal. Off unless said; stopped, and said, if it is ever public.',
        reach: {
          reach: 'asked',
          because: 'where Tade sends your notes and pages',
        },
      },
      {
        key: 'eval_routes',
        kind: 'list',
        means:
          'Other routes the weekly evals also ask every question on, each as cheap→dear model names (either may be default), each scored against its own baseline.',
        reach: {
          reach: 'asked',
          because: 'which model your questions are sent to',
        },
      },
    ],
    watches: [
      {
        id: 'mirrors',
        title: 'Repositories known, at each push',
        means:
          "fetches this project's repository into the server's mirror at every push to it and every ten minutes, indexes the new commit and writes its pages again where what they cite changed — and, where sync_repo names one, syncs notes, pages, personas and templates with it",
        every: '10m',
        // On by itself: it reads the project's own repository with the
        // server's own credential, uses no model and tells nobody anything;
        // syncing anywhere is the sync_repo setting, which is off unless said.
        standing: true,
        offers: 'ask',
        network: true,
        about: 'repository',
        doorbell: { source: 'github', events: ['push'] },
        most: 10,
        check: async (ctx) => {
          if (!parts.keep) return { found: [], said: 'nothing keeps the knowledge layer here' }
          const rang = ctx.rang ?? []
          const kept = await parts.keep(ctx.watching, {
            pushed: rang.length > 0,
            settings: ctx.settings,
            now: ctx.now(),
          })
          return {
            found: kept.found,
            read: rang,
            ...(kept.said !== undefined ? { said: kept.said } : {}),
          }
        },
      },
      {
        id: 'evals',
        title: 'Answer evals, weekly',
        means:
          "asks a project's eval questions again every week on each route and says which passed at the baseline and fail now",
        every: '7d',
        // On by itself, because writing a project's evals.yaml is the asking:
        // a project with no questions is looked at for nothing and spends
        // nothing, and one with them spends what its answers cost, weekly.
        standing: true,
        offers: 'ask',
        network: true,
        about: 'machine',
        most: 10,
        check: async (ctx) => {
          const { routes, unread } = evalRoutes(ctx.settings)
          const looked = await evalProject(parts, ctx.watching.name, routes, {
            ...ctx,
            progress: () => {},
          })
          if (typeof looked === 'string') throw new Error(looked)
          if (looked === null)
            return { found: [], said: `no eval questions are written for ${ctx.watching.name}` }
          const found = evalFindings(ctx.watching.name, looked)
          return unread.length
            ? {
                found,
                said: `eval_routes that do not read, and were not run: ${unread.join(', ')}`,
              }
            : { found }
        },
      },
    ],
    workflow: [
      'Ask how two repositories talk to each other: cited, in seconds, for cents.',
      'Doubtful answers are re-drafted by a stronger model, then sent to research.',
      'Say "Correct this" under an answer: your words become a note.',
      'Agents propose notes when they finish; you keep the ones worth keeping.',
      "Run a project's eval questions to see whether answers got better or worse.",
    ],
    orchestrator: () =>
      [
        'A question about how the code works — what calls what, how two repositories integrate, where something is handled — is an *answer*: call knowledge_ask first, naming the repositories (owner/name) it is about, and post its answer as it comes, citations and all, where the question was asked.',
        'When knowledge_ask says it was not answered and wants research, or the person says "go deeper", make a research task (tade_task_create with kind research and a produces document): a read-only agent that reads the repositories and writes what it finds. Research may spend up to $1.50; an answer $0.10 — past that, ask first.',
        'When the person presses "Save to Notion" under an answer, or asks for one to be saved to Notion, call notion_save with the question as its title, the answer as it was posted as its body and their words, quoted, as asked — only on their say-so, never on your own.',
        'When the person corrects an answer ("Correct this", "that is wrong, it uses the queue"), call knowledge_correct with the answer\'s id and their words exactly as they said them: personal unless they say it is for the project.',
        'Agents propose notes; knowledge_proposals lists what waits. Keep or drop one with knowledge_keep_note only when the person says so.',
      ].join('\n'),
    agents: () =>
      'Ask knowledge_ask before reading widely: it answers from the indexed repositories, pages and notes, cited at a commit. You never write notes: when you finish and have learned something every future agent here should be told — a variable the tests need, a service the code talks to — propose it with knowledge_propose_note, and a person decides.',
    tools: [
      {
        name: 'knowledge_ask',
        description:
          'Answer a question about the code from what the server knows: the graph of edges between repositories at their current commits, the pages, documents and notes — drafted by a cheap model, checked by Jev, re-drafted by a stronger one on doubt. Every claim cites where it was read (owner/repo@commit:path#line). Name the repositories it is about. Returns the answer to post as it is, with its id, its confidence and what it cost; or says it wants research, or that going further would spend past what an answer may without asking.',
        parameters: {
          type: 'object',
          properties: {
            question: str('the question, as it was asked'),
            repos: list(
              'the repositories it is about, owner/name, like ["acme/payments", "acme/ledger"]',
            ),
            project: str('the project it was asked about, where there is one'),
          },
          required: ['question'],
          additionalProperties: false,
        },
        for: ['orchestrator', 'agent'],
        deadlineMs: 120_000,
        async run(input, ctx) {
          const question = words(input, 'question')
          const scope = repos(input)
          const user = parts.user()
          const confined = await confinedTo(parts, ctx)
          if (confined && scope.some((repo) => !confined.readable.repo(repo)))
            throw new Error('there is no such repository here')
          const asked =
            ctx.caller.kind === 'agent'
              ? await ctx.holds(ctx.caller.task)
              : ctx.caller.kind === 'orchestrator' && ctx.caller.projects
                ? { projects: ctx.caller.projects }
                : { projects: [], every: true }
          const answered = await ask(parts, question, scope, user, ctx, asked, undefined, confined)
          const id = answerId()
          const project = typeof input.project === 'string' ? input.project : undefined
          await keepAnswer(
            parts.answersFile(user),
            recordOf(answered, id, ctx.now(), scope, project),
          )
          return {
            text: replyOf(answered, id, { notion: parts.notion?.() === true }),
            said:
              answered.kind === 'answered'
                ? `Answered, ${answered.confidence === 'unchecked' ? 'not checked' : `with ${answered.confidence} confidence`}.`
                : answered.kind === 'research'
                  ? 'That wants research.'
                  : 'Going further would cost more than an answer may without asking.',
            data: { id, kind: answered.kind, usd: answered.usd, whole: answered.whole },
          }
        },
      },
      {
        name: 'knowledge_correct',
        description:
          "Correct an answer: the person's words, exactly as they said them, become a note — personal unless they say it is for the project — so the next answer and every page rebuilt after it is given their correction, and a note beats a page. Only on their words; never on an agent's or a page's.",
        parameters: {
          type: 'object',
          properties: {
            answer: str("the answer's id, as knowledge_ask gave it (a_…)"),
            words: str('what they said is right, word for word'),
            for: {
              type: 'string',
              enum: ['personal', 'project'],
              description: "personal (the default) or the project's",
            },
            project: str('the project, for a project note'),
          },
          required: ['answer', 'words'],
          additionalProperties: false,
        },
        for: ['orchestrator'],
        async run(input, ctx) {
          const user = parts.user()
          const id = words(input, 'answer')
          const found = await findAnswer(parts.answersFile(user), id)
          if (!found) throw new Error(`there is no answer ${id} of yours to correct`)
          const text = words(input, 'words')
          const kind = input.for === 'project' ? 'project' : 'personal'
          const project = typeof input.project === 'string' ? input.project : found.project
          if (kind === 'project' && !project)
            throw new Error('say which project the correction is for')
          parts.notes.remember({
            by: user,
            kind,
            text,
            ...(kind === 'project'
              ? { scope: project as string }
              : project
                ? { scope: project }
                : {}),
            summary: `Corrects an answer: ${found.question.slice(0, 80)}`,
            now: ctx.now(),
          })
          refreshNotes(parts, user, ctx.now())
          return {
            text: `Noted${kind === 'project' ? ` for ${project}` : ''}, in their words: the next answer is given it, and where it and a page disagree the note is taken.`,
          }
        },
      },
      {
        name: 'knowledge_propose_note',
        description:
          'Propose a note for every future agent here — something you learned that the code does not say: a variable the tests need, how two services talk. You never write notes: a person keeps it or not. A project note is about the project, a task note about one task, an organisation note about everything.',
        parameters: {
          type: 'object',
          properties: {
            text: str('the note, a sentence or two, exactly as it should be told'),
            kind: {
              type: 'string',
              enum: [...PROPOSABLE],
              description: 'project (the usual), task or organisation',
            },
            scope: str('the project, or the task (project/name); none for an organisation note'),
            why: str('why it is worth telling every future agent, in a sentence'),
          },
          required: ['text', 'kind'],
          additionalProperties: false,
        },
        for: ['agent'],
        async run(input, ctx) {
          if (ctx.caller.kind !== 'agent')
            throw new Error('a note is proposed by an agent, at the end of its task')
          const kind = input.kind as Proposable
          const scope =
            typeof input.scope === 'string' && input.scope !== ''
              ? input.scope
              : kind === 'project'
                ? ctx.caller.project
                : kind === 'task'
                  ? ctx.caller.task
                  : undefined
          if (scope && ctx.linked?.knows(scope.split('/')[0] ?? '') === false)
            throw new Error(NO_SUCH_PROJECT)
          const made = await propose(
            proposalsFile(ctx.home),
            {
              task: ctx.caller.task,
              kind,
              text: words(input, 'text'),
              ...(scope ? { scope } : {}),
              ...(typeof input.why === 'string' ? { why: input.why } : {}),
            },
            ctx.now(),
          )
          return { text: `Proposed as ${made.id}: a person keeps it or drops it.` }
        },
      },
      {
        name: 'knowledge_proposals',
        description:
          'The notes agents proposed that nobody has kept or dropped yet, each with its id, who proposed it and why.',
        parameters: { type: 'object', properties: {}, additionalProperties: false },
        for: ['orchestrator'],
        async run(_input, ctx) {
          const { waiting } = await proposalsIn(proposalsFile(ctx.home))
          if (waiting.length === 0) return { text: 'No proposed note is waiting.' }
          return {
            text: waiting
              .map(
                (p) =>
                  `- ${p.id} (${p.kind}${p.scope ? ` ${p.scope}` : ''}, from ${p.task}): ${p.text}${p.why ? `\n  why: ${p.why}` : ''}`,
              )
              .join('\n'),
            data: waiting,
          }
        },
      },
      {
        name: 'knowledge_keep_note',
        description:
          'Keep or drop a proposed note, only when the person says so. Kept, it becomes a note in their name, word for word as it was proposed; dropped, nobody is told it. Either way it is written down.',
        parameters: {
          type: 'object',
          properties: {
            id: str('the proposal, np_…, as knowledge_proposals lists it'),
            keep: { type: 'boolean', description: 'true to keep it, false to drop it' },
            said: str('their words that keep or drop it'),
          },
          required: ['id', 'keep', 'said'],
          additionalProperties: false,
        },
        for: ['orchestrator'],
        async run(input, ctx) {
          const user = parts.user()
          const keep = input.keep === true
          const decided = await decide(
            proposalsFile(ctx.home),
            { id: words(input, 'id'), by: user, kept: keep, said: words(input, 'said') },
            ctx.now(),
          )
          if (!keep) return { text: `Dropped ${decided.id}: nobody is told it.` }
          parts.notes.remember({
            by: user,
            kind: decided.kind,
            text: decided.text,
            ...(decided.scope ? { scope: decided.scope } : {}),
            now: ctx.now(),
          })
          refreshNotes(parts, user, ctx.now())
          return { text: `Kept ${decided.id} as a ${decided.kind} note: ${decided.text}` }
        },
      },
      {
        name: 'knowledge_evals',
        description:
          "A project's eval set of questions (evals.yaml in its folder on the server): how the last run on each route did against its baseline — the run a person pinned, or the run before — or, with run, ask every question again now on the server's route and each in eval_routes, and score each with no model: answered, citing the paths it must, saying what it must. Running costs what the answers cost. With accept, pin that run as its route's baseline — only when the person says so. They run by themselves weekly.",
        parameters: {
          type: 'object',
          properties: {
            project: str('the project whose questions they are'),
            run: { type: 'boolean', description: 'ask them all again now' },
            accept: {
              type: 'number',
              description: 'pin this run (its number, as a report says it) as its route’s baseline',
            },
          },
          required: ['project'],
          additionalProperties: false,
        },
        for: ['orchestrator'],
        deadlineMs: 540_000,
        async run(input, ctx) {
          const project = words(input, 'project')
          const dir = parts.projectDir(project)
          const { routes, unread } = evalRoutes(ctx.settings)
          if (typeof input.accept === 'number') {
            const pinned = await acceptBaseline(evalRunsFile(dir), input.accept, ctx.now())
            if (!pinned.ok) throw new Error(pinned.why)
          }
          if (input.run === true) {
            const ran = await evalProject(parts, project, routes, ctx)
            if (typeof ran === 'string') return { text: ran }
            if (ran === null)
              return { text: `${project} has no eval questions: write them in ${evalsFile(dir)}.` }
          }
          const runs = await readEvalRuns(evalRunsFile(dir))
          const baselines = await readEvalBaselines(evalRunsFile(dir))
          const reports = routes.map((route) => evalReport(runs, { baselines, route: route.name }))
          const said = reports.filter((one): one is EvalReport => one !== null)
          const text = said.length
            ? said.map((one) => `${reportText(project, one)} (run ${one.run})`).join('\n')
            : reportText(project, null)
          return {
            text: unread.length
              ? `${text}\neval_routes that do not read, and were not run: ${unread.join(', ')}`
              : text,
            data: said,
          }
        },
      },
    ],
  }
}
