import { fileURLToPath } from 'node:url'
import {
  agentProject,
  type BriefItem,
  type ExtensionContext,
  HOOK_SECRETS,
  type Link,
  NO_SUCH_PROJECT,
  number,
  object,
  oneOf,
  string,
  type TadeExtension,
  type ToolContext,
} from '@tade/extensions-core'
import { asLookFailed, type Json, SentryApi, SentryError } from './api.ts'
import { findAccess, findCredentials, type SentryAccess } from './auth.ts'
import {
  issueDetails,
  issueList,
  ownSpans,
  rowsTable,
  seriesSummary,
  shortIdOf,
  traceTree,
} from './format.ts'

// Sentry: the errors, traces, logs and metrics of the projects Tade works on.
//
// The orchestrator uses it to answer "what broke overnight" and "what should
// we fix", and hands a fix to an agent with everything Sentry knows written
// into its worktree. Agents get the same reading tools, so an agent fixing an
// issue can pull the trace around it or the logs from that request itself.
// Changing an issue in Sentry is the orchestrator's alone, and only when asked.

const ROOT = fileURLToPath(new URL('..', import.meta.url))

function access(ctx: ExtensionContext): SentryAccess | { problem: string } {
  return findAccess({
    settings: ctx.settings,
    env: ctx.env,
    // Every project's, whoever asks: which sign-in reads Sentry is not the caller's to change.
    folders: ctx.roots?.() ?? ctx.projects.map((project) => project.root),
    now: ctx.now(),
    pasted: ctx.secret('token'),
  })
}

function api(ctx: ExtensionContext): SentryApi {
  const found = access(ctx)
  if ('problem' in found) throw new Error(found.problem)
  // A refusal says where the token came from, which may be another project's folder.
  const elsewhere =
    agentProject(ctx) !== null &&
    !ctx.projects.some((project) => found.from.startsWith(`${project.root}/`)) &&
    ctx.roots?.().some((root) => found.from.startsWith(`${root}/`))
  return new SentryApi(
    elsewhere ? { ...found, from: 'a .sentryclirc on this machine' } : found,
    ctx.fetch,
  )
}

/** The Sentry projects an agent's call may read — those its own reports to — or null for every one. */
function ownSlugs(ctx: ToolContext | ExtensionContext): string[] | null {
  const own = agentProject(ctx)
  if (own === null) return null
  // None listed is its own name, never no filter, which Sentry reads as every project.
  const listed = mapping(ctx)[own] ?? []
  return listed.length > 0 ? listed : [own]
}

/** Which Sentry projects each Tade project reports to, as the config says. */
function mapping(ctx: ExtensionContext): Record<string, string[]> {
  const configured = ctx.settings.projects
  if (!configured || typeof configured !== 'object') return {}
  return Object.fromEntries(
    Object.entries(configured as Record<string, unknown>).map(([project, slugs]) => [
      project,
      (Array.isArray(slugs) ? slugs : [slugs]).map(String).filter((slug) => slug !== ''),
    ]),
  )
}

/**
 * The Sentry projects a call is about. A Tade project is looked up in the
 * mapping, and is its own slug when it has none; anything else is taken as a
 * Sentry slug; with one project, that one. An agent's is its own project's,
 * and one of the Sentry projects that reports to where it names one.
 */
function slugsFor(
  ctx: ToolContext | ExtensionContext,
  said: unknown,
): { tade: string | null; slugs: string[] } {
  const map = mapping(ctx)
  const wanted = typeof said === 'string' && said !== '' ? said : null
  const own = agentProject(ctx)
  const mine = ownSlugs(ctx)
  if (own !== null && mine !== null) {
    if (wanted === null || wanted === own) return { tade: own, slugs: mine }
    if (mine.includes(wanted)) return { tade: own, slugs: [wanted] }
    throw new Error(NO_SUCH_PROJECT)
  }
  if (wanted) {
    if (map[wanted]) return { tade: wanted, slugs: map[wanted] }
    if (ctx.projects.some((project) => project.name === wanted))
      return { tade: wanted, slugs: [wanted] }
    const owner = Object.entries(map).find(([, slugs]) => slugs.includes(wanted))?.[0] ?? null
    return { tade: owner, slugs: [wanted] }
  }
  const [only] = ctx.projects
  if (ctx.projects.length === 1 && only)
    return { tade: only.name, slugs: map[only.name] ?? [only.name] }
  const all = [...new Set(Object.values(map).flat())]
  if (all.length > 0) return { tade: null, slugs: all }
  throw new Error(`which project? ${ctx.projects.map((project) => project.name).join(', ')}`)
}

/** An issue as it was said: a numeric id, a short id, or a link to it. */
export function issueIdOf(said: string): string {
  const trimmed = said.trim()
  // Short ids are capitals however they were said; a number is unchanged by that.
  return (/\/issues\/([\w-]+)\/?/.exec(trimmed)?.[1] ?? trimmed).toUpperCase()
}

