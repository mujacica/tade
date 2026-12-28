import { isChatTask } from './chat.ts'
import { type EventType, type TadeEvent, typeNow } from './events.ts'
import { leftoversIn } from './leftovers.ts'

// What the journal says about the features people use.
//
// This is the fold behind `tade usage`: the same 0–30 / 31–90 day windows as
// the prune ledger, with one measure for each kind of use rather than one
// misleading number per feature. It reads the journal only — no orchestrator
// store, no said.db, and no files outside Tade's home — and never prints the
// words a `said` line carries, only how many lines matched.
//
// Pure: events and `now` in, counts out. No I/O and no clock read.

const DAY = 86_400_000
export const USAGE_RECENT_DAYS = 30
export const USAGE_PREVIOUS_DAYS = 60

/** One kind of use, in the two windows and over everything still recorded. */
export interface UsageMeasure {
  id: string
  label: string
  recent: number
  previous: number
  total: number
  /**
   * Panel opens are trace samples (`SAMPLED_TYPES`). Once a compaction has
   * dropped samples, these figures are lower bounds, not a claim that nobody
   * opened the panel before the lines that remain.
   */
  sampled: boolean
}

export interface UsageFeature {
  id: string
  name: string
  measures: UsageMeasure[]
}

export interface UsageReport {
  recentDays: number
  previousDays: number
  /** Whether the journal says a compaction dropped samples. */
  compacted: boolean
  features: UsageFeature[]
  /** Every panel name, including ones no feature row knows about yet. */
  panels: UsageMeasure[]
}

type Weight = (event: TadeEvent) => number
type Predicate = (event: TadeEvent) => boolean

interface Signal {
  id: string
  label: string
  types: readonly EventType[]
  when?: Predicate
  weight?: Weight
  sampled?: boolean
}

interface Feature {
  id: string
  name: string
  signals: readonly Signal[]
}

const positive = (value: unknown): number =>
  typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : 1
const times: Weight = (event) => positive(event.detail.times)
const quiet: Weight = (event) =>
  1 +
  (typeof event.detail.quiet === 'number' &&
  Number.isInteger(event.detail.quiet) &&
  event.detail.quiet > 0
    ? event.detail.quiet
    : 0)
const items: Weight = (event) => leftoversIn(event).length
const tasks: Weight = (event) =>
  Array.isArray(event.detail.tasks)
    ? event.detail.tasks.filter((one) => typeof one === 'string').length
    : 1

const text = (value: unknown): string => (typeof value === 'string' ? value : '')
const tool = (event: TadeEvent): string => text(event.detail.tool)
const said = (event: TadeEvent): string => text(event.detail.text)
const path = (event: TadeEvent): string => text(event.detail.path)
const panel = (event: TadeEvent): string | null => {
  const name = text(event.detail.panel)
  return name.length > 0 && name.length <= 200 ? name : null
}
const category = (event: TadeEvent): string => text(event.detail.category)
const surface = (event: TadeEvent): string => text(event.detail.surface)

const on = (
  id: string,
  label: string,
  types: readonly EventType[],
  over: Pick<Signal, 'when' | 'weight' | 'sampled'> = {},
): Signal => ({ id, label, types, ...over })
const feature = (id: string, name: string, signals: readonly Signal[]): Feature => ({
  id,
  name,
  signals,
})
const toolOn = (id: string, pattern: RegExp, label = 'tool calls'): Signal =>
  on(id, label, ['tool_call'], { when: (event) => pattern.test(tool(event)) })
const saidOn = (pattern: RegExp): Signal =>
  on('mentions', 'mentions', ['said'], { when: (event) => pattern.test(said(event)) })
const panelOn = (names: readonly string[], id = 'opens', label = 'panel opens'): Signal =>
  on(id, label, ['panel_opened'], {
    sampled: true,
    when: (event) => {
      const name = panel(event)
      return name !== null && names.includes(name)
    },
  })
const webOn = (id: string, label: string, names: readonly string[]): Signal =>
  on(id, label, ['web_asked', 'web_did'], {
    when: (event) => names.includes(text(event.detail.verb) || text(event.detail.tool)),
  })
const configOn = (id: string, label: string, prefix: string): Signal =>
  on(id, label, ['config_changed'], { when: (event) => path(event).startsWith(prefix) })

