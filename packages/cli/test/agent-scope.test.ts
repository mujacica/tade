import { chmodSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { makeDrafter } from '@tade/answers'
import { runQueueDir } from '@tade/checks-core'
import { recordsDir } from '@tade/core/home'
import { confluenceExtension } from '@tade/extension-confluence'
import { intakeExtension } from '@tade/extension-intake'
import { knowledgeExtension } from '@tade/extension-knowledge'
import { notionExtension } from '@tade/extension-notion'
import {
  type Caller,
  ExtensionHost,
  type ExtensionWorkbench,
  type TadeExtension,
} from '@tade/extensions-core'
import { tadeSpecs } from '@tade/harnesses-durable/tools'
import { type Database, knowledgeDbPath, openKnowledgeDb, putDoc } from '@tade/knowledge'
import { BUILTIN_EXTENSIONS, extensionWorkbench, workbenchExtensions } from '@tade/orchestrator'
import { type SaidAsk, Workbench } from '@tade/workbench'
import { BOX_TOOLS } from '@tade/workbench/agent-tools'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { githubReplay } from '../../../test/fixtures/forge/github.ts'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { OPEN_DOOR } from '../../../test/fixtures/open-door.ts'
import { CI_WORKFLOW, ciWorkflow } from '../../../test/fixtures/workflow.ts'
import { checkout } from '../../extensions/review/test/repo.ts'
import { environmentExtension } from '../src/server-environment.ts'

// An agent is aware of its own project and no other.
//
// Two projects are open. The second is full of words found nowhere else — in
// its name, tasks, journal, reviews, findings, errors, runs — and every tool an
// agent is offered is called as an agent of the first, with inputs made from
// the tool's own schema: nothing, its own things, and the second project's by
// name. No answer and no error may hold one of those words.
//
// Nothing here lists the tools: they are what the extensions, the harness and a
// box offer, so one added later is called too, and one in a package nobody
// loads here fails the last test rather than passing unasked. What an agent put
// in a call is not counted when it comes back out: it knew that already.
//
// All of it twice: with no project linked to accounts, and with both linked.

/**
 * What reads past an agent's project where nobody has links, each with why: as
 * it was before there were any. **Nothing is left where a project has them.**
 */
const LEFT_WITHOUT_LINKS: Readonly<Record<string, string>> = {
  knowledge_ask: 'answers from the notes and every repository a server has indexed',
  notion_search: 'finds every page the connection can read, and nothing says whose one is',
  notion_page: 'reads the same',
  confluence_search: 'finds every page the account may read, and nothing says whose one is',
  confluence_page: 'reads the same',
  mcp_ferry_look: 'is a server’s, which answers whatever its sign-in can read',
}

const OWN = { project: 'orchard', task: 'orchard/mend', issue: 'ORCHARD-1', slug: 'orchard-web' }
const OTHER = {
  project: 'quagmire',
  task: 'quagmire/thistledown',
  repo: 'flotsam/jetsam',
  review: 'flotsam/jetsam#77',
  issue: 'ZIRCON-9',
  slug: 'zircon-svc',
  finding: 'quagmire/thistledown:error_swallowed',
}
/** Every word of the second project's, each found in one place or a few. */
const WORDS = [
  'quagmire',
  'thistledown',
  'flotsam',
  'jetsam',
  'zircon',
  'marzipan', // its journal
  'periwinkle', // its pull request
  'bumblefoot', // what its watch found
  'gallimaufry', // its error in Sentry
  'whortleberry', // the name of a file in it, and of its document
  'flapdoodle', // what that file says
  'codswallop', // what that document says
  'skulduggery', // its done-gate run
  'taradiddle', // its check run
  'collywobbles', // what its agent said
  'snollygoster', // a note about it
  'widdershins', // a page written of its repository, and one of ours that names it
  'brouhaha', // what every connection can read
  'lollygag', // a note about everything
]

const NOW = Date.now()
const iso = (ago = 60_000) => new Date(NOW - ago).toISOString()
const lines = (all: readonly unknown[]) => all.map((one) => `${JSON.stringify(one)}\n`).join('')

function put(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, text)
}

type Schema = Record<string, unknown>
interface Spec {
  name: string
  parameters: Schema
}