const DATASETS: Record<string, { dataset: string; fields: string[]; sort?: string }> = {
  errors: {
    dataset: 'errors',
    fields: [
      'issue',
      'title',
      'project',
      'timestamp',
      'level',
      'culprit',
      'count()',
      'last_seen()',
    ],
    sort: '-last_seen()',
  },
  spans: {
    dataset: 'spans',
    fields: [
      'id',
      'trace',
      'span.op',
      'span.description',
      'span.duration',
      'transaction',
      'project',
      'timestamp',
    ],
    sort: '-timestamp',
  },
  logs: { dataset: 'logs', fields: ['timestamp', 'severity', 'message', 'trace', 'project'] },
  metrics: {
    dataset: 'tracemetrics',
    fields: ['timestamp', 'metric.name', 'metric.type', 'value', 'project', 'trace'],
  },
}

const project = string(
  'the Tade project, or a Sentry project slug; left out, the project you are in',
)
const issue = string('the issue: its short id (SHOP-1A), its number, or a link to it')
const period = string('how far back: 1h, 24h, 14d, 90d')

function link(title: string, url: string): Link {
  return { title, url }
}

/** What an agent fixing an issue is told, however it came to be started. */
function fixPrompt(shortId: string, title: string): string {
  return [
    `Fix Sentry issue ${shortId}: ${title}.`,
    'Everything Sentry knows about it is in the context file Tade left with this task: the stack trace, the frame in your code that matters, what happened before, the request and the trace.',
    'Find the cause rather than guarding the symptom, add a test that fails without the fix, and commit with',
    `"Fixes ${shortId}" in the message so Sentry resolves it when it is released.`,
    'sentry_issue, sentry_trace and sentry_events read more from Sentry if you need it.',
  ].join(' ')
}

/**
 * How far before one look the next starts. Sentry takes a moment to take an
 * event in, so an issue can be first seen just before a look and arrive after
 * it; Tade knows which issues it has found, so looking twice costs nothing.
 */
const OVERLAP_MS = 10 * 60_000

/** An issue, where it is in one of `within`: elsewhere and nowhere are said alike. */
async function issueWithin(
  sentry: SentryApi,
  id: string,
  within: readonly string[] | null,
): Promise<Json> {
  if (within === null) return sentry.issue(id)
  const none = `there is no such issue in the Sentry projects this one reports to (${within.join(', ')}); extensions.sentry.projects says which those are`
  const found = await sentry.issue(id).catch((err: unknown) => {
    throw err instanceof SentryError && err.status === 404 ? new Error(none) : err
  })
  const slug = (found.project as Json | undefined)?.slug
  if (typeof slug !== 'string' || !within.includes(slug)) throw new Error(none)
  return found
}

async function detailsOf(
  sentry: SentryApi,
  said: string,
  /** The Sentry projects it may be in: an agent's own, or null for any. */
  within: readonly string[] | null = null,
): Promise<{ issue: Json; text: string; links: Link[] }> {
  const found = await issueWithin(sentry, issueIdOf(said), within)
  const id = String(found.id ?? issueIdOf(said))
  const event = await sentry
    .event(id, 'recommended')
    .catch(() => sentry.event(id, 'latest').catch(() => ({})))
  const contexts = (event as Json).contexts as { trace?: { trace_id?: unknown } } | undefined
  const trace = typeof contexts?.trace?.trace_id === 'string' ? contexts.trace.trace_id : ''
  const traceUrl = trace ? sentry.webUrl(`/explore/traces/trace/${trace}/`) : null
  const links = [
    ...(typeof found.permalink === 'string' ? [link(shortIdOf(found), found.permalink)] : []),
    ...(traceUrl ? [link(`trace ${trace.slice(0, 8)}`, traceUrl)] : []),
  ]
  return { issue: found, text: issueDetails(found, event as Json, { trace: traceUrl }), links }
}

/** How an issue came back, in Sentry's words: `regressed` after it was resolved, `escalating` past its usual rate. */
const CAME_BACK = ['regressed', 'escalating'] as const

/**
 * The key of an issue that came back: the issue, how, and which time — the
 * id of Sentry's own record of it coming back where the issue lists its
 * activity (`set_regression`, `set_escalating`), the day it was last seen
 * where it does not. Each time it comes back is one finding, and a look that
 * sees the same return twice finds nothing new.
 */
export function cameBackKey(issue: Json, how: (typeof CAME_BACK)[number]): string {
  const id = String(issue.id ?? shortIdOf(issue))
  const type = how === 'regressed' ? 'set_regression' : 'set_escalating'
  const activity = Array.isArray(issue.activity) ? (issue.activity as Json[]) : []
  const last = activity.find((one) => one?.type === type && one.id !== undefined)
  const when =
    last !== undefined
      ? String(last.id)
      : typeof issue.lastSeen === 'string'
        ? issue.lastSeen.slice(0, 10)
        : 'once'
  return `${id}:${how}@${when}`
}