// The rows are the approved prune ledger, plus Settings, whose opens were one
// of the holes that ledger named. A feature may share a signal with another:
// opening Settings › Voice is both a Settings open and a Voice open.
const FEATURES: readonly Feature[] = [
  feature('templates', 'Templates', [
    on('uses', 'template uses', ['template_used'], { weight: tasks }),
    on('tasks', 'tasks with a template', ['task_created'], {
      when: (event) => text(event.detail.template) !== '',
    }),
    toolOn('tools', /^tade_template/),
    panelOn(['workflow', 'templates']),
    saidOn(/\btemplates?\b/i),
  ]),
  feature('personas', 'Personas', [
    on('tasks', 'tasks with a persona', ['task_created'], {
      when: (event) => text(event.detail.persona) !== '',
    }),
    on('proposals', 'persona proposals and decisions', ['persona_proposed', 'persona_decided']),
    toolOn('tools', /^tade_persona/),
    panelOn(['personas']),
    saidOn(/\bpersonas?\b/i),
  ]),
  feature('evaluations', 'Evaluations', [
    panelOn(['evaluations']),
    toolOn('replays', /^jev_replay$/, 'jev_replay calls'),
    saidOn(/(\/evals?\b|\bevaluations?\b|\bjev_replay\b|\btade\s+eval\b)/i),
  ]),
  feature('settings', 'Settings', [
    panelOn(['settings']),
    on('changes', 'setting changes', ['config_changed']),
    saidOn(/\bsettings?\b/i),
  ]),
  feature('lessons', 'Lessons / skills', [
    on('reflections', 'reflections', ['reflected']),
    toolOn('proposals', /^tade_propose_(?:skill|check)$/, 'proposal calls'),
    panelOn(['skills', 'lessons']),
    saidOn(/\blessons?\b/i),
  ]),
  feature('proposed-work', 'Proposed work', [
    on('parked', 'parked tasks proposed', ['task_created'], {
      when: (event) => event.detail.proposed === true || event.detail.parked === true,
    }),
    on('reports', 'leftovers reported', ['leftovers_reported'], { weight: items }),
    on('decisions', 'proposal decisions', ['proposal_decided']),
    saidOn(/\b(proposed work|parked tasks?|leftovers?)\b/i),
  ]),
  feature('branches', 'Branches view', [
    panelOn(['branch', 'branches']),
    webOn('away-acts', 'away branch acts', ['branch']),
    saidOn(/\bbranches?\b/i),
  ]),
  feature('done-gate', 'Done-gate', [
    on('runs', 'gate runs', ['gate_checking']),
    on('verdicts', 'gate verdicts', ['gate_judged']),
    on('settled', 'gate decisions', ['gate_settled']),
    saidOn(/\bdone[- ]gate\b/i),
  ]),
  feature('jev', 'Jev watches', [
    toolOn('tools', /^jev_(?!replay$)/, 'Jev tool calls'),
    on('looks', 'Jev watch looks', ['watch_checked', 'watch_found'], {
      when: (event) => /jev/i.test(`${text(event.detail.watch)} ${text(event.detail.schedule)}`),
      weight: (event) => (typeNow(event.type) === 'watch_checked' ? quiet(event) : 1),
    }),
    saidOn(/\b(jev|judge|reviewer)\b/i),
  ]),
  feature('schedules', 'Schedules / watches', [
    on('fired', 'schedule runs', ['schedule_fired'], { weight: times }),
    on('looks', 'watch looks', ['watch_checked'], { weight: quiet }),
    on('findings', 'watch findings', ['watch_found']),
    saidOn(/\b(schedules?|watches?|automations?)\b/i),
  ]),
  feature('documents', 'Documents', [
    on('ready', 'documents ready', ['document_ready']),
    on('triaged', 'documents triaged', ['document_triaged']),
    on('answered', 'document answers', ['document_answered']),
    saidOn(/\bdocuments?\b/i),
  ]),
  feature('queue', 'Queue, efforts, plans', [
    on('started', 'queue starts', ['queue_started']),
    on('efforts', 'efforts named', ['effort_named']),
    on('plans', 'plans checked', ['plan_checked']),
    saidOn(/\b(queue|efforts?|plans?)\b/i),
  ]),
  feature('terminals', 'Terminals', [
    toolOn('tools', /^tade_terminal_/, 'terminal tool calls'),
    on('lanes', 'lanes opened without a task', ['lane_opened'], {
      when: (event) => event.task === null,
    }),
    panelOn(['terminal', 'terminals', 'shells']),
    saidOn(/\bterminals?\b/i),
  ]),
  feature('chats', 'Chats → threads', [
    toolOn('tools', /^tade_chat_/, 'chat tool calls'),
    on('lanes', 'chat and thread lanes opened', ['lane_opened'], {
      when: (event) => event.task !== null && isChatTask(event.task),
    }),
    panelOn(['chats', 'threads']),
    saidOn(/\bchats?\b/i),
  ]),
  feature('voice', 'Voice', [
    on('opens', 'panel opens', ['panel_opened'], {
      sampled: true,
      when: (event) =>
        panel(event) === 'voice' || (panel(event) === 'settings' && category(event) === 'voice'),
    }),
    webOn('away', 'away voice asks and acts', ['voice']),
    configOn('changes', 'voice setting changes', 'surfaces.voice'),
    saidOn(/\b(voice|transcription|dictation)\b/i),
  ]),
  feature('away', 'Away view / phone', [
    on('asks', 'away asks', ['web_asked']),
    on('acts', 'away acts', ['web_did']),
    on('opens', 'away panel opens', ['panel_opened'], {
      sampled: true,
      when: (event) => surface(event) === 'away' && panel(event) !== null,
    }),
    saidOn(/\b(away|web|phone|mobile)\b/i),
  ]),
  feature('unsampled', 'Unsampled MCP server', [
    toolOn('tools', /^mcp_unsampled_/, 'Unsampled tool calls'),
    saidOn(/\bunsampled\b/i),
  ]),
  feature('remotes', 'Remotes (machine links)', [
    on('events', 'remote events', [
      'remote_linked',
      'remote_unlinked',
      'remote_carried',
      'remote_synced',
      'carried_in',
      'server_unlinked',
    ]),
    on('warnings', 'gone-config warnings', ['warning', 'config_changed'], {
      when: (event) =>
        /remotes is ignored|machine links are gone|\bremotes\b/i.test(
          `${text(event.detail.message)} ${path(event)}`,
        ),
    }),
    saidOn(/\b(remotes?|machine links?)\b/i),
  ]),
  feature('knowledge', 'Knowledge, Notion, Confluence, answers', [
    toolOn(
      'tools',
      /^(?:mcp_(?:notion|confluence)_|knowledge_|answers?|notion_|confluence_)/,
      'tool calls',
    ),
    panelOn(['knowledge', 'notion', 'confluence', 'answers']),
    saidOn(/\b(knowledge|notion|confluence|answers?)\b/i),
  ]),
]

