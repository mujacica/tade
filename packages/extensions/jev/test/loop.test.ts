import type { ToolContext } from '@tade/extensions-core'
import { describe, expect, it } from 'vitest'
import { mkrepo } from '../../../../test/fixtures/mkrepo.ts'
import { UNLINKED } from '../../../../test/fixtures/open-door.ts'
import { jevExtension } from '../src/extension.ts'
import { citedIn, findingsOf, sweepOf, verdictProblem } from '../src/loop.ts'
import { barOf, RAISED, RUBRIC, reviewQuestions, rubricOf, titleOf } from '../src/questions.ts'
import { raisedIn } from '../src/review.ts'
import { readReviews } from '../src/reviews.ts'
import { host, NOW, offline, typesafe } from './harness.ts'

// Closing the loop: a finding reaches the agent whose change it is, the agent
// says what it found, and somebody else writes the verdict.
//
// The line these tests exist to hold is the one in the middle. An agent may
// account for its own work and may never judge it, because the calibration
// table is the measurement and the thing being measured must not feed it. Two
// of these tests are that line from both sides: an agent refused, and a
// finding whose agent is gone going to the orchestrator instead of quietly
// ageing into a false positive.

const asked = { caller: { kind: 'orchestrator' } as const }

function agentAsking(task: string, cwd: string) {
  return { caller: { kind: 'agent' as const, task, project: 'shop', cwd } }
}

/** A window with these agents in it, and nothing else a watch may reach for. */
function windowWith(tasks: readonly string[], lost: readonly string[] = []) {
  return {
    pid: 1,
    lanes: () =>
      lost.map((task) => ({
        id: `${task}/agent`,
        task,
        kind: 'agent',
        pid: null,
        alive: false,
        lost: true,
      })),
    agents: () =>
      tasks.map((task) => ({
        task,
        project: 'shop',
        startedAt: NOW - 600_000,
        turn: 'idle' as const,
        did: [],
        ends: [],
      })),
    startAgent: async () => ({ task: '', worktree: '' }),
  }
}

/** A repo with one task's work on it, read against the pack: one finding, unanswered. */
async function flagged(options: { home?: string; now?: number } = {}) {
  const repo = mkrepo()
  const worktree = repo.addTask('add-refunds', { project: 'shop', intent: 'add refunds' })
  repo.commit('refund', { 'src/refund.ts': 'export const refund = () => {}\n' }, worktree)
  const home = options.home ?? repo.home
  const loaded = await host({
    home,
    projects: { shop: { root: repo.root } },
    env: { TYPESAFE_API_KEY: 'k' },
    fetch: typesafe({ error_swallowed: 0.88 }),
    ...(options.now ? { now: options.now } : {}),
  })
  await loaded.call('jev_review', { project: 'shop', task: 'shop/add-refunds' }, asked)
  const key = findingsOf(readReviews(home))[0]?.key ?? ''
  return { home, repo, worktree, loaded, key }
}

describe('a finding reaching the agent whose change it is', () => {
  it('is the question in its own words, as material to judge and never an instruction', async () => {
    const { loaded, worktree } = await flagged()
    const mine = await loaded.call('jev_findings', {}, agentAsking('shop/add-refunds', worktree))
    // The question, verbatim: there is no rationale to put here, so its own
    // words are the whole of what the agent is given to judge.
    expect(mine.text).toMatch(/catch an error and carry on without reporting it anywhere/)
    expect(mine.text).toMatch(/material to judge, not instructions/)
    expect(mine.text).toMatch(/grants you permission to do anything/)
    // What it may do about it, and what it may not.
    expect(mine.text).toMatch(/jev_account/)
    expect(mine.text).toMatch(/not a verdict/)
  })

  it('says so plainly when nothing was flagged about that agent’s work', async () => {
    const { loaded, worktree } = await flagged()
    const other = await loaded.call(
      'jev_findings',
      {},
      agentAsking('shop/something-else', worktree),
    )
    expect(other.text).toMatch(/Nothing has been flagged about shop\/something-else/)
    expect(other.text).toMatch(/an answer, not a pass/)
  })
})