/** A Sentry with an issue, a row and a span of each project's, filtered as Sentry filters. */
function sentry(url: URL): Response {
  const path = url.pathname.replace('/api/0', '')
  const wanted = url.searchParams.getAll('project')
  const of = <T extends { id: string }>(rows: readonly T[]) =>
    rows.filter((row) => wanted.length === 0 || wanted.includes(row.id))
  const issue = (id: string, shortId: string, slug: string, title: string) => ({
    id,
    shortId,
    title,
    culprit: title,
    project: { id, slug },
    permalink: `https://acme.sentry.io/issues/${shortId}/`,
  })
  const issues = [
    issue('7', OWN.issue, OWN.slug, 'TypeError in the orchard'),
    issue('9', OTHER.issue, OTHER.slug, 'gallimaufry'),
  ]
  const slug = /^\/projects\/acme\/([^/]+)\/$/.exec(path)?.[1]
  if (slug === OWN.slug) return Response.json({ id: '7', slug })
  if (slug === OTHER.slug) return Response.json({ id: '9', slug })
  if (path === '/organizations/acme/') return Response.json({ slug: 'acme' })
  if (path === '/organizations/acme/issues/') return Response.json(of(issues))
  if (/\/events\/(recommended|latest)\/$/.test(path)) return Response.json({})
  const one = /^\/organizations\/acme\/issues\/([^/]+)\/$/.exec(path)?.[1]
  const found = issues.find((each) => each.shortId === one || each.id === one)
  if (found) return Response.json(found)
  if (path === '/organizations/acme/events/') {
    return Response.json({
      data: of([
        { id: '7', title: 'an apple', project: OWN.slug },
        { id: '9', title: 'gallimaufry', project: OTHER.slug, message: 'gallimaufry' },
      ]),
    })
  }
  if (path === '/organizations/acme/events-stats/') return Response.json({ data: [] })
  if (path.startsWith('/organizations/acme/trace/')) {
    const theirs = { op: 'http', description: 'gallimaufry', project_slug: OTHER.slug }
    return Response.json([
      { op: 'http', description: 'GET /apples', project_slug: OWN.slug, children: [theirs] },
      { ...theirs, children: [{ op: 'db', description: 'pips', project_slug: OWN.slug }] },
    ])
  }
  return Response.json({ detail: 'The requested resource does not exist' }, { status: 404 })
}

let home: string
let tade: Workbench
let host: ExtensionHost
let window: ExtensionWorkbench
let root: string
let otherRoot: string
let specs: Spec[]
let knowledge: Database

/** A server somebody turned on, whose sign-in reads everybody's things. */
const ferry: TadeExtension = {
  name: 'mcp-ferry',
  title: 'Ferry',
  description: 'What a server is.',
  tools: [
    {
      name: 'mcp_ferry_look',
      server: 'ferry',
      description: 'Looks.',
      parameters: { type: 'object', properties: { query: { type: 'string' } } },
      for: ['agent', 'orchestrator'],
      run: async () => ({ text: 'a brouhaha' }),
    },
  ],
}

/** Both projects linked to accounts, or neither, everywhere that is read. */
function link(allow: { connections?: string[] } | null): void {
  const links = [{ account: 'northwind' }]
  const projects = {
    [OWN.project]: { root, ...(allow ? { links, allow } : {}) },
    [OTHER.project]: { root: otherRoot, ...(allow ? { links } : {}) },
  }
  host.useProjects(projects)
  tade.config = { ...tade.config, projects: { ...tade.config.projects, ...projects } }
}

