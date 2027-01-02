import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ReadableEventType } from '@tade/core'
import { ConfigSchema } from '@tade/core'
import { keepOwnCode, keptTrouble } from '@tade/core/kept-code'
import { lookInChild } from '@tade/status'
import { noReporter } from '@tade/telemetry'
import { cleanAway } from '@tade/web/cleaning'
import type { Workbench } from '@tade/workbench'
import { EventLog } from '@tade/workbench/events'
import { png } from '../../../../test/fixtures/png.ts'
import { EMULATORS, EmulatorThread } from '../../../drivers/pty/src/thread.ts'
import { sharesApart } from '../../../extensions/done-gate/src/pixels-away.ts'
import { agentsWork } from '../../src/agents-work.ts'
import { recordSearch } from '../../src/record-search.ts'
import { reportJournal } from '../../src/telemetry.ts'

// A Tade whose files change under it: `kept-code.test.ts` runs this in a copy of the source.
//
//   node kept-halves.ts <kept|disk> <folder to write in>
//
// It holds the old half of everything that answers from a thread or a child, writes a new half
// over each one's file, asks them all, and says as JSON what each answered.

const [how, dir = ''] = process.argv.slice(2)
if (how === 'kept') keepOwnCode()

const packages = new URL('../../../', import.meta.url)
for (const entry of [
  'workbench/src/journal-thread.ts',
  'web/src/cleaning-thread.ts',
  'extensions/done-gate/src/pixels-thread.ts',
  'drivers/pty/src/emulator-thread.ts',
  'cli/src/record-thread.ts',
  'cli/src/work-thread.ts',
  'status/src/child.ts',
])
  writeFileSync(
    new URL(entry, packages),
    `import { parentPort } from 'node:worker_threads'
parentPort?.postMessage({ is: 'the new half', ready: true })
`,
  )

// A window stays by itself; the threads are never a reason to.
setInterval(() => {}, 60_000)

const said: Record<string, unknown> = { trouble: keptTrouble() }
const ask = async (name: string, answer: () => Promise<unknown>) => {
  try {
    said[name] = await answer()
  } catch (err) {
    said[name] = { failed: err instanceof Error ? err.message : String(err) }
  }
}

const config = ConfigSchema.parse({})
const log = await EventLog.open({
  path: join(dir, 'events.jsonl'),
  indexPath: join(dir, 'events.db'),
})
const run = { task: 'app/x', run: 'app/x/agent', lane: 'app/x/agent', detail: {} }
await log.append({ type: 'run_started', ...run })
const ended = await log.append({ type: 'run_exited', ...run })

await ask('journal', async () =>
  (await log.readAway({ types: ['run_started', 'run_exited'] as ReadableEventType[] })).map(
    (event) => event.type,
  ),
)
// What Sentry's TADE-25 came out of: the runtime, added up from a journal read on its thread.
await ask('runtime', async () => {
  const measured: string[] = []
  let asked: Promise<unknown> = Promise.resolve()
  let happened = (_event: unknown) => {}
  reportJournal({ ...noReporter(), on: true, measure: (one) => void measured.push(one.name) }, {
    subscribe: (hear: typeof happened) => {
      happened = hear
      return () => {}
    },
    runs: () => [],
    eventsAway: (filter: Parameters<EventLog['readAway']>[0]) => {
      const reading = log.readAway(filter)
      asked = reading.catch(() => {})
      return reading
    },
  } as unknown as Workbench)
  happened(ended)
  await asked
  // Past what is done with the answer, which is all in microtasks.
  await new Promise((resolve) => setImmediate(resolve))
  return measured.includes('tade.agent.runtime')
})
await ask('cleaning', async () => (await cleanAway('word '.repeat(20_000), [])).text.length)
await ask('pictures', () => {
  const [before, after] = [join(dir, 'before.png'), join(dir, 'after.png')]
  writeFileSync(before, png(40, 40))
  writeFileSync(after, png(40, 40))
  return sharesApart([[before, after]])
})
await ask(
  'emulators',
  () =>
    new Promise((resolve, reject) => {
      const thread = new EmulatorThread({
        entry: EMULATORS,
        heard: (report) => resolve(report.is),
        died: reject,
        reopen: () => [],
      })
      thread.tell({ do: 'held', ask: 1 })
    }),
)
await ask('record', async () => {
  const door = recordSearch(dir, () => config)
  const job = { kind: 'held' as const, lines: [], words: ['x'], known: [], places: {} }
  const answer = await door.ask(job as never, AbortSignal.timeout(20_000))
  return 'found' in answer ? answer.found : answer
})
await ask('work', async () => {
  const job = { kind: 'said' as const, sources: [], words: ['x'], limit: 1, index: null }
  return JSON.parse(String(await agentsWork().ask(job, AbortSignal.timeout(20_000)))).found
})
await ask('status', async () => {
  const look = lookInChild()
  const answer = await look.collect({
    config,
    now: 0,
    home: dir,
    tadeHome: dir,
    pr: false,
    lanes: {},
  })
  await look.close()
  return answer.known || answer.why
})
// Loaded for the first time after it changed, as a command or a panel is.
await ask('late', async () => {
  writeFileSync(new URL('server/src/index.ts', packages), 'export const changed = true\n')
  return !('changed' in (await import(new URL('server/src/index.ts', packages).href)))
})

process.stdout.write(`${JSON.stringify(said)}\n`, () => process.exit(0))