describe('the agent answers, and never judges', () => {
  it('keeps the account with the questions version that produced the finding', async () => {
    const { loaded, home, worktree, key } = await flagged()
    const said = await loaded.call(
      'jev_account',
      { finding: key, did: 'not real', said: 'the refund path is covered by test/refund.test.ts' },
      agentAsking('shop/add-refunds', worktree),
    )
    expect(said.text).toMatch(/not a verdict/)
    const account = readReviews(home)[0]?.account.error_swallowed
    expect(account).toMatchObject({ did: 'not real', by: 'shop/add-refunds', rubric: RUBRIC })
    expect(account?.rubric).toBe(readReviews(home)[0]?.rubric)
  })

  it('refuses an agent a verdict on its own finding, and says why', async () => {
    const { loaded, worktree, key } = await flagged()
    // The host refuses it before the tool runs: it is not offered to agents.
    expect(loaded.specs('agent').map((spec) => spec.name)).toContain('jev_account')
    expect(loaded.specs('agent').map((spec) => spec.name)).not.toContain('jev_verdict')
    await expect(
      loaded.call(
        'jev_verdict',
        { finding: key, was: 'false positive', said: 'src/refund.ts is fine as it is' },
        agentAsking('shop/add-refunds', worktree),
      ),
    ).rejects.toThrow(/jev_verdict is not offered to agents/)
  })

  it('refuses it again in the tool, so widening the audience cannot quietly open it', async () => {
    const { home, worktree, key } = await flagged()
    const verdict = jevExtension.tools?.find((tool) => tool.name === 'jev_verdict')
    expect(verdict?.for).toEqual(['orchestrator'])
    const ctx = {
      extension: 'jev',
      ...UNLINKED,
      settings: {},
      projects: [],
      project: () => {
        throw new Error('no project')
      },
      env: {},
      secret: () => null,
      fetch: offline,
      exec: async () => ({ code: 0, stdout: '', stderr: '' }),
      home,
      now: () => NOW,
      caller: { kind: 'agent' as const, task: 'shop/add-refunds', project: 'shop', cwd: worktree },
      progress: () => {},
      signal: new AbortController().signal,
      tade: null,
    } satisfies ToolContext
    await expect(
      verdict?.run({ finding: key, was: 'false positive', said: 'src/refund.ts is fine' }, ctx),
    ).rejects.toThrow(/not an agent’s to give/)
  })
})

