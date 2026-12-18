import { readTaskFile, type Workbench } from '@tade/workbench'
import { describe, expect, it } from 'vitest'
import { type FakeTerminal, screenOf, until, windowUnderTest } from './harness.ts'

// A tool call the harness or Tade failed, from the moment its line is written: one parked
// proposal per kind in Tade's own repository, told to the orchestrator at once, however many
// agents hit it — and a fault the harness healed said, and never proposed. What declares a fault
// is each harness's (durable's `faultOf`), and what writes the line is the workbench's.

describe('the window, and a fault of the harness', () => {
  let terminal: FakeTerminal
  let client: Workbench
  let home: string
  let root: string
  const { start } = windowUnderTest((wired) => {
    terminal = wired.terminal
    client = wired.client
    home = wired.home
    root = wired.repo.root
  })

  const fault = (task: string, kind: string, healed = false) =>
    client.log.append({
      type: 'harness_fault',
      task,
      run: null,
      detail: { kind, harness: 'durable', tool: 'read', healed },
    })

  it('makes one proposal of a kind however many agents hit it, and tells the orchestrator once', async () => {
    terminal.columns = 120
    terminal.rows = 50
    const told: string[] = []
    let now = Date.parse('2026-12-17T12:00:00Z')
    await start({
      // This window runs from a checkout that is the project `app`: Tade's own repository.
      checkout: root,
      now: () => now,
      thinker: {
        ask: async () => 'ok',
        tell: async (text: string) => {
          told.push(text)
        },
      },
    })
    await until('the first frame', () => terminal.written.length > 0)

    await fault('app/refunds', 'image_unprepared')
    await fault('app/billing', 'image_unprepared')
    await fault('app/refunds', 'image_unprepared')
    now += 6_000
    await until('the orchestrator told', () =>
      told.some((text) => text.includes('image_unprepared')),
    )
    const said = told.find((text) => text.includes('image_unprepared')) ?? ''
    expect(said).toContain(
      '3 times in read on durable, by the agents on app/refunds and app/billing',
    )
    expect(said).toContain('parked as app/harness-fault-image-unprepared')
    const file = await readTaskFile(home, 'app/harness-fault-image-unprepared')
    expect(file?.parked).toBe(true)
    expect(client.runs()).toEqual([])

    // More of the same kind are counted on it, never proposed again.
    await fault('app/search', 'image_unprepared')
    now += 6_000
    await fault('app/search', 'tool_unavailable')
    now += 6_000
    await until('the other kind told', () => told.some((text) => text.includes('tool_unavailable')))
    expect(told.filter((text) => text.includes('image_unprepared'))).toHaveLength(1)
    expect(await readTaskFile(home, 'app/harness-fault-image-unprepared-2')).toBeNull()

    // A healed one is said on screen and never proposed.
    await fault('app/refunds', 'harness_error', true)
    await until('said on screen', () =>
      screenOf(terminal.written).some((row) => row.includes('and Tade healed it')),
    )
    now += 6_000
    expect(await readTaskFile(home, 'app/harness-fault-harness-error')).toBeNull()
  })

  it('makes no work where no project is Tade’s own repository, and says so once', async () => {
    const told: string[] = []
    let now = Date.parse('2026-12-17T12:00:00Z')
    await start({
      now: () => now,
      thinker: {
        ask: async () => 'ok',
        tell: async (text: string) => {
          told.push(text)
        },
      },
    })
    await until('the first frame', () => terminal.written.length > 0)
    await fault('app/refunds', 'tool_unavailable')
    now += 6_000
    await until('told', () => told.some((text) => text.includes('tool_unavailable')))
    expect(told.find((text) => text.includes('tool_unavailable'))).toContain(
      "No project open here is Tade's own repository",
    )
    expect(await readTaskFile(home, 'app/harness-fault-tool-unavailable')).toBeNull()
  })
})