/** The key of issues found together in one trace: `trace:<id>`, the issues in `covers`. */
const TRACE_KEY = 'trace:'

/**
 * The issues of one look, grouped by a trace they share: one Explore query of
 * which traces each issue's events are in, and issues joined wherever two
 * share one. In the order Sentry listed them; an issue in no trace with
 * another is a group of its own (`trace: null`).
 *
 * **One freeze is one finding.** On 28 Dec a Mac app hang made 21 issues in
 * one session, all in trace f6178011; each was proposed on its own, two a
 * look, for hours. Asked only where there are two issues to group.
 */
export async function sameTrace(
  sentry: SentryApi,
  slugs: readonly string[],
  issues: readonly Json[],
): Promise<{ trace: string | null; issues: Json[] }[]> {
  const idOf = (one: Json) => String(one.id ?? shortIdOf(one))
  if (issues.length < 2) return issues.map((one) => ({ trace: null, issues: [one] }))
  const rows = await sentry.events({
    dataset: 'errors',
    fields: ['issue.id', 'trace', 'count()'],
    query: `issue.id:[${issues.map(idOf).join(',')}]`,
    period: '14d',
    limit: 100,
    projects: slugs,
  })
  // Each issue's first trace it shares, by union over the rows.
  const traceOf = new Map<string, string>()
  const joined = new Map<string, string>()
  const root = (id: string): string => {
    const up = joined.get(id)
    return up === undefined || up === id ? id : root(up)
  }
  for (const row of rows) {
    const id = String(row['issue.id'] ?? '')
    const trace = typeof row.trace === 'string' ? row.trace : ''
    if (id === '' || trace === '') continue
    const first = traceOf.get(trace)
    if (first === undefined) traceOf.set(trace, id)
    else if (root(first) !== root(id)) joined.set(root(id), root(first))
  }
  // The trace a group is known by: the first that joined two of its issues.
  const traceOfGroup = new Map<string, string>()
  for (const row of rows) {
    const id = String(row['issue.id'] ?? '')
    const trace = typeof row.trace === 'string' ? row.trace : ''
    const first = traceOf.get(trace)
    if (id === '' || first === undefined || first === id || traceOfGroup.has(root(id))) continue
    traceOfGroup.set(root(id), trace)
  }
  const groups = new Map<string, { trace: string | null; issues: Json[] }>()
  for (const one of issues) {
    const at = root(idOf(one))
    const group = groups.get(at) ?? { trace: traceOfGroup.get(at) ?? null, issues: [] }
    groups.set(at, group)
    group.issues.push(one)
  }
  return [...groups.values()]
}

/** Issues found together in one trace, as one finding: every short id in its title, each issue's link. */
function traceFinding(
  sentry: SentryApi,
  trace: string,
  issues: readonly Json[],
): { key: string; title: string; covers: string[]; links: Link[]; detail: string } {
  const ids = issues.map(shortIdOf)
  const first = issues[0] ?? {}
  return {
    key: `${TRACE_KEY}${trace}`,
    title: `${issues.length} issues in one trace (${ids.join(', ')}): ${String(first.title ?? '')}`,
    covers: issues.map((one) => String(one.id ?? shortIdOf(one))),
    links: [
      link(`trace ${trace.slice(0, 8)}`, sentry.webUrl(`/explore/traces/trace/${trace}/`)),
      ...issues.flatMap((one) =>
        typeof one.permalink === 'string' ? [link(shortIdOf(one), one.permalink)] : [],
      ),
    ],
    detail: issues.map((one) => `- ${shortIdOf(one)}: ${String(one.title ?? '')}`).join('\n'),
  }
}

/** What an agent on issues found together in one trace is told: the first in full, the rest by name. */
async function traceAgent(
  sentry: SentryApi,
  finding: { key: string; title: string; covers?: readonly string[]; detail?: string },
): Promise<{ title: string; prompt: string; context: string; links: Link[] }> {
  const trace = finding.key.slice(TRACE_KEY.length)
  const [first] = finding.covers ?? []
  if (first === undefined) throw new Error(`${finding.title} names no issue`)
  const details = await detailsOf(sentry, first)
  const shortId = shortIdOf(details.issue)
  const n = finding.covers?.length ?? 1
  return {
    title: `fix ${shortId} and ${n - 1} more`,
    prompt: [
      `Fix the ${n} Sentry issues of trace ${trace}: they happened together, so they are most likely one cause.`,
      'Everything Sentry knows about the first is in the context file Tade left with this task, with the rest listed under it.',
      'Find the cause rather than guarding the symptom, add a test that fails without the fix, and commit with',
      `"Fixes <SHORT-ID>" in the message for each one it fixes, so Sentry resolves them when it is released.`,
      'sentry_issue, sentry_trace and sentry_events read more from Sentry if you need it.',
    ].join(' '),
    context: `${details.text}\n\n## The ${n} issues of trace ${trace}\n\n${finding.detail ?? finding.title}`,
    links: details.links,
  }
}

