import { join } from 'node:path'
import type { JudgeFinding, JudgeReading } from '@tade/extensions-core'
import { TREE_PAGES, treeWanted } from '@tade/web'
import { beforeEach, describe, expect, it } from 'vitest'
import { mkrepo, type Repo } from '../../../../test/fixtures/mkrepo.ts'
import type { Judged } from '../../src/wire/web-findings.ts'
import { type TreesHeld, treesFor } from '../../src/wire/web-trees.ts'
import { configOf, held as nothingHeld } from './trees-held.ts'

// What the automatic review asked about an agent's change, as a page reads it:
// its own record and nothing asked, no probability, keys out, and "nothing was
// read" never said as "nothing was found".

const KEY = 's3cret-key-value-1234'
const TASK = 'app/refunds'
const AT = Date.parse('2026-12-03T09:00:00Z')
let repo: Repo
let findings: JudgeFinding[]
let readings: JudgeReading[]
let problems: string[]
let asked: number
let worktree: string | null

beforeEach(() => {
  repo = mkrepo()
  findings = []
  readings = []
  problems = []
  asked = 1
  worktree = null
})

const found = (over: Partial<JudgeFinding> = {}): JudgeFinding => ({
  key: `${TASK}:swallowed_error`,
  question: 'swallowed_error',
  asked: 'Does it hide an error?',
  project: 'app',
  tasks: [TASK],
  at: AT,
  probability: 0.91,
  file: 'src/a.ts',
  stillThere: true,
  account: null,
  verdict: null,
  ...over,
})
const reading = (over: Partial<JudgeReading> = {}): JudgeReading => ({
  project: 'app',
  tasks: [TASK],
  at: AT,
  head: 'a'.repeat(40),
  files: 3,
  part: null,
  ...over,
})

async function read(query: Record<string, string> = {}, judged: Judged | null = all()) {
  const held: TreesHeld = nothingHeld(repo.home, {
    config: () => configOf(repo.root),
    known: () => [KEY],
    live: () => ({
      worktreeOf: (task) => (task === TASK ? worktree : null),
      baseOf: () => null,
      overrideLines: [],
    }),
    judged: () => judged,
  })
  const wanted = treeWanted(
    'findings',
    new URLSearchParams({ project: 'app', task: TASK, ...query }),
  )
  if (wanted === null) throw new Error('that was not an ask')
  return treesFor(held).read('findings', wanted)
}
const all = (): Judged => ({
  findings: async () => ({ findings, problems, asked }),
  readings: async () => ({ readings, problems, asked }),
})

describe('what the automatic review asked', () => {
  it('says the question, what its agent answered and which way it was judged, and no probability', async () => {
    findings = [
      found({
        account: { did: 'not real', said: 'It is logged above.', at: '2026-12-03T09:30:00Z' },
        verdict: { was: 'confirmed', at: '2026-12-03T09:40:00Z' },
      }),
    ]
    const page = await read()
    expect(page.findings).toEqual([
      {
        key: `${TASK}:swallowed_error`,
        asked: 'Does it hide an error?',
        file: 'src/a.ts',
        task: TASK,
        at: '2026-12-03T09:00:00.000Z',
        stands: true,
        account: { did: 'not real', said: 'It is logged above.', at: '2026-12-03T09:30:00Z' },
        verdict: { was: 'confirmed', at: '2026-12-03T09:40:00Z' },
      },
    ])
    expect(JSON.stringify(page)).not.toContain('0.91')
  })

  it('takes keys out of what an agent said and of a question', async () => {
    findings = [
      found({
        asked: `Is ${KEY} in it?`,
        account: { did: 'fixed', said: `I took ${KEY} out`, at: '' },
      }),
    ]
    problems = [`the record at ${KEY} could not be read`]
    readings = [reading({ part: `left out ${KEY}` })]
    expect(JSON.stringify(await read())).not.toContain(KEY)
  })

  it('is about one task, or the whole project, with what stands first', async () => {
    findings = [
      found({ key: 'judged', verdict: { was: 'confirmed', at: '' }, at: AT + 9 }),
      found({ key: 'gone', stillThere: false, at: AT + 8 }),
      found({ key: 'open', at: AT }),
      found({ key: 'other task', tasks: ['app/other'] }),
      found({ key: 'other project', project: 'shop', tasks: ['shop/x', TASK] }),
    ]
    const mine = await read()
    expect(mine.findings.map((one) => one.key)).toEqual(['open', 'judged', 'gone'])
    expect(mine).toMatchObject({ all: 3, open: 1, why: null })
    const whole = await read({ task: '' })
    expect(whole.findings.map((one) => one.key)).toContain('other task')
    expect(whole.findings.map((one) => one.key)).not.toContain('other project')
    expect(whole.read).toBeNull()
  })

  it('is read a page at a time', async () => {
    findings = Array.from({ length: TREE_PAGES.findings + 2 }, (_, n) => found({ key: `k${n}` }))
    expect((await read()).findings).toHaveLength(TREE_PAGES.findings)
    const rest = await read({ from: String(TREE_PAGES.findings) })
    expect(rest.findings).toHaveLength(2)
    expect(rest).toMatchObject({ all: TREE_PAGES.findings + 2, from: TREE_PAGES.findings })
  })
})

describe('what was read, which is not what was found', () => {
  it('tells nothing that reads, never read, read in part and could not look apart', async () => {
    expect(await read({}, null)).toMatchObject({ judge: 'none', read: null, why: null })
    asked = 0
    expect(await read()).toMatchObject({ judge: 'none', read: null })
    asked = 1
    expect(await read()).toMatchObject({ judge: 'here', read: null, part: '', trouble: '' })
    readings = [reading({ part: '2 files were too big to read' })]
    expect(await read()).toMatchObject({
      read: { at: '2026-12-03T09:00:00.000Z', files: 3 },
      part: '2 files were too big to read',
    })
    problems = ['Jev: it did not answer in time']
    expect(await read()).toMatchObject({ trouble: 'Jev: it did not answer in time' })
  })

  it('says when the task’s own tree has moved past the newest reading, and not for a shared one', async () => {
    readings = [reading()]
    const own = join(repo.root, '..', 'refunds')
    repo.git('worktree', 'add', '-q', '-b', 'refunds', own)
    worktree = own
    expect((await read()).read).toMatchObject({ moved: true })
    readings = [reading({ head: repo.head(own) })]
    expect((await read()).read).toMatchObject({ moved: false })
    readings = [reading()]
    worktree = repo.root
    expect((await read()).read).toMatchObject({ moved: false })
  })

  it('reads nothing of a project that is not open here', async () => {
    expect(await read({ project: 'nope', task: 'nope/x' })).toMatchObject({ why: 'none' })
  })
})