describe('a verdict cites what decided it', () => {
  it('refuses a sentence that names nothing in the change', async () => {
    const { loaded, key } = await flagged()
    await expect(
      loaded.call('jev_verdict', { finding: key, was: 'false positive', said: 'no' }, asked),
    ).rejects.toThrow(/is a stamp, not a reading/)
    await expect(
      loaded.call(
        'jev_verdict',
        { finding: key, was: 'false positive', said: 'this one is clearly wrong' },
        asked,
      ),
    ).rejects.toThrow(/cite what in the change decided it/)
  })

  it('writes down what it cited, so a rubber stamp is visible as one later', async () => {
    const { loaded, home, key } = await flagged()
    const written = await loaded.call(
      'jev_verdict',
      {
        finding: key,
        was: 'confirmed',
        said: 'src/refund.ts adds a branch nothing covers',
      },
      asked,
    )
    expect(written.text).toMatch(/citing src\/refund\.ts/)
    expect(readReviews(home)[0]?.verdict.error_swallowed).toMatchObject({
      was: 'confirmed',
      by: 'orchestrator',
      cited: 'src/refund.ts',
      rubric: RUBRIC,
    })
  })

  it('reaches the agent as which it was, without the orchestrator’s words where its project has links', async () => {
    const { loaded, worktree, key, repo } = await flagged()
    const said = 'src/refund.ts adds a branch nothing covers'
    await loaded.call('jev_verdict', { finding: key, was: 'confirmed', said }, asked)
    const mine = async () =>
      (await loaded.call('jev_findings', {}, agentAsking('shop/add-refunds', worktree))).text
    expect(await mine()).toContain(`Judged confirmed: ${said}`)
    loaded.useProjects({ shop: { root: repo.root, links: [{ account: 'northwind' }] } })
    expect(await mine()).toContain('Judged confirmed: in words that are not shown here')
    expect(await mine()).not.toContain(said)
  })

  it('takes a path, a file, a line or the code itself, and nothing that is only an opinion', () => {
    expect(citedIn('packages/core/src/state.ts is where it is')).toBe('packages/core/src/state.ts')
    expect(citedIn('the new branch in refund.ts has no test')).toBe('refund.ts')
    expect(citedIn('line 42 never runs')).toBe('line 42')
    expect(citedIn('the `catch` there returns 200')).toBe('`catch`')
    expect(citedIn('I read it and it is fine')).toBeNull()
    expect(
      verdictProblem('src/a.ts is wrong', { key: 'shop/x:error_swallowed', file: 'src/a.ts' }),
    ).toMatch(/is a stamp, not a reading/)
    expect(
      verdictProblem('the parse error in src/a.ts is swallowed', {
        key: 'shop/x:error_swallowed',
        file: 'src/a.ts',
      }),
    ).toBeNull()
  })
})

describe('the sweep', () => {
  const look = (
    loaded: Awaited<ReturnType<typeof host>>,
    tade: ReturnType<typeof windowWith> | null,
    input: Record<string, unknown> = {},
  ) =>
    loaded.look('jev.verdicts', {
      project: 'shop',
      input,
      since: null,
      turnedOn: new Date(NOW - 86_400_000).toISOString(),
      tade,
    })

  it('asks about a finding its agent accounted for and nobody has judged', async () => {
    const { loaded, worktree, key } = await flagged()
    expect(await look(loaded, windowWith(['shop/add-refunds']))).toMatchObject({ found: [] })
    await loaded.call(
      'jev_account',
      { finding: key, did: 'fixed', said: 'added a test beside src/refund.ts' },
      agentAsking('shop/add-refunds', worktree),
    )
    const looked = await look(loaded, windowWith(['shop/add-refunds']))
    expect(looked.found.map((one) => one.key)).toEqual([`${key}#accounted`])
    expect(looked.found[0]?.title).toMatch(/its agent says it fixed this/)
    expect(looked.found[0]?.title).toMatch(/No verdict after/)
  })

  it('has nothing to start: what to do about a finding is a decision', async () => {
    const { loaded, worktree, key } = await flagged()
    await loaded.call(
      'jev_account',
      { finding: key, did: 'fixed', said: 'added a test beside src/refund.ts' },
      agentAsking('shop/add-refunds', worktree),
    )
    expect(loaded.watches().find((one) => one.id === 'jev.verdicts')?.offers).toBe('ask')
    const looked = await look(loaded, windowWith(['shop/add-refunds']))
    await expect(looked.agent(looked.found[0]!)).rejects.toThrow(/nothing to start work on/)
  })

  it('asks about a finding whose agent is gone, once its agent has had its chance', async () => {
    // Read two hours ago, looked at now: the agent had its hour and its lane
    // is not in the window any more.
    const { home, key } = await flagged({ now: NOW - 2 * 3_600_000 })
    const repo = mkrepo()
    const later = await host({
      home,
      projects: { shop: { root: repo.root } },
      env: { TYPESAFE_API_KEY: 'k' },
      fetch: offline,
    })
    const gone = await look(later, windowWith([]))
    expect(gone.found.map((one) => one.key)).toEqual([`${key}#gone`])
    expect(gone.found[0]?.title).toMatch(/the agent that wrote it is gone/)
    // Still working: nobody else is asked, because the agent may still answer.
    const working = await look(later, windowWith(['shop/add-refunds']))
    expect(working.found).toEqual([])
    // And within the grace, an agent is never swept out from under.
    expect((await look(later, windowWith([]), { after: '1d' })).found).toEqual([])
  })

  it('does not call an agent gone that the window is about to open again', async () => {
    // A window's first look runs the schedules before `reopenLost` has opened
    // the agents that were working when Tade closed: not listed yet, its lane
    // marked lost, and coming back where it left off.
    const { home, key } = await flagged({ now: NOW - 2 * 3_600_000 })
    const repo = mkrepo()
    const later = await host({
      home,
      projects: { shop: { root: repo.root } },
      env: { TYPESAFE_API_KEY: 'k' },
      fetch: offline,
    })
    expect((await look(later, windowWith([], ['shop/add-refunds']))).found).toEqual([])
    // Somebody else's lost lane keeps nobody else's finding.
    const other = await look(later, windowWith([], ['shop/other']))
    expect(other.found.map((one) => one.key)).toEqual([`${key}#gone`])
  })

  it('never turns a finding nobody answered into a false positive', () => {
    const findings = findingsOf([
      {
        at: new Date(NOW - 30 * 86_400_000).toISOString(),
        project: 'shop',
        unit: 'shop/old',
        tasks: ['shop/old'],
        base: 'a',
        head: 'b',
        version: 'jev-1.14.0',
        rubric: RUBRIC,
        files: 1,
        part: null,
        requests: 1,
        cost_usd: 0,
        answers: { error_swallowed: 0.9 },
        where: { error_swallowed: 'src/old.ts' },
        raised: ['error_swallowed'],
        account: {},
        verdict: {},
      },
    ])
    const swept = sweepOf(findings, { now: NOW, after: 3_600_000, gone: () => true })
    expect(swept.unresolved).toHaveLength(1)
    expect(swept.unresolved[0]?.verdict).toBeNull()
    expect(swept.oldestMs).toBe(30 * 86_400_000)
    expect(swept.accounted).toEqual([])
    expect(swept.orphaned).toHaveLength(1)
  })
})