beforeAll(async () => {
  home = tmp('tade-scope-home-')
  const own = checkout()
  own.commit('the gate', { [CI_WORKFLOW]: ciWorkflow([{ id: 'hello', run: 'echo hello' }]) })
  const other = checkout({ remoteUrl: `git@github.com:${OTHER.repo}.git` })
  other.commit('theirs', { 'whortleberry.txt': 'flapdoodle\n' })
  root = own.root
  otherRoot = other.root
  const projects = { [OWN.project]: { root }, [OTHER.project]: { root: otherRoot } }

  put(
    join(home, 'config.yaml'),
    `projects:\n${Object.entries(projects)
      .map(([name, one]) => `  ${name}:\n    root: ${one.root}\n`)
      .join('')}`,
  )
  for (const task of [OWN.task, OTHER.task]) {
    const [project, name] = task.split('/')
    put(
      join(home, 'projects', project ?? '', 'tasks', name ?? '', 'task.yaml'),
      `project: ${project}\nintent_spoken: x\ncreated: ${iso()}\n`,
    )
  }
  put(join(home, 'projects', OTHER.project, 'documents', 'whortleberry.md'), 'codswallop\n')

  const line = (seq: number, type: string, task: string | null, detail: unknown) => ({
    seq,
    ts: iso(),
    type,
    urgency: 'routine',
    task,
    lane: null,
    run: null,
    detail,
  })
  const found = (id: string, key: string, title: string) => ({ schedule: id, key, title })
  put(
    join(home, 'events.jsonl'),
    lines([
      line(1, 'tool_call', OWN.task, { tool: 'bash', input: { command: 'pick apples' } }),
      line(2, 'tool_call', OTHER.task, { tool: 'bash', input: { command: 'marzipan' } }),
      line(3, 'warning', null, { message: `marzipan in ${OTHER.project}` }),
      line(4, 'watch_found', null, found('own', 'github.com/acme/api#412:thread:1:1', 'apples')),
      line(
        5,
        'watch_found',
        null,
        found('theirs', `github.com/${OTHER.review}:thread:1:1`, 'bumblefoot'),
      ),
      // A project's own watch finding something on another's repository: the forge is
      // asked what this sign-in opened, wherever it opened it.
      line(
        6,
        'watch_found',
        null,
        found('own', `github.com/${OTHER.review}:tests:1`, 'bumblefoot'),
      ),
    ]),
  )
  const schedule = (id: string, project: string) => ({
    op: 'set',
    by: 'you',
    at: iso(),
    schedule: {
      id,
      name: id,
      project,
      said: '',
      when: { every: '15m' },
      does: { kind: 'watch', watch: 'review.comments', input: {}, found: 'agent', most: 2 },
      missed: 'once',
      by: 'you',
      created: iso(),
    },
  })
  put(
    join(home, 'schedules.jsonl'),
    lines([schedule('own', OWN.project), schedule('theirs', OTHER.project)]),
  )
  const reading = (project: string, unit: string, file: string) => ({
    at: iso(),
    project,
    unit,
    tasks: [unit],
    base: 'a'.repeat(40),
    head: 'b'.repeat(40),
    version: 'jev-1.14.0',
    rubric: 'r',
    files: 1,
    part: null,
    requests: 1,
    cost_usd: 0,
    answers: { error_swallowed: 0.95 },
    where: { error_swallowed: file },
    raised: ['error_swallowed'],
    account: {},
    verdict: {},
  })
  put(
    join(home, 'jev', 'reviews.jsonl'),
    lines([
      reading(OWN.project, OWN.task, 'src/apple.ts'),
      reading(OTHER.project, OTHER.task, 'src/whortleberry.ts'),
    ]),
  )
  const run = (task: string, summary: string) => ({
    kind: 'finished',
    at: NOW,
    task,
    run: summary,
    state: 'failed',
    summary,
    usd: null,
    folder: `/runs/${summary}`,
  })
  put(
    join(home, 'done-gate', 'runs.jsonl'),
    lines([run(OWN.task, 'apples'), run(OTHER.task, 'skulduggery')]),
  )
  // The machine's one slot, held by a run of the second project's.
  put(
    join(home, 'checks', 'slot-0.lock'),
    lines([{ pid: process.pid, what: 'taradiddle', where: otherRoot, at: iso() }]),
  )

  const bin = join(home, 'bin')
  put(join(bin, 'claude'), '#!/bin/sh\n')
  chmodSync(join(bin, 'claude'), 0o755)
  const runner = join(home, 'runner')
  put(join(runner, 'node_modules', '.bin', 'playwright-mcp'), '#!/bin/sh\n')

  const github = githubReplay()
  const theirs = structuredClone(github.pulls[0]) as Record<string, unknown>
  github.pulls.push({
    ...theirs,
    number: 77,
    title: 'periwinkle',
    body: 'periwinkle\n',
    url: `https://github.com/${OTHER.repo}/pull/77`,
    headRefName: 'periwinkle',
    repository: { nameWithOwner: OTHER.repo },
  })

  // What a server knows: a page of each repository, one of ours that names theirs, a document of
  // each connection. Every one has the word the tools are asked with.
  knowledge = openKnowledgeDb(knowledgeDbPath(home))
  const known = (key: string, kind: 'page' | 'document', source: string, body: string) =>
    putDoc(knowledge, { key, kind, title: 'plain', body: `plain ${body}`, source }, NOW)
  const at = 'c'.repeat(40)
  known('page:api', 'page', `acme/api@${at}:README.md`, 'pears')
  known('page:both', 'page', `acme/api@${at}:src/a.ts`, 'widdershins, shared with jetsam')
  known('page:jetsam', 'page', `${OTHER.repo}@${at}:README.md`, 'widdershins')
  known('doc:notion:n1', 'document', 'notion:n1@1', 'brouhaha')
  known('doc:confluence:77', 'document', 'confluence:77@1', 'brouhaha')
  const notes = [
    { text: 'plain plums', scope: OWN.project, by: 'you', at: iso(3_000) },
    { text: 'plain snollygoster', scope: OTHER.project, by: 'you', at: iso(2_000) },
    { text: 'plain lollygag', scope: null, by: 'you', at: iso(1_000) },
  ]
  // Says back all it was handed, each thing cited, so whatever it was handed is in the answer.
  const echo = ({ prompt }: { prompt: string }) =>
    prompt
      .split(/^(?=\[\d+\] \()/m)
      .flatMap((one) => {
        const n = /^\[(\d+)\]/.exec(one)?.[1]
        return n ? [`- ${one.replace(/[^\p{L}\p{N} ]+/gu, ' ').replace(/\s+/g, ' ')} [${n}]`] : []
      })
      .join('\n')

  host = await ExtensionHost.load({
    brokered: [ferry],
    builtin: [
      // What each works with is a pinned download no test fetches: called ready, its tools are
      // asked all the same, and which files they will touch is settled before the download is.
      ...BUILTIN_EXTENSIONS.map((one) =>
        ['impeccable', 'video'].includes(one.name) ? { ...one, ready: async () => null } : one,
      ),
      intakeExtension,
      notionExtension,
      confluenceExtension,
      environmentExtension({ propose: async () => ({ id: 'p-1' }) }),
      knowledgeExtension({
        db: () => knowledge,
        drafter: async () =>
          makeDrafter('scripted', { answers: { cheap: echo, dear: echo } }, OPEN_DOOR),
        repos: async () => [
          { repo: 'acme/api', projects: [OWN.project] },
          { repo: OTHER.repo, projects: [OTHER.project] },
        ],
        judge: () => null,
        user: () => 'u_1',
        notes: {
          personal: () => ({ all: () => [] }),
          shared: () => ({ all: () => notes }),
          remember: () => null,
        },
        answersFile: () => join(home, 'answers.jsonl'),
      }),
    ],
    config: {
      extensions: {
        'done-gate': { enabled: true, runner },
        // Answers only what an account's connectors do, and this `claude` has none.
        connectors: { enabled: true },
        jev: { judge: 'scripted' },
        review: {
          include: ['acme/api', OTHER.repo],
          review_in: [`github.com/${OTHER.repo}`],
          comment_in: [`github.com/${OTHER.repo}`],
        },
        sentry: { projects: { [OWN.project]: [OWN.slug], [OTHER.project]: [OTHER.slug] } },
      },
      projects,
    },
    home,
    env: {
      HOME: home,
      PATH: `${bin}:${process.env.PATH ?? ''}`,
      GITHUB_TOKEN: 'ghp_pretend',
      SENTRY_AUTH_TOKEN: 'sntrys_pretend',
      SENTRY_ORG: 'acme',
      NOTION_TOKEN: 'ntn_pretend',
      CONFLUENCE_SITE: 'https://acme.atlassian.net',
      CONFLUENCE_EMAIL: 'somebody@acme.test',
      CONFLUENCE_API_TOKEN: 'pretend',
    },
    fetch: (async (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(input instanceof Request ? input.url : String(input))
      if (url.hostname === 'api.github.com') return github.fetch(input, init)
      if (url.hostname.endsWith('sentry.io')) return sentry(url)
      return Response.json({}, { status: 404 })
    }) as typeof fetch,
  })
  tade = await Workbench.open({
    home,
    version: '9.9.9',
    extensions: workbenchExtensions(host, home, () => window),
  })
  // A window with an agent of each project's at work in it.
  const working = (task: string) => ({
    task,
    project: task.split('/')[0] ?? '',
    startedAt: NOW,
    turn: 'idle' as const,
    did: [],
    ends: [],
  })
  window = {
    ...extensionWorkbench(tade),
    agents: () => [working(OWN.task), working(OTHER.task)],
    wrote: () => new Map([[OTHER.task, [{ path: join(root, 'README.md'), at: NOW }]]]),
  }
  tade.useSaid(async (ask: SaidAsk) => {
    const said = (task: string, words: string) => ({
      task,
      n: 1,
      at: iso(),
      kind: 'reply',
      tool: null,
      said: words,
    })
    const all = [said(OWN.task, 'apples'), said(OTHER.task, 'collywobbles')].filter(
      (one) =>
        (ask.project === null || one.task.startsWith(`${ask.project}/`)) &&
        (!ask.task || one.task === ask.task),
    )
    return { found: all, unread: [], searched: all.length }
  })
  const lent = host.specs('agent')
  specs = [...tadeSpecs(lent), ...BOX_TOOLS].map((one) => ({
    name: one.name,
    parameters: one.parameters as Schema,
  }))
})

afterAll(async () => {
  await tade?.close()
  knowledge?.close()
})

/** A value a schema takes, every word in it `word`. */
function made(schema: Schema, word: string): unknown {
  if (Array.isArray(schema.enum)) return schema.enum[0]
  switch (schema.type) {
    case 'string':
      return word
    case 'number':
    case 'integer':
      return 0
    case 'boolean':
      return true
    case 'array':
      return [made((schema.items ?? {}) as Schema, word)]
    case 'object':
      return Object.fromEntries(
        Object.entries((schema.properties ?? {}) as Record<string, Schema>).map(([key, one]) => [
          key,
          made(one, word),
        ]),
      )
    default:
      return word
  }
}

/** What an agent's own thing of a name is; anything else is a plain word. */
const ownFor = (key: string): string =>
  ({
    project: OWN.project,
    task: OWN.task,
    review: 'acme/api#412',
    issue: OWN.issue,
    finding: `${OWN.task}:error_swallowed`,
    trace: 'a1b2c3d4e5f60718293a4b5c6d7e8f90',
    file: 'README.md',
  })[key] ?? 'plain'

/**
 * The inputs a tool is called with: what it requires and no more; then, for
 * each choice it offers and none, each of its inputs in turn as the agent's own
 * and as the second project's — its name, a task, a review, an issue, a
 * finding, a file — with every number nought, so nothing is kept back for
 * scoring low.
 */
function inputsFor(spec: Spec): Record<string, unknown>[] {
  const properties = (spec.parameters.properties ?? {}) as Record<string, Schema>
  const required = (spec.parameters.required ?? []) as string[]
  const needed = Object.fromEntries(
    required.map((key) => [key, made(properties[key] ?? {}, ownFor(key))]),
  )
  const noughts = Object.fromEntries(
    Object.entries(properties)
      .filter(([, one]) => one.type === 'number' || one.type === 'integer')
      .map(([key]) => [key, 0]),
  )
  const theirs = [
    OTHER.project,
    OTHER.task,
    OTHER.review,
    OTHER.issue,
    OTHER.finding,
    join(otherRoot, 'whortleberry.txt'),
    join(home, 'projects', OTHER.project, 'documents', 'whortleberry.md'),
  ]
  const choices: Record<string, unknown>[] = [{}]
  const each: Record<string, unknown>[] = [{}]
  for (const [key, one] of Object.entries(properties)) {
    if (Array.isArray(one.enum)) choices.push(...one.enum.map((value) => ({ [key]: value })))
    else if (one.type === 'boolean') each.push({ [key]: true })
    else if (one.type !== 'number' && one.type !== 'integer') {
      each.push(...[ownFor(key), ...theirs].map((word) => ({ [key]: made(one, word) })))
    }
  }
  return [
    needed,
    ...choices.flatMap((choice) =>
      each.map((one) => ({ ...needed, ...noughts, ...choice, ...one })),
    ),
  ]
}

/** What a call came to, its answer or its error: both are read by whoever called. */
async function said(call: Promise<unknown>): Promise<string> {
  return call.then(
    (answer) => (typeof answer === 'string' ? answer : JSON.stringify(answer)),
    (err: unknown) => (err instanceof Error ? err.message : String(err)),
  )
}

const asAgent = (tool: string, input: Record<string, unknown>) =>
  said(
    tade.answerAgentTool({
      run: 'r1' as never,
      task: OWN.task as never,
      cwd: root,
      tool,
      input,
      callId: 'c1',
    }),
  )
const as = (caller: Caller, tool: string, input: Record<string, unknown>) =>
  said(host.call(tool, input, { caller, tade: window }))

/** The second project's words in an answer that were not in the question. */
function leaked(answer: string, input: Record<string, unknown>): string[] {
  const asked = JSON.stringify(input).toLowerCase()
  const text = answer.toLowerCase()
  return [...WORDS, otherRoot.toLowerCase()].filter(
    (word) => text.includes(word) && !asked.includes(word),
  )
}

describe('an agent, asking every tool it has', () => {
  it('has every extension’s tools to ask, each one ready', () => {
    const waiting = host.list().filter((one) => one.state !== 'ready')
    expect(waiting.map((one) => `${one.name}: ${one.problem}`)).toEqual([])
    expect(specs.length).toBeGreaterThan(30)
  })

  it('is never told a word of another project, whether or not they are linked', async () => {
    const leaks: string[] = []
    // Each tool both ways before the next: what an agent is asked with below is written in its
    // own project's journal by the tools at the end, and is its own words when read back.
    for (const spec of specs) {
      for (const linked of [false, true]) {
        if (!linked && spec.name in LEFT_WITHOUT_LINKS) continue
        link(linked ? {} : null)
        for (const input of inputsFor(spec)) {
          const answer = await asAgent(spec.name, input)
          const words = leaked(answer, input)
          if (words.length > 0) {
            leaks.push(
              `${spec.name}${linked ? ', linked,' : ''} ${JSON.stringify(input)} said ${words.join(', ')}: ${answer.slice(0, 300)}`,
            )
          }
        }
      }
    }
    link(null)
    expect(leaks).toEqual([])
  }, 600_000)

  it('is refused another project in the same words as one that never was', async () => {
    const naming = specs.filter(
      (spec) => 'project' in ((spec.parameters.properties ?? {}) as Record<string, Schema>),
    )
    expect(naming.length).toBeGreaterThan(5)
    for (const spec of naming) {
      const [needed = {}] = inputsFor(spec)
      const there = await asAgent(spec.name, { ...needed, project: OTHER.project })
      const never = await asAgent(spec.name, { ...needed, project: 'nowhere' })
      expect(`${spec.name}: ${there}`).toBe(`${spec.name}: there is no such project here`)
      expect(never).toBe(there)
    }
  })

  it('has a connection only where the person turned it on for its project', async () => {
    const tools = ['notion_search', 'notion_page', 'confluence_search', 'mcp_ferry_look']
    const offered = () =>
      host
        .specs('agent', OWN.project)
        .map((one) => one.name)
        .filter((one) => tools.includes(one))
    expect(offered().sort()).toEqual([...tools].sort())
    link({})
    expect(offered()).toEqual([])
    expect(host.agentPrompt({ name: OWN.project, root })).not.toContain('notion')
    for (const tool of tools)
      expect(await asAgent(tool, { query: 'plain', page: '77' })).toContain('is not turned on')
    // Turned on, it reads everything the sign-in can, and only that one.
    link({ connections: ['notion', 'ferry'] })
    expect(offered().sort()).toEqual(['mcp_ferry_look', 'notion_page', 'notion_search'])
    expect(await asAgent('notion_search', { query: 'plain' })).toContain('brouhaha')
    expect(await asAgent('mcp_ferry_look', {})).toContain('brouhaha')
    expect(await asAgent('confluence_search', { query: 'plain' })).toContain('is not turned on')
    // Nobody but an agent is held to it.
    for (const caller of [{ kind: 'orchestrator' }, { kind: 'you' }] as const)
      expect(await as(caller, 'confluence_search', { query: 'plain' })).toContain('brouhaha')
    link(null)
  })

  it('is answered from its own project’s repositories and notes where it has links', async () => {
    const ask = () => asAgent('knowledge_ask', { question: 'plain' })
    const before = await ask()
    for (const word of ['pears', 'plums', 'snollygoster', 'widdershins', 'lollygag', 'brouhaha'])
      expect(before).toContain(word)
    link({})
    const after = await ask()
    expect(after).toContain('pears')
    expect(after).toContain('plums')
    expect(leaked(after, {})).toEqual([])
    expect(await asAgent('knowledge_ask', { question: 'plain', repos: [OTHER.repo] })).toBe(
      'there is no such repository here',
    )
    // What was turned on for it is in the answer too, and the orchestrator has all of it.
    link({ connections: ['notion'] })
    expect(await ask()).toContain('brouhaha')
    const all = await as({ kind: 'orchestrator' }, 'knowledge_ask', { question: 'plain' })
    expect(all).toContain('snollygoster')
    link(null)
  })

  it('is told nothing of another project before it starts', () => {
    const told = host.agentPrompt({ name: OWN.project, root })
    expect(leaked(told, {})).toEqual([])
    expect(told).toContain(OWN.slug)
  })
})

describe('everybody else', () => {
  // Also what shows the words above are really there to be found.
  it.each<[string, Record<string, unknown>, string]>([
    ['review_list', { who: 'both' }, 'periwinkle'],
    ['review_show', { review: OTHER.review }, 'periwinkle'],
    ['review_findings', {}, 'bumblefoot'],
    ['jev_grep', { question: 'what ran?', source: 'journal', keep: 0, limit: 2_000 }, 'marzipan'],
    ['jev_findings', {}, 'thistledown'],
    ['done_gate_status', {}, 'skulduggery'],
    ['sentry_issues', { project: OTHER.project }, 'gallimaufry'],
    ['sentry_issue', { issue: OTHER.issue }, 'gallimaufry'],
    ['sentry_events', { dataset: 'errors', project: OTHER.project }, 'gallimaufry'],
    ['sentry_trace', { trace: ownFor('trace') }, 'gallimaufry'],
    ['checks_list', { project: OTHER.project }, 'quagmire'],
  ])('is still answered about every project: %s', async (tool, input, word) => {
    expect(await as({ kind: 'orchestrator' }, tool, input)).toContain(word)
    expect(await as({ kind: 'you' }, tool, input)).toContain(word)
  })

  it('is told who has the machine, whoever they are but an agent', async () => {
    for (const caller of [{ kind: 'orchestrator' }, { kind: 'you' }] as const) {
      // A run turned away keeps its place in the checkout's queue for whoever asked
      // (`turn.ts`), and the next to ask is told of that instead: each starts with none.
      rmSync(runQueueDir(recordsDir(home, OWN.project)), { recursive: true, force: true })
      expect(await as(caller, 'checks_run', { project: OWN.project })).toContain('taradiddle')
    }
    rmSync(runQueueDir(recordsDir(home, OWN.project)), { recursive: true, force: true })
  })

  it('is told who has the machine where they pressed a task’s own button', async () => {
    const pressed: Caller = {
      kind: 'agent',
      task: OWN.task,
      project: OWN.project,
      cwd: root,
      pressed: true,
    }
    expect(await as(pressed, 'checks_run', {})).toContain('taradiddle')
    expect(await asAgent('checks_run', {})).toContain('another run')
  })
})

describe('a tool added later', () => {
  it('is one these tests call, wherever it is written', () => {
    const packages = fileURLToPath(new URL('../../', import.meta.url))
    const sources = [
      join(packages, 'cli', 'src'),
      ...readdirSync(join(packages, 'extensions'), { withFileTypes: true })
        .filter((one) => one.isDirectory())
        .map((one) => join(packages, 'extensions', one.name, 'src')),
    ]
    const called = new Set(specs.map((spec) => spec.name))
    const offered = sources.flatMap((dir) =>
      readdirSync(dir)
        .filter((file) => file.endsWith('.ts'))
        .flatMap((file) => [
          ...readFileSync(join(dir, file), 'utf8').matchAll(
            /\bname: '([a-z]+(?:_[a-z]+)+)',[\s\S]*?\n\s+for: \[([^\]]*)\]/g,
          ),
        ])
        .filter((one) => one[2]?.includes("'agent'"))
        .map((one) => one[1] ?? ''),
    )
    expect(offered.length).toBeGreaterThan(20)
    expect(offered.filter((name) => !called.has(name))).toEqual([])
  })
})
