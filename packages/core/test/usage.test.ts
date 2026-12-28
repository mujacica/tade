import { describe, expect, it } from 'vitest'
import { DEFAULT_URGENCY, type EventType, type TadeEvent } from '../src/events.ts'
import { USAGE_EVENTS, type UsageReport, usageFrom } from '../src/usage.ts'

const NOW = Date.parse('2026-12-27T21:00:00.000Z')
const DAY = 86_400_000

function line(
  type: EventType,
  daysAgo: number,
  detail: Record<string, unknown> = {},
  over: Partial<TadeEvent> = {},
): TadeEvent {
  return {
    seq: 1,
    ts: new Date(NOW - daysAgo * DAY).toISOString(),
    type,
    urgency: 'trace',
    task: null,
    lane: null,
    run: null,
    detail,
    ...over,
  }
}

function measure(report: UsageReport, feature: string, id: string) {
  const found = report.features
    .find((one) => one.id === feature)
    ?.measures.find((one) => one.id === id)
  expect(found, `${feature}/${id}`).toBeDefined()
  return found!
}

describe('the feature usage fold', () => {
  it('counts each kind of use in the 0–30 and 31–90 day windows', () => {
    const report = usageFrom(
      [
        line('panel_opened', 1, { panel: 'evaluations', surface: 'tui' }),
        line('panel_opened', 2, { panel: 'evaluations', surface: 'away' }),
        line('panel_opened', 45, { panel: 'settings', category: 'voice', surface: 'tui' }),
        line('panel_opened', 45, { panel: 'branches', surface: 'away' }),
        line('tool_call', 1, { tool: 'tade_template_use' }),
        line('task_created', 45, { persona: 'researcher' }),
        line('schedule_fired', 1, { times: 3 }),
        line('watch_checked', 45, { quiet: 2 }),
        line('leftovers_reported', 1, { items: [{ task: 'a/one' }, { task: 'a/two' }] }),
        line('web_asked', 1, { tool: 'ask' }),
        line('said', 1, { text: 'Please open Evaluations and Settings.' }),
        line('panel_opened', 120, { panel: 'evaluations', surface: 'tui' }),
      ],
      NOW,
    )

    expect(measure(report, 'evaluations', 'opens')).toMatchObject({
      recent: 2,
      previous: 0,
      total: 3,
    })
    expect(measure(report, 'settings', 'opens')).toMatchObject({ recent: 0, previous: 1, total: 1 })
    expect(measure(report, 'voice', 'opens')).toMatchObject({ recent: 0, previous: 1, total: 1 })
    expect(measure(report, 'branches', 'opens')).toMatchObject({ recent: 0, previous: 1, total: 1 })
    expect(measure(report, 'templates', 'tools')).toMatchObject({
      recent: 1,
      previous: 0,
      total: 1,
    })
    expect(measure(report, 'personas', 'tasks')).toMatchObject({ recent: 0, previous: 1, total: 1 })
    expect(measure(report, 'schedules', 'fired')).toMatchObject({
      recent: 3,
      previous: 0,
      total: 3,
    })
    expect(measure(report, 'schedules', 'looks')).toMatchObject({
      recent: 0,
      previous: 3,
      total: 3,
    })
    expect(measure(report, 'proposed-work', 'reports')).toMatchObject({
      recent: 2,
      previous: 0,
      total: 2,
    })
    expect(measure(report, 'away', 'asks')).toMatchObject({ recent: 1, previous: 0, total: 1 })
    expect(measure(report, 'away', 'opens')).toMatchObject({ recent: 1, previous: 1, total: 2 })
    expect(measure(report, 'evaluations', 'mentions')).toMatchObject({
      recent: 1,
      previous: 0,
      total: 1,
    })
    expect(report.panels.find((one) => one.id === 'evaluations')).toMatchObject({
      recent: 2,
      previous: 0,
      total: 3,
    })
  })

  it('uses the exact window boundaries and ignores malformed panel names', () => {
    const report = usageFrom(
      [
        line('panel_opened', 30, { panel: 'settings' }),
        line('panel_opened', 30.000_001, { panel: 'settings' }),
        line('panel_opened', 90, { panel: 'settings' }),
        line('panel_opened', 90.000_001, { panel: 'settings' }),
        line('panel_opened', 1, { panel: '' }),
        line('panel_opened', 1, { panel: 'x'.repeat(201) }),
        line('panel_opened', 1, { panel: 'ok', times: 4 }),
      ],
      NOW,
    )
    expect(measure(report, 'settings', 'opens')).toMatchObject({
      recent: 1,
      previous: 2,
      total: 4,
    })
    expect(report.panels.find((one) => one.id === 'ok')).toMatchObject({
      recent: 4,
      previous: 0,
      total: 4,
    })
    expect(report.panels.some((one) => one.id === '')).toBe(false)
  })

  it('reads the remaining ledger signals and skips counts that cannot be made', () => {
    const report = usageFrom(
      [
        line('template_used', 1, { tasks: ['app/one', 'app/two'] }),
        line('task_created', 1, { template: 'fix-a-bug' }),
        line('task_created', 1, { parked: true }),
        line('config_changed', 1, { path: 'surfaces.voice.muted' }),
        line('web_did', 1, { verb: 'branch' }),
        line('watch_found', 1, { watch: 'jev.review' }),
        line('lane_opened', 1),
        line('lane_opened', 1, {}, { task: 'chats/1' }),
        line('warning', 1, { message: 'remotes is ignored: machine links are gone' }),
        line('leftovers_reported', 1, { items: null }),
        line('panel_opened', 1, { panel: 'evaluations' }, { ts: 'not-a-date' }),
      ],
      NOW,
    )
    expect(measure(report, 'templates', 'uses')).toMatchObject({ recent: 2, total: 2 })
    expect(measure(report, 'templates', 'tasks')).toMatchObject({ recent: 1, total: 1 })
    expect(measure(report, 'proposed-work', 'parked')).toMatchObject({ recent: 1, total: 1 })
    expect(measure(report, 'voice', 'changes')).toMatchObject({ recent: 1, total: 1 })
    expect(measure(report, 'branches', 'away-acts')).toMatchObject({ recent: 1, total: 1 })
    expect(measure(report, 'jev', 'looks')).toMatchObject({ recent: 1, total: 1 })
    expect(measure(report, 'terminals', 'lanes')).toMatchObject({ recent: 1, total: 1 })
    expect(measure(report, 'chats', 'lanes')).toMatchObject({ recent: 1, total: 1 })
    expect(measure(report, 'remotes', 'warnings')).toMatchObject({ recent: 1, total: 1 })
    expect(measure(report, 'proposed-work', 'reports')).toMatchObject({ recent: 0, total: 0 })
    expect(measure(report, 'evaluations', 'opens')).toMatchObject({
      recent: 0,
      previous: 0,
      total: 1,
    })
  })

  it('marks panel figures as lower bounds only after a compaction dropped samples', () => {
    const opened = line('panel_opened', 1, { panel: 'evaluations' })
    const plain = usageFrom([opened], NOW)
    expect(plain.compacted).toBe(false)
    expect(plain.panels[0]?.sampled).toBe(true)

    const compacted = usageFrom(
      [
        opened,
        line('journal_compacted', 1, { dropped: 0 }),
        line('journal_compacted', 2, { dropped: 4 }),
      ],
      NOW,
    )
    expect(compacted.compacted).toBe(true)
    expect(compacted.panels[0]).toMatchObject({ recent: 1, sampled: true })
  })

  it('reads every type its signals need, including panel opens and compaction', () => {
    expect(DEFAULT_URGENCY.panel_opened).toBe('trace')
    expect(USAGE_EVENTS).toContain('panel_opened')
    expect(USAGE_EVENTS).toContain('journal_compacted')
    expect(USAGE_EVENTS).toContain('tool_call')
    expect(new Set(USAGE_EVENTS).size).toBe(USAGE_EVENTS.length)
  })
})