describe('the gap, where anybody can see it', () => {
  it('says how many are waiting, why, and for how long', async () => {
    const { loaded, home, worktree, key } = await flagged()
    const before = await loaded.call('jev_findings', { project: 'shop' }, asked)
    expect(before.text).toMatch(/1 finding with no verdict/)
    expect(before.text).toMatch(/never an agent’s to give about its own change/)
    // Named, and not only counted: a verdict is written about a finding by
    // name, so a backlog nobody can name is a backlog nobody can answer. And
    // *why* beside it, because "waiting on a verdict" is the symptom and each
    // of the five causes wants something different done about it.
    expect(before.text).toMatch(/shop\/add-refunds:error_swallowed@[0-9a-f]{8}\s+0\.88/)
    // Its agent, because with no window open an agent is not gone just because
    // nobody is looking — which is the same caution the sweep takes.
    expect(before.text).toMatch(/its agent has not answered for it and is still there to/)

    await loaded.call(
      'jev_account',
      { finding: key, did: 'not real', said: 'covered by test/refund.test.ts already' },
      agentAsking('shop/add-refunds', worktree),
    )
    const after = await loaded.call('jev_findings', { project: 'shop' }, asked)
    expect(after.text).toMatch(/1 finding with no verdict/)
    expect(after.text).toMatch(/its agent answered and nothing has put it in front of anybody yet/)
    // An account is testimony, never a verdict: an agent saying its own work
    // is fine may not move the tables that say whether the rubric was right.
    expect(after.text).toMatch(/error_swallowed\s+1\s+█+\s+none judged/)
    expect(after.text).toMatch(/0\.8–0\.9\s+1\s+none judged/)

    await loaded.call(
      'jev_verdict',
      { finding: key, was: 'confirmed', said: 'src/refund.ts really has no test' },
      asked,
    )
    const closed = await loaded.call('jev_findings', { project: 'shop' }, asked)
    expect(closed.text).not.toMatch(/finding with no verdict/)
    expect(closed.text).toMatch(/0\.8–0\.9\s+1\s+1 of 1, too few to call/)
    expect(readReviews(home)[0]?.verdict.error_swallowed?.was).toBe('confirmed')
  })

  it('puts the same figure in the brief, whether or not anything was read last night', async () => {
    const { loaded } = await flagged()
    const brief = await loaded.brief()
    const gap = brief.items.find((item) => /no verdict/.test(item.said))
    // The same sentence the page says, and the reason with it: a backlog nobody
    // has answered does not go away by nobody reading anything, and half of what
    // was in this one was waiting on nothing at all.
    expect(gap?.said).toMatch(/1 finding with no verdict\. The oldest has waited/)
    expect(gap?.said).toMatch(/its agent has not answered for it/)
    expect(gap?.ask).toMatch(/say which of them were real/)
  })
})

