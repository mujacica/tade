import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { ConfigSchema, documentsIn, type EventType, waitingDocuments } from '@tade/core'
import { documentRev } from '@tade/web'
import { Workbench } from '@tade/workbench'
import { afterEach, describe, expect, it } from 'vitest'
import { mkrepo, tmp } from '../../../test/fixtures/mkrepo.ts'
import { Live } from '../src/live.ts'
import { decideActing } from '../src/wire/web-decide.ts'
import { documentName, documentsListed } from '../src/wire/web-documents.ts'

// On 1 Jan 2027 the done-gate had just come on by default, and the next start
// put six documents decided in December back in the Inbox: the window held
// each old finish for a gate that did not exist when it was written, lost it
// at the removal (or the restart of its agent) that followed, and the removal
// then made the document again, undecided. These are those lines' shapes.

const opened: { live: Live; client: Workbench }[] = []

async function closeAll() {
  for (const one of opened.splice(0)) {
    await one.live.stop()
    await one.client.close()
  }
}
afterEach(closeAll)

const path = (task: string) => `/h/documents/${task}.md`

/** A home whose journal already holds these lines, as one from last month does. */
function home(root: string, lines: [string, EventType, string, Record<string, unknown>?][]) {
  const at = tmp('tade-decided-')
  writeFileSync(join(at, 'config.yaml'), JSON.stringify({ projects: { app: { root } } }))
  const text = lines.map(([ts, type, task, detail = {}], index) =>
    JSON.stringify({
      seq: index + 1,
      ts: `2026-12-${ts}.000Z`,
      type,
      urgency: 'notable',
      task: `app/${task}`,
      lane: null,
      run: null,
      detail,
    }),
  )
  writeFileSync(join(at, 'events.jsonl'), `${text.join('\n')}\n`)
  return at
}

const finish = (task: string) => ({ by: 'agent', summary: `wrote ${task}`, produces: path(task) })
const decided = (task: string) => ({ path: path(task), by: 'person', decided: 'keep as it is' })
const removed = (task: string) => ({ produces: path(task), written: true, kept: true })

describe('a document decided before its project had a gate', () => {
  it('stays decided at every start, and one nobody decided about stays waiting', async () => {
    const repo = mkrepo()
    const at = home(repo.root, [
      // Removed minutes after it finished, as read-three-whole-branch-findings was.
      ['25T13:59:45', 'task_done', 'soon', finish('soon')],
      ['25T14:00:27', 'document_triaged', 'soon', decided('soon')],
      ['25T14:03:18', 'task_removed', 'soon', removed('soon')],
      // Its agent reopened by a restart hours later, as when-to-bump-a-task-size was.
      ['25T15:24:00', 'task_done', 'reopened', finish('reopened')],
      ['25T15:27:01', 'document_triaged', 'reopened', decided('reopened')],
      ['25T18:26:31', 'run_started', 'reopened'],
      ['26T10:35:50', 'task_removed', 'reopened', removed('reopened')],
      // Nobody decided about this one.
      ['26T11:00:00', 'task_done', 'open', finish('open')],
      ['26T11:02:00', 'task_removed', 'open', removed('open')],
    ])
    const start = async () => {
      const client = await Workbench.open({ home: at })
      const live = await Live.start({
        client,
        config: ConfigSchema.parse({ projects: { app: { root: repo.root } } }),
        home: at,
        tadeHome: repo.home,
        pollMs: 600_000,
        gated: () => 'done-gate',
      })
      opened.push({ live, client })
      await live.looked
      const waiting = waitingDocuments(documentsIn(live.queueFacts().events), Date.now())
      return waiting.map((one) => [one.task, one.summary, one.at])
    }
    const only = [['app/open', 'wrote open', '2026-12-26T11:00:00.000Z']]
    expect(await start()).toEqual(only)
    await closeAll()
    expect(await start()).toEqual(only)
  }, 30_000)
})

describe('pressing one the card still shows as undecided', () => {
  // What a window without the fix drew: made again by the removal, at its time, undecided. Every
  // press on such a card was refused for its revision, and it stayed.
  const drawn = (at: string) => documentRev({ at: Date.parse(at), decided: null })

  it('leaves with one press, saying when it was decided, and records an approval that is new', async () => {
    const repo = mkrepo()
    const at = home(repo.root, [
      ['25T13:59:45', 'task_done', 'plan', finish('plan')],
      ['25T14:00:27', 'document_triaged', 'plan', decided('plan')],
      ['26T10:35:50', 'task_removed', 'plan', removed('plan')],
    ])
    const client = await Workbench.open({ home: at })
    const live = await Live.start({
      client,
      config: ConfigSchema.parse({ projects: { app: { root: repo.root } } }),
      home: at,
      tadeHome: repo.home,
      pollMs: 600_000,
      gated: () => 'done-gate',
    })
    opened.push({ live, client })
    const now = () => Date.parse('2027-01-01T17:17:06Z')
    const acting = decideActing({
      now,
      work: client,
      documents: () => documentsListed(live),
    } as unknown as Parameters<typeof decideActing>[0])
    const press = (decision: 'nothing' | 'approve') =>
      acting.decide(
        {
          project: 'app',
          task: 'app/plan',
          name: documentName(at, { task: 'app/plan', path: path('plan') }),
          was: drawn('2026-12-26T10:35:50Z'),
          decision,
          said: '',
        },
        { how: 'remote', device: 'phone' },
      )
    expect(await press('nothing')).toMatchObject({
      did: false,
      said: 'Already decided on 25 December.',
    })
    // Decided, never approved: his approval is his, and is written down.
    expect(await press('approve')).toMatchObject({ did: true })
    expect(await press('approve')).toMatchObject({
      did: false,
      said: expect.stringMatching(/^Already decided .*: it was approved\.$/),
    })
    expect(await client.log.read({ types: ['document_triaged'] })).toHaveLength(2)
    expect(
      waitingDocuments((await documentsListed(live)) ?? [], now()).map((one) => one.task),
    ).toEqual([])
  }, 30_000)
})
