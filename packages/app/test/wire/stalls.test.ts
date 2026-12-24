import type { Workbench } from '@tade/workbench'
import { describe, expect, it } from 'vitest'
import type { App } from '../../src/app.ts'
import type { AppState } from '../../src/model.ts'
import { type FakeTerminal, until, windowUnderTest } from './harness.ts'

// Work that has stopped moving, through the whole window: queued work waiting
// on a task somebody parked can never start, and that is found, written down
// once as a `stall_found` line, and told the orchestrator once — with the next
// thing said, since it has been waiting already — however many beats go by.
// What waits on it directly is held, and its hold says so; the finding is for
// what waits behind that, which no hold names.

const wireOf = (window: App) => (window as unknown as { wire: { state: AppState } }).wire

describe('the window, and work that has stopped moving', () => {
  let terminal: FakeTerminal
  let client: Workbench
  const { start, beats } = windowUnderTest((wired) => {
    terminal = wired.terminal
    client = wired.client
  })

  it('writes a stall down once and tells the orchestrator once', async () => {
    // Planned while no window is open, so nothing starts; then the first set aside.
    await client.planTasks({
      project: 'app',
      said: 'refunds, then receipts, then the mail',
      agents: [
        {
          name: 'first',
          said: 'refunds',
          prompt: 'fix refunds',
          after: [],
          touches: ['refunds.ts'],
        },
        {
          name: 'receipts',
          said: 'then receipts',
          prompt: 'send receipts',
          after: [{ agent: 'first', why: 'needs the refund' }],
          touches: ['receipts.ts'],
        },
        {
          name: 'mail',
          said: 'then the mail',
          prompt: 'mail them',
          after: [{ agent: 'receipts', why: 'mails the receipts' }],
          touches: ['mail.ts'],
        },
      ],
    })
    await client.parkTask('app/first', true)
    // Everything the orchestrator heard, asked or told: news goes with whichever is first.
    const heard: string[] = []
    let asked = 0
    const window = await start({
      thinker: {
        ask: async (text: string) => {
          heard.push(text)
          asked++
          return 'ok'
        },
        tell: async (text: string) => {
          heard.push(text)
        },
      },
    })
    const lines = () => client.events({ types: ['stall_found'] })
    await until('the stall written down', async () => (await lines()).length === 1)
    const [line] = await lines()
    expect(line).toMatchObject({
      task: 'app/first',
      detail: {
        kind: 'waits_never_end',
        key: 'waits_never_end:app/first',
        project: 'app',
        tasks: ['app/first', 'app/mail'],
      },
    })
    expect(String(line?.detail.says)).toContain('on app/first, which is parked')
    // Said in the conversation, where somebody would look: its entries, since other
    // news (the hold above) may follow it and scroll it out of a 24-row window.
    const said = () => JSON.stringify(wireOf(window).state.transcript.entries)
    await until('said in the conversation', () => said().includes('1 queued task waits'))

    // However many beats go by, it is not written again.
    await beats(3)
    expect(await lines()).toHaveLength(1)

    // And it goes to the orchestrator once, whatever it went with.
    const ours = () =>
      heard.join('\n').match(/directly or through others, on app\/first/g)?.length ?? 0
    for (const words of ['anything new', 'and now']) {
      const before = asked
      terminal.press('\x00')
      for (const char of words) terminal.press(char)
      terminal.press('\r')
      await until('the orchestrator asked', () => asked === before + 1)
    }
    expect(ours()).toBe(1)
  })
})