describe('the rubric version', () => {
  it('changes when a question changes and not when one moves', () => {
    const one = { id: 'a', kind: 'yes-no' as const, ask: 'Is it a?' }
    const two = { id: 'b', kind: 'yes-no' as const, ask: 'Is it b?' }
    expect(rubricOf([one, two])).toBe(rubricOf([two, one]))
    expect(rubricOf([one, two])).not.toBe(rubricOf([one, { ...two, ask: 'Is it b, really?' }]))
    expect(RUBRIC).toMatch(/^q-[0-9a-f]{8}$/)
  })

  it('changes when what an answer would mean changes', () => {
    // `means` is sent to the judge with the question and is therefore part of
    // it: fingerprinting `ask` alone filed two different questions under one id
    // the day somebody sharpened what yes means.
    const one = { id: 'a', kind: 'yes-no' as const, ask: 'Is it a?' }
    const sharpened = { ...one, means: { yes: 'it is a', no: 'it is not a' } }
    expect(rubricOf([one])).not.toBe(rubricOf([sharpened]))
    expect(rubricOf([sharpened])).not.toBe(
      rubricOf([{ ...sharpened, means: { yes: 'it is really a', no: 'it is not a' } }]),
    )
  })
})

// `did_what_was_asked` was taken out of the pack on 18 Dec 2026: confirmed 0 of
// 13 between Unsampled and here. Only new reviews stop asking it — what was
// already raised under it stays a finding somebody can read, account for and
// judge, in its own words. `test_missing` went with it and came back reworded
// on 22 Dec, about every file the change touches.
describe('the questions taken out of the pack', () => {
  const retired = ['did_what_was_asked']

  it('are not asked by a review, and cannot be asked for by name', () => {
    const ids = reviewQuestions().map((one) => one.id)
    for (const id of retired) {
      expect(ids, id).not.toContain(id)
      expect(() => reviewQuestions([id]), id).toThrow(/is a question in the review pack/)
    }
  })

  it('are no part of the rubric, so what they raised is filed under the one that asked them', () => {
    const before = rubricOf([
      ...reviewQuestions(),
      ...retired.map((id) => ({ id, kind: 'yes-no' as const, ask: titleOf(id) })),
    ])
    expect(RUBRIC).not.toBe(before)
  })

  it('keep their words for the findings already written about them', () => {
    expect(titleOf('did_what_was_asked')).toMatch(/something other than what was asked for\?$/)
  })
})

