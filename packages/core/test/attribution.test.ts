import { appendFileSync, readFileSync, statSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import {
  attributionFile,
  ConfigSchema,
  carriesTrailer,
  composeAgentPrompt,
  madeInReflog,
  noAttributionFor,
  parseSetting,
  readAttribution,
  recordAttribution,
  reviewAddress,
  settingReach,
  settingsOf,
  TaskFile,
  taskOfCommit,
  wordsHash,
} from '../src/index.ts'

const A = 'a'.repeat(40)
const B = 'b'.repeat(40)

describe('whether Tade’s name is kept out', () => {
  const config = (agents: object, app: object) =>
    ConfigSchema.parse({ agents, projects: { app: { root: '/src/app', ...app } } })

  it('is off unless somebody says, and a project’s own answer wins either way', () => {
    expect(noAttributionFor(config({}, {}), 'app')).toBe(false)
    expect(noAttributionFor(config({ no_attribution: true }, {}), 'app')).toBe(true)
    expect(noAttributionFor(config({ no_attribution: true }, {}), null)).toBe(true)
    expect(noAttributionFor(config({}, { no_attribution: 'on' }), 'app')).toBe(true)
    expect(
      noAttributionFor(config({ no_attribution: true }, { no_attribution: 'off' }), 'app'),
    ).toBe(false)
  })

  it('refuses any other answer, by its path', () => {
    const bad = ConfigSchema.safeParse({
      agents: { no_attribution: 'sometimes' },
      projects: { app: { root: '/a', no_attribution: true } },
    })
    expect(bad.error?.issues.map((one) => one.path.join('.')).sort()).toEqual([
      'agents.no_attribution',
      'projects.app.no_attribution',
    ])
  })

  it('has a row for the machine and for a project, each saying a trailer is reported and not stopped', () => {
    const rows = settingsOf(config({}, {})).flatMap((group) => group.settings)
    const machine = rows.find((one) => one.path === 'agents.no_attribution')
    const own = rows.find((one) => one.path === 'projects.app.no_attribution')
    if (!machine || !own) throw new Error('no row')
    for (const row of [machine, own]) {
      expect(row.means).toContain('reported, not stopped')
      expect(settingReach(row.path).reach).toBe('asked')
    }
    expect(parseSetting(machine, 'yes')).toBe(true)
    expect(parseSetting(own, 'on')).toBe('on')
    expect(parseSetting(own, '')).toBeUndefined()
  })
})

describe('what an agent is told about its commits', () => {
  const told = (over: object) =>
    composeAgentPrompt({
      task: 'app/refunds',
      project: 'app',
      worktree: '/w',
      root: '/src/app',
      intent: 'fix refunds',
      branch: 'refunds',
      ...over,
    } as Parameters<typeof composeAgentPrompt>[0])

  it('is the trailer, unless Tade’s name is kept out: then not to add one', () => {
    expect(told({})).toContain('End every commit message with `Tade-Task: app/refunds`')
    const plain = told({ noAttribution: true })
    expect(plain).not.toContain('End every commit message')
    expect(plain).toContain('Do not add a `Tade-Task:` trailer')
  })

  it('is neither where it may not commit at all', () => {
    expect(told({ noAttribution: true, commit: 'never' })).not.toContain('Tade-Task')
  })
})

describe('the record of whose work is whose', () => {
  it('is empty in a home that has none', async () => {
    expect((await readAttribution(tmp('tade-attr-'))).commits.size).toBe(0)
  })

  it('keeps each thing once, for this person alone, and reads past a line cut off', async () => {
    const home = tmp('tade-attr-')
    const ref = { host: 'GitHub.com', repo: 'Acme/API', number: 7 }
    const lines = [
      { kind: 'commit', sha: A, task: 'app/one' },
      { kind: 'review', review: reviewAddress(ref), task: 'app/one' },
      { kind: 'comment', words: wordsHash('hello\r\n'), id: 'v/1' },
    ] as const
    await recordAttribution(home, lines)
    await recordAttribution(home, lines)
    const path = attributionFile(home)
    expect(readFileSync(path, 'utf8').trim().split('\n')).toHaveLength(3)
    expect(statSync(path).mode & 0o777).toBe(0o600)
    appendFileSync(path, '{"kind":"commit","sha":"')
    const read = await readAttribution(home)
    expect(read.commits.get(A)).toBe('app/one')
    expect(read.reviews.get('github.com/acme/api#7')).toBe('app/one')
    expect(read.comments.get(wordsHash('hello'))).toBe('v/1')
  })

  it('answers only where a commit’s own trailer does not, and never guesses', () => {
    const recorded = new Map([[A, 'app/kept']])
    expect(taskOfCommit(A, 'app/said', recorded)).toBe('app/said')
    expect(taskOfCommit(A, '', recorded)).toBe('app/kept')
    expect(taskOfCommit(B, '', recorded)).toBeNull()
  })

  it('knows Tade’s own trailers, and not a sentence about Tade', () => {
    expect(carriesTrailer('fix\n\nTade-Task: app/x')).toBe(true)
    expect(carriesTrailer('fix\n\nTade-Session: https://x')).toBe(true)
    expect(carriesTrailer('Tade reads the Tade-Task: trailer')).toBe(false)
  })

  it('reads a reflog for what was made there, never what was moved onto or replayed', () => {
    const line = (old: string, sha: string, why: string) => `${old} ${sha} a <a@b> 1 +0000\t${why}`
    const at = (n: number) => String(n).repeat(40)
    const made = madeInReflog(
      [
        line(at(0), at(1), 'commit: one'),
        line(at(1), at(2), 'commit (amend): one'),
        line(at(2), at(3), 'checkout: moving from a to b'),
        line(at(3), at(4), 'commit (amend): somebody else’s'),
        line(at(4), at(5), 'cherry-pick: theirs'),
        line(at(5), at(6), 'rebase (pick): theirs'),
        line(at(6), at(7), "merge main: Merge made by the 'ort' strategy."),
        line(at(7), at(8), 'merge main: Fast-forward'),
      ].join('\n'),
    )
    expect([...made]).toEqual([at(1), at(2), at(7)])
  })
})

describe('a branch kept in a task file', () => {
  const read = (branch: string) =>
    TaskFile.parse({ project: 'app', intent_spoken: '', created: '2026-01-01', branch }).branch

  it('is any name git takes, and nothing that climbs or is read as an option', () => {
    expect(read('feat/Refunds_2')).toBe('feat/Refunds_2')
    for (const bad of ['../x', '--force', 'a b', 'a//b', 'x@{1}']) expect(read(bad)).toBeUndefined()
  })
})