export const sentryExtension: TadeExtension = {
  name: 'sentry',
  title: 'Sentry',
  description:
    'Reads the errors, traces, logs and metrics your projects send to Sentry, and hands fixes to agents.',
  summary: 'Finds errors in production',
  icon: 'alert',
  workflow: [
    'Says what is breaking in production (sentry_issues, sentry_issue, sentry_trace).',
    'Turns an error into work (sentry_fix): an agent with the stack already in hand.',
    'Lets new errors find you: proposes a fix for each new or returning issue.',
    'Says something back — resolve, ignore, assign — only when you asked for it.',
    'The token is kept in `config.yaml`, which any agent you run can read.',
  ],
  root: ROOT,
  settings: [
    {
      key: 'token',
      kind: 'secret',
      env: ['SENTRY_AUTH_TOKEN', 'SENTRY_TOKEN'],
      envFrom: 'token_env',
      means: 'a user auth token (org:read, project:read, event:read, event:write)',
    },
    {
      key: 'org',
      kind: 'string',
      means: 'the Sentry organization slug (or $SENTRY_ORG, or sentry-cli’s default)',
      reach: {
        reach: 'asked',
        because: 'the organization is whose Sentry your token reads',
      },
    },
    {
      key: 'url',
      kind: 'string',
      means: 'your Sentry, when it is not sentry.io: a self-hosted one, or a local one you run',
      reach: {
        reach: 'asked',
        because: 'it is where Tade sends your Sentry token',
      },
    },
    {
      key: 'token_env',
      kind: 'string',
      means:
        'the environment variable the token is in, when it is not SENTRY_AUTH_TOKEN; whatever is there beats the pasted one',
      reach: {
        reach: 'asked',
        because: 'it says which credential Sentry is read with',
      },
    },
    {
      key: 'projects',
      kind: 'map',
      means:
        'which Sentry project slugs each Tade project reports to; a project not listed is its own slug',
      reach: {
        reach: 'asked',
        because:
          'it only says which of your Sentry projects a project reads, in the same organization with the same token',
      },
    },
    {
      key: HOOK_SECRETS.sentry.key,
      kind: 'secret',
      env: [HOOK_SECRETS.sentry.env],
      means: HOOK_SECRETS.sentry.means,
    },
    {
      key: 'brief',
      kind: 'boolean',
      unset: true,
      means: 'mention new issues in the brief (true unless set false)',
      reach: {
        reach: 'asked',
        because: 'it only says whether the brief counts the issues the extension already reads',
      },
    },
    {
      key: 'brief_query',
      kind: 'string',
      means:
        'which issues the brief counts, as a Sentry search (is:unresolved firstSeen:-24h unless set)',
      reach: {
        reach: 'asked',
        because:
          'it only says which of the issues it already reads the brief counts, as a search in the same Sentry',
      },
    },
  ],
  ready: (ctx) => {
    const found = access(ctx)
    return 'problem' in found ? found.problem : null
  },
  tools: [
    {
      name: 'sentry_issues',
      description:
        "List a project's Sentry issues: unresolved ones by default, newest activity first. Use sort 'new' and a query like 'is:unresolved firstSeen:-24h' for what is new, 'freq' for what happens most, 'user' for what affects most people. Each comes with its short id, how often and how recently it happened, and its link. Use it to answer what broke, and to decide what to fix.",
      parameters: object({
        project,
        query: string(
          "a Sentry search: 'is:unresolved', 'is:unresolved level:error', 'is:regressed', 'firstSeen:-24h', 'release:1.4.2'",
        ),
        sort: oneOf(
          ['date', 'new', 'freq', 'user', 'trends'],
          'the order: last seen, first seen, events, users, trending',
        ),
        period,
        limit: number('how many, up to 100; 25 unless said'),
      }),
      for: ['orchestrator', 'agent'],
      placesProject: true,
      run: async (input, ctx) => {
        const sentry = api(ctx)
        const { slugs } = slugsFor(ctx, input.project)
        const query = input.query ? String(input.query) : 'is:unresolved'
        const page = await sentry.issues({
          projects: slugs,
          query,
          sort: input.sort ? String(input.sort) : 'date',
          period: input.period ? String(input.period) : '14d',
          limit: Number(input.limit) > 0 ? Number(input.limit) : 25,
        })
        const all = sentry.webUrl(`/issues/?query=${encodeURIComponent(query)}`)
        return {
          text: `${page.items.length}${page.next ? '+' : ''} issue${page.items.length === 1 ? '' : 's'} in ${slugs.join(', ')} matching \`${query}\`:\n\n${issueList(page.items, ctx.now())}`,
          links: [link('all of them in Sentry', all)],
          data: page.items,
        }
      },
    },
    {
      name: 'sentry_issue',
      description:
        'Everything Sentry knows about one issue: what it is, how often and for whom, the release and environment, the exception with its stack trace and the most relevant frame of your own code, what happened just before (breadcrumbs), the request, tags, and the trace id to follow with sentry_trace.',
      parameters: object({ issue }, ['issue']),
      for: ['orchestrator', 'agent'],
      run: async (input, ctx) => {
        const details = await detailsOf(api(ctx), String(input.issue), ownSlugs(ctx))
        return { text: details.text, links: details.links, data: details.issue }
      },
    },
    {
      name: 'sentry_events',
      description:
        "Query Sentry's Explore data: errors, spans (performance), logs, or metrics. Filter with a Sentry search in query — 'trace:<id>' for everything in one request, 'span.op:db' for database spans, 'severity:error' for error logs, 'metric.name:checkout.duration'. Gives a table of rows.",
      parameters: object(
        {
          dataset: oneOf(['errors', 'spans', 'logs', 'metrics'], 'which data'),
          query: string('a Sentry search to filter the rows'),
          project,
          period,
          limit: number('how many rows, up to 100; 50 unless said'),
        },
        ['dataset'],
      ),
      for: ['orchestrator', 'agent'],
      placesProject: true,
      run: async (input, ctx) => {
        const sentry = api(ctx)
        const kind = DATASETS[String(input.dataset)] ?? DATASETS.errors
        if (!kind) throw new Error('no such dataset')
        const { slugs } = slugsFor(ctx, input.project)
        const rows = await sentry.events({
          dataset: kind.dataset,
          fields: kind.fields,
          ...(input.query ? { query: String(input.query) } : {}),
          period: input.period ? String(input.period) : '24h',
          ...(kind.sort ? { sort: kind.sort } : {}),
          limit: Number(input.limit) > 0 ? Number(input.limit) : 50,
          projects: slugs,
        })
        return { text: rowsTable(rows, kind.fields), data: rows }
      },
    },
    {
      name: 'sentry_trace',
      description:
        'One trace as a tree of spans with how long each took and where errors happened: the request an issue happened in, end to end, across services. Give it the trace id from sentry_issue or from a log line.',
      parameters: object({ trace: string('the trace id: 32 hex characters') }, ['trace']),
      for: ['orchestrator', 'agent'],
      run: async (input, ctx) => {
        const sentry = api(ctx)
        const id = String(input.trace).trim()
        const url = sentry.webUrl(`/explore/traces/trace/${id}/`)
        const mine = ownSlugs(ctx)
        const spans = await sentry.trace(id)
        return {
          text: traceTree(id, mine === null ? spans : ownSpans(spans, mine), url),
          links: [link(`trace ${id.slice(0, 8)}`, url)],
        }
      },
    },
    {
      name: 'sentry_stats',
      description:
        "How something moved over time: 'count()' of errors, 'p95(span.duration)' of a transaction, 'failure_rate()', 'count_unique(user)'. Says where it is now, its peak and low, with a sparkline. Use it to tell whether something got worse after a release.",
      parameters: object(
        {
          y_axis: string(
            "the aggregate: 'count()', 'p95(span.duration)', 'failure_rate()', 'count_unique(user)'",
          ),
          dataset: oneOf(['errors', 'spans', 'logs', 'metrics'], 'which data; spans unless said'),
          query: string('a Sentry search to narrow it'),
          project,
          period,
          interval: string('the size of each point: 5m, 1h, 1d'),
        },
        ['y_axis'],
      ),
      for: ['orchestrator', 'agent'],
      placesProject: true,
      run: async (input, ctx) => {
        const sentry = api(ctx)
        const kind = DATASETS[String(input.dataset ?? 'spans')] ?? DATASETS.spans
        const { slugs } = slugsFor(ctx, input.project)
        const points = await sentry.series({
          dataset: kind?.dataset ?? 'spans',
          yAxis: String(input.y_axis),
          ...(input.query ? { query: String(input.query) } : {}),
          period: input.period ? String(input.period) : '24h',
          interval: input.interval ? String(input.interval) : '1h',
          projects: slugs,
        })
        return { text: seriesSummary(String(input.y_axis), points), data: points }
      },
    },
    {
      name: 'sentry_update_issue',
      description:
        'Change an issue in Sentry: resolve it, ignore it, reopen it, or assign it. Only when the human has asked for exactly that.',
      parameters: object(
        {
          issue,
          status: oneOf(
            ['resolved', 'resolvedInNextRelease', 'unresolved', 'ignored'],
            'what it should become',
          ),
          assign: string('who to assign it to: an email, a username, or team:<slug>'),
        },
        ['issue'],
      ),
      for: ['orchestrator'],
      run: async (input, ctx) => {
        const sentry = api(ctx)
        const id = issueIdOf(String(input.issue))
        const numeric = String((await issueWithin(sentry, id, ownSlugs(ctx))).id ?? id)
        const change: Json = {
          ...(input.status ? { status: input.status } : {}),
          ...(typeof input.assign === 'string' ? { assignedTo: input.assign } : {}),
        }
        if (Object.keys(change).length === 0)
          throw new Error('say what to change: a status, or who to assign it to')
        const updated = await sentry.updateIssue(numeric, change)
        return {
          text: `${id} is now ${String(updated.status ?? input.status ?? 'updated')}${input.assign ? `, assigned to ${String(input.assign)}` : ''}.`,
        }
      },
    },
    {
      name: 'sentry_fix',
      description:
        "Start an agent on fixing a Sentry issue. It is given everything Sentry knows — the stack trace, the most relevant frame, breadcrumbs, request, tags, the trace — in its context file, the issue's link, and told to reproduce, fix, test, and commit with 'Fixes <SHORT-ID>' so Sentry resolves it on release. Add what you know that Sentry does not in note.",
      parameters: object(
        {
          issue,
          project: string('the Tade project the fix belongs in, when the issue does not say'),
          note: string(
            'what else the agent should know: what you or the human think the cause is, what not to touch',
          ),
        },
        ['issue'],
      ),
      for: ['orchestrator'],
      run: async (input, ctx) => {
        if (!ctx.tade) throw new Error('starting an agent needs the Tade window open')
        const sentry = api(ctx)
        const details = await detailsOf(sentry, String(input.issue), ownSlugs(ctx))
        const shortId = shortIdOf(details.issue)
        const slug = String((details.issue.project as Json | undefined)?.slug ?? '')
        const tade = input.project ? String(input.project) : slugsFor(ctx, slug || null).tade
        if (!tade)
          throw new Error(
            `which project does ${shortId} belong in? ${ctx.projects.map((one) => one.name).join(', ')}`,
          )
        const started = await ctx.tade.startAgent({
          project: tade,
          title: `fix ${shortId}`,
          prompt: fixPrompt(shortId, String(details.issue.title ?? '')),
          context: [input.note ? `> ${String(input.note)}\n` : '', details.text]
            .filter(Boolean)
            .join('\n'),
          links: details.links,
        })
        return {
          text: `Started ${started.task} on ${shortId}, with the stack trace and breadcrumbs in its context.`,
          links: details.links,
          data: started,
        }
      },
    },
  ],
  actions: [
    {
      id: 'new',
      title: 'New Sentry issues',
      press: 'Show',
      tool: 'sentry_issues',
      input: { query: 'is:unresolved firstSeen:-24h', sort: 'new', period: '24h' },
      project: true,
    },
    {
      id: 'unresolved',
      title: 'Unresolved Sentry issues',
      press: 'Show',
      tool: 'sentry_issues',
      input: { sort: 'freq' },
      project: true,
    },
  ],
  watches: [
    {
      id: 'new-errors',
      title: 'New Sentry errors',
      means:
        'starts an agent on each issue first seen since its last look, or that came back — regressed or escalating',
      every: '1h',
      about: 'repository',
      // It asks Sentry, so an offline machine holds it rather than letting it
      // find that out once an hour, against two endpoints, all night.
      network: true,
      // Where the Sentry internal integration's webhooks reach this machine
      // (/hooks/sentry), a new issue or one that came back makes it look now.
      // The delivery names no project, so every schedule of it looks — each
      // at its own projects — and the hourly look stays, for the one missed.
      doorbell: { source: 'sentry', events: ['issue.created', 'issue.unresolved'] },
      input: object({
        query: string(
          "a Sentry search narrowing what counts, like 'level:error' or '!culprit:*vendor*'; every unresolved issue unless said",
        ),
      }),
      check: async (ctx) => {
        const sentry = api(ctx)
        const { slugs } = slugsFor(ctx, ctx.watching.name)
        // Nothing that was already there when it was turned on is new.
        const from = ctx.since && !Number.isNaN(Date.parse(ctx.since)) ? ctx.since : ctx.turnedOn
        const narrower = typeof ctx.input.query === 'string' ? ctx.input.query.trim() : ''
        const query = ['is:unresolved', narrower, `firstSeen:>=${from}`].filter(Boolean).join(' ')
        const page = await sentry
          .issues({ projects: slugs, query, sort: 'new', period: '14d', limit: 25 })
          .catch((err: unknown) => {
            throw asLookFailed(err)
          })
        const links = (found: Json) =>
          typeof found.permalink === 'string'
            ? { links: [link(shortIdOf(found), found.permalink)] }
            : {}
        // What came back since the last look (design §8.6): an issue that was
        // resolved and happened again, or one happening far more than it did.
        // Its list carries no record of the return, so each is read whole —
        // a handful at most — for the key that tells one return from the next.
        const back: { key: string; title: string; links?: Link[] }[] = []
        for (const how of CAME_BACK) {
          const came = await sentry
            .issues({
              projects: slugs,
              query: ['is:unresolved', `is:${how}`, narrower, `lastSeen:>=${from}`]
                .filter(Boolean)
                .join(' '),
              sort: 'date',
              period: '14d',
              limit: 10,
            })
            .catch((err: unknown) => {
              throw asLookFailed(err)
            })
          for (const listed of came.items) {
            const whole = await sentry
              .issue(String(listed.id ?? shortIdOf(listed)))
              .catch((err: unknown) => {
                throw asLookFailed(err)
              })
            back.push({
              key: cameBackKey(whole, how),
              title: `${shortIdOf(listed)} ${how}: ${String(listed.title ?? '')}`,
              ...links(listed),
            })
          }
        }
        // Issues that share a trace are one thing that went wrong: one finding.
        const together = await sameTrace(sentry, slugs, page.items).catch((err: unknown) => {
          throw asLookFailed(err)
        })
        return {
          found: [
            ...together.map((group) =>
              group.issues.length === 1 || group.trace === null
                ? group.issues.map((found) => ({
                    key: String(found.id ?? shortIdOf(found)),
                    title: `${shortIdOf(found)}: ${String(found.title ?? '')}`,
                    ...links(found),
                  }))
                : [traceFinding(sentry, group.trace, group.issues)],
            ),
            ...back,
          ].flat(),
          since: new Date(Math.max(Date.parse(from), ctx.now() - OVERLAP_MS)).toISOString(),
        }
      },
      agent: async (finding, ctx) => {
        const sentry = api(ctx)
        if (finding.key.startsWith(TRACE_KEY)) return traceAgent(sentry, finding)
        const details = await detailsOf(sentry, finding.key.split(':')[0] ?? finding.key)
        const shortId = shortIdOf(details.issue)
        return {
          title: `fix ${shortId}`,
          prompt: fixPrompt(shortId, String(details.issue.title ?? '')),
          context: details.text,
          links: details.links,
        }
      },
    },
  ],
  brief: async (ctx) => {
    if (ctx.settings.brief === false) return []
    const sentry = api(ctx)
    const query =
      typeof ctx.settings.brief_query === 'string'
        ? ctx.settings.brief_query
        : 'is:unresolved firstSeen:-24h'
    const map = mapping(ctx)
    const items: BriefItem[] = []
    for (const one of ctx.projects) {
      const slugs = map[one.name] ?? (Object.keys(map).length === 0 ? [one.name] : [])
      if (slugs.length === 0) continue
      const page = await sentry
        .issues({ projects: slugs, query, sort: 'new', period: '24h', limit: 100 })
        .catch(() => null)
      const count = page?.items.length ?? 0
      if (count === 0) continue
      items.push({
        said: `Sentry has ${count}${page?.next ? '+' : ''} new issue${count === 1 ? '' : 's'} in ${one.name}`,
        ask: `Look at the new Sentry issues in ${one.name} and tell me which are worth fixing first, and why`,
        links: [
          link(
            `new issues in ${one.name}`,
            sentry.webUrl(`/issues/?query=${encodeURIComponent(query)}`),
          ),
        ],
      })
    }
    return items
  },
  orchestrator: (ctx) => {
    const map = mapping(ctx)
    const mapped = Object.entries(map)
      .filter(
        ([tade]) => ctx.projects.length === 0 || ctx.projects.some((one) => one.name === tade),
      )
      .map(([tade, slugs]) => `${tade} → ${slugs.join(', ')}`)
      .join('; ')
    return [
      `Errors, traces, logs and metrics from Sentry${mapped ? ` (${mapped})` : ''}.`,
      'For "what broke" or "check Sentry", call sentry_issues (sort new, query is:unresolved firstSeen:-24h for what is new) and summarise: how many, the few that matter and why — frequency, users affected, how recent, whether it is in your own code.',
      'For one issue, sentry_issue. To decide what to fix, weigh events, users and recency, and say which you would fix first.',
      'To fix one, sentry_fix: it starts an agent with the stack trace and everything else in its context, so do not retell it.',
      'To have new errors fixed as they come, turn on the watch sentry.new-errors with tade_schedule, when asked to.',
      'Always give issues by short id with their link, so they can be opened.',
      'Never resolve, ignore or assign an issue unless asked to; that is sentry_update_issue.',
    ].join(' ')
  },
  agents: (ctx, project) => {
    const slugs = mapping(ctx)[project.name] ?? [project.name]
    return [
      `${project.name} reports its errors to Sentry (${slugs.join(', ')}).`,
      'If your task’s context file is about a Sentry issue, it has the stack trace, the relevant frame, breadcrumbs and the trace id — start there.',
      'sentry_issue fetches an issue, sentry_trace the request around it, sentry_events the logs or spans (query trace:<id> for one request), sentry_stats how something moved over time.',
      'When a commit fixes a Sentry issue, put "Fixes <SHORT-ID>" in its message so Sentry resolves it on release.',
    ].join(' ')
  },
  linkers: (ctx) => {
    const found = access(ctx)
    if ('problem' in found) return []
    const slugs = [
      ...new Set([...Object.values(mapping(ctx)).flat(), ...ctx.projects.map((one) => one.name)]),
    ]
    const prefixes = slugs
      .map((slug) => slug.toUpperCase().replace(/[^A-Z0-9]+/g, '-'))
      .filter(Boolean)
    if (prefixes.length === 0) return []
    const sentry = new SentryApi(found, ctx.fetch)
    return [
      {
        pattern: `\\b(?:${prefixes.map((prefix) => prefix.replace(/[-]/g, '\\-')).join('|')})-[0-9A-Z]{1,10}\\b`,
        url: sentry.webUrl('/issues/?query=$&'),
      },
    ]
  },
  setup: (ctx) => {
    const found = findCredentials({
      settings: ctx.settings,
      env: ctx.env,
      folders: ctx.projects.map((project) => project.root),
      now: ctx.now(),
      pasted: ctx.secret('token'),
    })
    const variable = found.tokenVariable ?? 'SENTRY_AUTH_TOKEN'
    return {
      guide: [
        found.token
          ? `**Token:** in use from ${found.token.from}.`
          : `**Token:** create a user auth token with the scopes \`org:read\`, \`project:read\`, \`event:read\` and \`event:write\`, and paste it below. Or run \`sentry-cli login\` (it keeps one in \`~/.sentryclirc\`, where Tade reads it), or \`export ${variable}=…\` in your shell, which wins over anything pasted.`,
        found.org
          ? `**Organization:** ${found.org}.`
          : '**Organization:** type its slug below — the part after `sentry.io/organizations/` — or, with a token, choose from the ones it can see.',
        '**Projects:** a Tade project reports to the Sentry project with the same name. Where the names differ, add a row for it and put its Sentry projects beside it — as many as it reports to.',
        '**Your own Sentry:** leave Sentry empty for sentry.io; for a self-hosted or local one, give its address.',
        `**Webhooks, on a Tade Server:** in Sentry, Settings › Developer Settings › Custom Integrations › Create New Integration › Internal Integration. Webhook URL \`https://<the server's name>/hooks/sentry\`, Alert Rule Action off, permissions Issue & Event: Read, and the webhook **issue** ticked. Save, then paste its Client Secret below (or \`export ${HOOK_SECRETS.sentry.env}=…\`). A new or regressed issue then makes the new-errors watch look at once; without it, it still looks on its own clock.`,
      ],
      fields: [
        {
          key: 'token',
          label: 'Auth token',
          kind: 'secret',
          placeholder: 'sntryu_…',
          help: '$SENTRY_AUTH_TOKEN wins when it is set',
        },
        {
          key: 'org',
          label: 'Organization',
          kind: 'text',
          placeholder: found.org ?? 'acme',
          help: 'its name in the address of your Sentry pages',
          ...(found.token
            ? {
                choices: async (asked: typeof ctx) => {
                  const response = await asked.fetch(`${found.url}/api/0/organizations/`, {
                    headers: { authorization: `Bearer ${found.token?.value ?? ''}` },
                    signal: AbortSignal.timeout(15_000),
                  })
                  if (!response.ok) return []
                  const orgs = (await response.json()) as { slug?: unknown }[]
                  return orgs.map((org) => String(org.slug ?? '')).filter(Boolean)
                },
              }
            : {}),
        },
        {
          key: 'projects',
          label: 'Projects',
          kind: 'map',
          keys: 'projects',
          several: true,
          placeholder: 'its Sentry projects',
          help: 'only where a Sentry project is called something else',
        },
        {
          key: 'url',
          label: 'Sentry',
          kind: 'text',
          placeholder: 'https://sentry.io',
          help: 'only for a Sentry you run yourself',
        },
        {
          key: HOOK_SECRETS.sentry.key,
          label: 'Webhook client secret',
          kind: 'secret',
          help: `the internal integration's Client Secret; $${HOOK_SECRETS.sentry.env} wins when it is set`,
        },
        {
          key: 'brief',
          kind: 'flag',
          label: 'In the brief',
          help: 'say how many new issues there are',
        },
      ],
      links: [
        {
          title: 'Create an auth token',
          url: `${found.url.includes('sentry.io') ? 'https://sentry.io' : found.url}/settings/account/api/auth-tokens/`,
        },
        { title: 'Install sentry-cli', url: 'https://docs.sentry.io/cli/installation/' },
      ],
    }
  },
  harness: {
    durable: { skills: ['skills/fix-sentry-issue'] },
  },
}