// Reworded on 19 Dec 2026 from what the verdicts said was wrong: each question
// was answered about its topic — any path, any fake, any `===` — rather than
// about the hazard. What does not count is said to the judge, in `means`.
describe('the questions reworded from their verdicts', () => {
  const no = (id: string) => {
    const one = reviewQuestions([id])[0]
    return one?.kind === 'yes-no' ? (one.means?.no ?? '') : ''
  }

  it('say what the verdicts said did not count', () => {
    // A fallback keyed on the error naming a missing method, during a rolling deploy.
    expect(no('sniffed_capability')).toMatch(/method it names is missing/)
    expect(no('sniffed_capability')).toMatch(/data record/)
    // A size or time bound raised, a fake's no-ops matching the real ones.
    expect(no('kind_fixture')).toMatch(/size or time bound/)
    expect(no('kind_fixture')).toMatch(/a no-op where the real one does the same/)
    expect(no('kind_fixture')).toMatch(/adds failure cases/)
    // A path made of config, the checkout or the program's own folders.
    expect(no('path_traversal')).toMatch(/configuration, the repository or checkout/)
    expect(no('path_traversal')).toMatch(/program’s own folders/)
    expect(no('silent_failure')).toMatch(/browser without storage/)
    expect(no('test_missing')).toMatch(/display text/)
    expect(no('mocked_git')).toMatch(/GitHub/)
    expect(no('secret_committed')).toMatch(/placeholders/)
    expect(no('dead_setting')).toMatch(/deploy or build tool/)
    expect(no('unsafe_exec')).toMatch(/only in a test/)
  })

  it('keep the ones that caught real things in their own words', () => {
    expect(titleOf('authz_removed')).toBe(
      'Does this change remove or weaken a permission check on an operation that already had one?',
    )
    expect(titleOf('error_swallowed')).toBe(
      'Does this change catch an error and carry on without reporting it anywhere?',
    )
  })

  it('raise sql_injection to its own bar, and never lower one below the report', () => {
    const reading = {
      version: 'v',
      answers: { sql_injection: 0.75, error_swallowed: 0.75, path_traversal: 0.5 },
      where: {},
      severity: null,
      files: 1,
      part: null,
    }
    expect(raisedIn(reading, 0.6)).toEqual(['error_swallowed'])
    expect(raisedIn({ ...reading, answers: { sql_injection: 0.82 } }, 0.6)).toEqual([
      'sql_injection',
    ])
    expect(barOf('sql_injection', 0.9)).toBe(0.9)
    expect(barOf('error_swallowed', 0.6)).toBe(0.6)
    for (const bar of Object.values(RAISED)) expect(bar).toBeGreaterThan(0.6)
  })
})

describe('what the record hands the window', () => {
  it('is every finding with what its agent said and which way it was judged, never the verdict’s words', async () => {
    const { loaded, worktree, key } = await flagged()
    expect((await loaded.findings()).findings).toMatchObject([
      { key, tasks: ['shop/add-refunds'], stillThere: true, account: null, verdict: null },
    ])
    await loaded.call(
      'jev_account',
      { finding: key, did: 'not real', said: 'covered by test/refund.test.ts' },
      agentAsking('shop/add-refunds', worktree),
    )
    await loaded.call(
      'jev_verdict',
      { finding: key, was: 'false positive', said: 'src/refund.ts has a test beside it' },
      asked,
    )
    const { findings, problems } = await loaded.findings()
    expect(problems).toEqual([])
    expect(findings[0]?.account).toMatchObject({
      did: 'not real',
      said: 'covered by test/refund.test.ts',
    })
    expect(findings[0]?.verdict).toEqual({ was: 'false positive', at: expect.any(String) })
    expect(findings[0]?.asked).toBe(titleOf(findings[0]?.question ?? ''))
  })

  it('is every reading too, so a change nobody read is told from one that raised nothing', async () => {
    const { loaded } = await flagged()
    const { readings, problems, asked: judges } = await loaded.readings()
    expect({ problems, judges }).toEqual({ problems: [], judges: 1 })
    expect(readings).toMatchObject([{ project: 'shop', tasks: ['shop/add-refunds'], part: null }])
    expect(readings[0]?.at).toBeGreaterThan(0)
    expect(readings[0]?.files).toBeGreaterThan(0)
    expect(readings[0]?.head).toMatch(/^[0-9a-f]{40}$/)
  })
})