interface Counted {
  recent: number
  previous: number
  total: number
}
interface BoundSignal {
  feature: number
  measure: number
  signal: Signal
}

const BY_TYPE = new Map<string, BoundSignal[]>()
const EVENT_TYPES = new Set<EventType>(['journal_compacted'])
for (const [featureAt, oneFeature] of FEATURES.entries()) {
  for (const [measureAt, signal] of oneFeature.signals.entries()) {
    for (const type of signal.types) {
      const bound = BY_TYPE.get(type) ?? []
      bound.push({ feature: featureAt, measure: measureAt, signal })
      BY_TYPE.set(type, bound)
      EVENT_TYPES.add(type)
    }
  }
}

/** Every journal type the fold needs, for a reader that filters as it reads. */
export const USAGE_EVENTS: readonly EventType[] = [...EVENT_TYPES].sort()

/** Fold the feature ledger over the journal, in the prune document's windows. */
export function usageFrom(events: readonly TadeEvent[], now: number): UsageReport {
  const recentFrom = now - USAGE_RECENT_DAYS * DAY
  const previousFrom = now - (USAGE_RECENT_DAYS + USAGE_PREVIOUS_DAYS) * DAY
  const counts: Counted[][] = FEATURES.map((oneFeature) =>
    oneFeature.signals.map(() => ({ recent: 0, previous: 0, total: 0 })),
  )
  const panels = new Map<string, Counted>()
  let compacted = false

  const add = (into: Counted, weight: number, at: number): void => {
    if (!Number.isFinite(weight) || weight <= 0) return
    into.total += weight
    if (!Number.isFinite(at)) return
    if (at >= recentFrom && at <= now) into.recent += weight
    else if (at >= previousFrom && at < recentFrom) into.previous += weight
  }

  for (const event of events) {
    const type = typeNow(event.type)
    if (
      type === 'journal_compacted' &&
      typeof event.detail.dropped === 'number' &&
      Number.isFinite(event.detail.dropped) &&
      event.detail.dropped > 0
    ) {
      compacted = true
    }
    const at = Date.parse(event.ts)
    for (const bound of BY_TYPE.get(type) ?? []) {
      if (bound.signal.when !== undefined && !bound.signal.when(event)) continue
      const weight = bound.signal.weight?.(event) ?? 1
      add(
        counts[bound.feature]?.[bound.measure] ?? { recent: 0, previous: 0, total: 0 },
        weight,
        at,
      )
    }
    if (type === 'panel_opened') {
      const name = panel(event)
      if (name !== null) {
        const into = panels.get(name) ?? { recent: 0, previous: 0, total: 0 }
        panels.set(name, into)
        add(into, times(event), at)
      }
    }
  }

  const measure = (id: string, label: string, counted: Counted, sampled = false): UsageMeasure => ({
    id,
    label,
    ...counted,
    sampled,
  })
  return {
    recentDays: USAGE_RECENT_DAYS,
    previousDays: USAGE_PREVIOUS_DAYS,
    compacted,
    features: FEATURES.map((oneFeature, featureAt) => ({
      id: oneFeature.id,
      name: oneFeature.name,
      measures: oneFeature.signals.map((signal, measureAt) =>
        measure(
          signal.id,
          signal.label,
          counts[featureAt]?.[measureAt] ?? { recent: 0, previous: 0, total: 0 },
          signal.sampled === true,
        ),
      ),
    })),
    panels: [...panels.entries()]
      .map(([name, counted]) => measure(name, name, counted, true))
      .sort(
        (one, other) =>
          other.recent - one.recent ||
          other.previous - one.previous ||
          one.id.localeCompare(other.id),
      ),
  }
}
