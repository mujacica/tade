import { generateKeyPairSync } from 'node:crypto'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { newFindings } from '@tade/core'
import { ExtensionHost, Unreachable } from '@tade/extensions-core'
import { beforeEach, describe, expect, it } from 'vitest'
import { githubReplay, type ReplayOptions } from '../../../../test/fixtures/forge/github.ts'
import { tmp } from '../../../../test/fixtures/mkrepo.ts'
import { reviewExtension } from '../src/extension.ts'
import { forget } from '../src/forge.ts'
import { NOW, project, reallyExec, worktree } from './repo.ts'

// CI on the branches a project has checked out, which is the half of CI that
// has no review to hang off.
//
// **The repositories are real** (`repo.ts`): a real remote, real commits, real
// worktrees and a real `git push`, because what the watch asks git before it
// asks anybody else is exactly what a fake would have granted for free. What
// CI said is never real — the GitHub replay answers from files, and nothing
// here reaches the network. The rule underneath, and every reason a commit
// cannot be asked about at all, is `commit.test.ts`.

const env = { GITHUB_TOKEN: 'ghp_pretend', PATH: '/usr/bin' }

/** GitHub's own check-runs shape, for the commit a branch is on. */
const checkRuns = (...each: [string, string, string | null][]) => ({
  check_runs: each.map(([name, status, conclusion], n) => ({
    id: 600 + n,
    name,
    status,
    conclusion,
    started_at: '2026-09-19T07:00:00Z',
    completed_at: conclusion === null ? null : '2026-09-19T07:04:00Z',
    html_url: `https://github.com/acme/api/runs/${600 + n}`,
    output: { title: conclusion === 'failure' ? '8 failed' : null },
  })),
})

function load(
  options: ReplayOptions & {
    settings?: Record<string, unknown>
    /** What `extensions.intake` says: where a connected GitHub App's keys are kept. */
    intake?: Record<string, unknown>
    root?: string
    home?: string
    env?: Record<string, string>
    exec?: typeof reallyExec
  } = {},
) {
  const replay = githubReplay({ clock: () => NOW, ...options })
  const home = options.home ?? tmp('tade-branch-home-')
  return {
    replay,
    home,
    host: ExtensionHost.load({
      builtin: [reviewExtension],
      config: {
        extensions: { review: options.settings ?? {}, intake: options.intake ?? {} },
        projects: { api: { root: options.root ?? tmp('tade-branch-empty-') } },
      },
      home,
      env: options.env ?? env,
      fetch: replay.fetch,
      // git is really run; `gh` is the replay's, because a test that spawned
      // the real one would answer out of whoever is signed in on this machine.
      exec: async (command: string, args: readonly string[]) =>
        command === 'gh' ? replay.exec(command, args) : (options.exec ?? reallyExec)(command, args),
      now: () => NOW,
    }),
  }
}

/**
 * One of this extension's watches, turned on in a project — a real
 * `schedules.jsonl` line, because that file is what `watchIsOn` reads and a
 * stub would only answer what this file already believes.
 */
function watchOn(home: string, watch: string, options: { paused?: boolean } = {}): string {
  const id = watch.replace('.', '-')
  const line = (op: string, extra: Record<string, unknown>) =>
    `${JSON.stringify({ op, by: 'you', at: '2026-09-01T00:00:00.000Z', ...extra })}\n`
  let text = line('set', {
    schedule: {
      id,
      name: watch,
      project: 'api',
      said: 'watch the checks on my reviews',
      when: { every: '10m' },
      does: { kind: 'watch', watch, input: {}, found: 'agent', most: 2 },
      missed: 'once',
      by: 'you',
      created: '2026-09-01T00:00:00.000Z',
    },
  })
  if (options.paused) text += line('pause', { id })
  writeFileSync(join(home, 'schedules.jsonl'), text)
  return home
}

const look = (host: ExtensionHost) =>
  host.look('review.branch-checks', {
    project: 'api',
    input: {},
    since: null,
    turnedOn: '2026-09-01T00:00:00Z',
  })

beforeEach(() => forget())

describe('watching CI on the branch', () => {
  it('finds the failing check on the commit the branch is really on', async () => {
    const { repo, commit } = project()
    const { host } = load({
      root: repo.root,
      runs: {
        [commit]: checkRuns(['format', 'completed', 'success'], ['tests', 'completed', 'failure']),
      },
    })
    const looked = await look(await host)
    expect(looked.found.map((one) => one.key)).toEqual([`github.com/acme/api@${commit}`])
    expect(looked.found[0]?.title).toBe('tests failing on main — retry refunds once')
    expect(looked.found[0]?.detail).toContain(commit.slice(0, 12))
  })

  it('is one finding for one commit, however many of its checks went red', async () => {
    // Three agents editing one repository over one push, in a checkout they
    // all share, is worse than the failure they were started on.
    const { repo, commit } = project()
    const { host } = load({
      root: repo.root,
      runs: {
        [commit]: checkRuns(
          ['format', 'completed', 'failure'],
          ['types', 'completed', 'failure'],
          ['tests', 'completed', 'failure'],
        ),
      },
    })
    const looked = await look(await host)
    expect(looked.found).toHaveLength(1)
    expect(looked.found[0]?.title).toBe(
      'format, types and 1 more failing on main — retry refunds once',
    )
    expect(looked.found[0]?.detail).toContain('tests')
  })

  it('keys it by the commit, so a workflow re-run never starts a second agent', async () => {
    const { repo, commit } = project()
    const { host } = load({
      root: repo.root,
      runs: { [commit]: checkRuns(['tests', 'completed', 'failure']) },
    })
    const loaded = await host
    const first = await look(loaded)
    const again = await look(loaded)
    expect(first.found).toHaveLength(1)
    expect(again.found.map((one) => one.key)).toEqual(first.found.map((one) => one.key))
    const seen = new Set(first.found.map((one) => one.key))
    expect(newFindings(again.found, seen, 5)).toMatchObject({ fresh: [], acting: [], left: 0 })
  })

  it('finds it again on the commit a fix was pushed as, because that is new', async () => {
    const { repo, commit } = project()
    const after = repo.commit('fix the retry')
    repo.git('push', '-q', 'origin', 'main')
    expect(after).not.toBe(commit)
    const { host } = load({
      root: repo.root,
      runs: {
        [commit]: checkRuns(['tests', 'completed', 'failure']),
        [after]: checkRuns(['tests', 'completed', 'failure']),
      },
    })
    const looked = await look(await host)
    expect(looked.found.map((one) => one.key)).toEqual([`github.com/acme/api@${after}`])
  })

  it('finds nothing while a check is still running on the commit', async () => {
    const { repo, commit } = project()
    const { host } = load({
      root: repo.root,
      runs: {
        [commit]: checkRuns(['tests', 'completed', 'failure'], ['types', 'in_progress', null]),
      },
    })
    expect((await look(await host)).found).toEqual([])
  })

  it('finds nothing on a commit CI has not run anything on', async () => {
    const { repo } = project()
    const { host } = load({ root: repo.root })
    expect((await look(await host)).found).toEqual([])
  })

  it('leaves a branch that has a review open to the watch whose branch it is', async () => {
    // Otherwise two watches find one failure and two agents are started on
    // it, in one checkout, on the same file.
    const { repo, commit } = project({ branch: 'shop/refunds-retry' })
    const { host } = load({
      root: repo.root,
      home: watchOn(tmp('tade-branch-handoff-'), 'review.checks-failed'),
      runs: { [commit]: checkRuns(['tests', 'completed', 'failure']) },
    })
    expect((await look(await host)).found).toEqual([])
  })

  it('keeps that branch itself when the watch it would hand it to is not on', async () => {
    // The hand-off rule was never "a review is somebody else's business", it
    // was "two watches must not start two agents on one failure" — and a watch
    // that is off starts nothing. `review.checks-failed` is off until somebody
    // turns it on, so a project set to push a branch and open a review on it
    // had its red builds watched by nobody at all.
    const { repo, commit } = project({ branch: 'shop/refunds-retry' })
    const { host } = load({
      root: repo.root,
      runs: { [commit]: checkRuns(['tests', 'completed', 'failure']) },
    })
    expect((await look(await host)).found.map((one) => one.key)).toEqual([
      `github.com/acme/api@${commit}`,
    ])
  })

  it('hands nothing over to a watch somebody has paused', async () => {
    const { repo, commit } = project({ branch: 'shop/refunds-retry' })
    const { host } = load({
      root: repo.root,
      home: watchOn(tmp('tade-branch-paused-'), 'review.checks-failed', { paused: true }),
      runs: { [commit]: checkRuns(['tests', 'completed', 'failure']) },
    })
    expect((await look(await host)).found).toHaveLength(1)
  })

  it('asks the forge about HEAD when a push races the two git reads', async () => {
    // The first read sees a local-only commit. The push lands before the
    // count, which then quite correctly answers zero: HEAD is on origin now,
    // and its own CI is the thing to ask about, not an older ancestor's.
    const { repo } = project()
    const commit = repo.commit('pushed while git was looking')
    let pushed = false
    const { host, replay } = load({
      root: repo.root,
      runs: { [commit]: checkRuns(['tests', 'completed', 'failure']) },
      exec: async (command, args) => {
        if (command === 'git' && args.includes('rev-list') && args.includes('--count') && !pushed) {
          pushed = true
          repo.git('push', '-q', 'origin', 'main')
        }
        return reallyExec(command, args)
      },
    })
    const looked = await look(await host)
    expect(pushed).toBe(true)
    expect(looked.found.map((one) => one.key)).toEqual([`github.com/acme/api@${commit}`])
    expect(looked.found[0]?.title).toBe('tests failing on main — pushed while git was looking')
    expect(replay.calls.some((call) => call.includes('check-runs') && call.includes(commit))).toBe(
      true,
    )
  })

  it('finds red CI on the upstream when local HEAD is not pushed', async () => {
    // The busy shared checkout: origin/main has a completed red run, while
    // the local HEAD and the commit below it exist only here. The watch must
    // read the upstream, not mistake the local HEAD for the commit CI ran.
    const { repo, commit } = project()
    const first = repo.commit('one more, not pushed')
    const second = repo.commit('two more, not pushed')
    const short = repo.git('rev-parse', '--short', commit).trim()
    const { host, replay } = load({
      root: repo.root,
      runs: {
        [commit]: checkRuns(['coverage', 'completed', 'failure']),
        [first]: checkRuns(['tests', 'completed', 'failure']),
        [second]: checkRuns(['tests', 'completed', 'failure']),
      },
      logs: { [`${commit}:coverage`]: 'coverage is under its floor\n' },
    })
    const looked = await look(await host)
    expect(looked.found.map((one) => one.key)).toEqual([`github.com/acme/api@${commit}`])
    const line = `origin/main at ${short} is red (coverage); 2 local commits not pushed yet`
    expect(looked.found[0]?.title).toBe(line)
    expect(looked.found[0]?.detail).toContain(line)
    expect(looked.found[0]?.detail).toContain('retry refunds once')
    // Neither local-only sha is ever put to GitHub, even though the replay
    // has a red answer ready for both of them.
    expect(replay.calls.some((call) => call.includes('check-runs') && call.includes(commit))).toBe(
      true,
    )
    expect(replay.calls.some((call) => call.includes(first) || call.includes(second))).toBe(false)
    const finding = looked.found[0]
    if (!finding) throw new Error('the red upstream was not found')
    const started = await looked.agent(finding)
    expect(started.context).toContain(line)
    expect(started.context).toContain('coverage is under its floor')
  })

  it('uses the newest remote ancestor with runs when the branch has no upstream', async () => {
    const { repo, commit: newestRemote } = project()
    const olderRemote = repo.git('rev-parse', 'HEAD~1').trim()
    repo.git('checkout', '-q', '-b', 'shop/refunds-retry')
    const local = repo.commit('local only')
    const short = repo.git('rev-parse', '--short', olderRemote).trim()
    const { host, replay } = load({
      root: repo.root,
      // The newest remote ancestor has not run anything; its parent is red.
      // The local commit is red too, but must never be asked about.
      runs: {
        [olderRemote]: checkRuns(['tests', 'completed', 'failure']),
        [local]: checkRuns(['tests', 'completed', 'failure']),
      },
    })
    const looked = await look(await host)
    expect(looked.found.map((one) => one.key)).toEqual([`github.com/acme/api@${olderRemote}`])
    expect(looked.found[0]?.title).toBe(
      `ancestor ${short} of shop/refunds-retry is red (tests); 1 local commit not pushed yet`,
    )
    expect(
      replay.calls.some((call) => call.includes('check-runs') && call.includes(newestRemote)),
    ).toBe(true)
    expect(replay.calls.some((call) => call.includes(local))).toBe(false)
  })

  it('says a branch that is not on origin at all differently from one merely ahead', async () => {
    const { repo } = project({ branch: 'shop/refunds-retry', pushed: false })
    const { host } = load({ root: repo.root })
    const looked = await look(await host)
    expect(looked.found).toEqual([])
    expect(looked.said).toContain('`shop/refunds-retry` is not on origin at all')
  })

  it('is silent in a project with no remote, and says why once rather than every look', async () => {
    // It is on without anybody turning it on, so a project that will never
    // have a forge must cost nothing and find nothing. What it says is a fact
    // about that project, said where a look is recorded — never a problem,
    // which is what "could not look" is for.
    const { repo } = project({ remote: false })
    const { host } = load({ root: repo.root })
    const looked = await look(await host)
    expect(looked.found).toEqual([])
    expect(looked.said).toContain('has no remote')
  })

  it('says it could not look when the forge refuses, rather than finding nothing', async () => {
    const { repo } = project()
    const { host } = load({ root: repo.root, limited: true })
    await expect(look(await host)).rejects.toThrow(/rate limiting/)
  })

  it('says nothing at all about a green commit, because there is nothing to say', async () => {
    const { repo, commit } = project()
    const { host } = load({
      root: repo.root,
      runs: { [commit]: checkRuns(['tests', 'completed', 'success']) },
    })
    const looked = await look(await host)
    expect(looked.found).toEqual([])
    expect(looked.said).toBeNull()
  })

  it('says a refused credential as that, and lets the forge say what to do about it', async () => {
    // Four ways a look can go wrong and they are not one: this is the one that
    // is fixed by signing in again, and the command for doing that is the
    // forge's own words rather than this extension's — `gh` is GitHub's.
    const { repo } = project()
    const { host } = load({ root: repo.root, refused: true })
    await expect(look(await host)).rejects.toThrow(
      /did not accept the credential: run `gh auth login` — so nothing CI said about acme\/api can be read/,
    )
  })

  it('names the host when nothing came back at all, so the machine can be asked about it', async () => {
    // The one failure here that might not be about this repository. It is
    // thrown as `Unreachable` and not as an ordinary error, because that is
    // the only way the scheduler's reach gets to ask whether this machine has
    // a network before anybody draws a red line about github.com.
    const { repo } = project()
    const { host } = load({ root: repo.root, unreachable: true })
    const err = await look(await host).then(
      () => null,
      (thrown: unknown) => thrown,
    )
    expect(err).toBeInstanceOf(Unreachable)
    expect((err as Unreachable).host).toBe('github.com')
  })

  it('keeps a forge that answered badly as the forge’s own trouble, never the machine’s', async () => {
    // A 500 is an answer, which means something was reached. Reading it as
    // "no network" would pause every watch on the machine over one endpoint
    // having a bad afternoon.
    const { repo } = project()
    const { host } = load({ root: repo.root, serverError: true })
    const err = await look(await host).then(
      () => null,
      (thrown: unknown) => thrown,
    )
    expect(err).toBeInstanceOf(Error)
    expect(err).not.toBeInstanceOf(Unreachable)
    expect((err as Error).message).toMatch(/could not say what ran/)
  })

  it('does not dress a commit the forge has never heard of as a commit nobody pushed', async () => {
    // git says a ref of origin here has it, and the forge says there is no such
    // commit. That is a repository somewhere it should not be — a fork, a
    // mirror, a second remote — and it needs a person, not a quiet line.
    const { repo } = project()
    const { host } = load({ root: repo.root, missingCommit: true })
    await expect(look(await host)).rejects.toThrow(/has no such commit in acme\/api/)
  })
})

describe('watching CI on what an agent pushed from its own worktree', () => {
  // The half of this watch that a project set to push needs. With a worktree
  // each, the commit an agent pushed is never the one the project's checkout is
  // on — so a watch that looked at the root alone watched CI on nobody's work
  // but the person's, and the mode the person asked for first (push a branch
  // and open a review on it) had nothing watching it at all.

  it('finds the failing check on the commit the worktree pushed, not the one main is on', async () => {
    const { repo } = project()
    const own = worktree(repo, 'refunds-retry')
    const { host } = load({
      root: repo.root,
      runs: { [own.commit]: checkRuns(['tests', 'completed', 'failure']) },
    })
    const looked = await look(await host)
    expect(looked.found.map((one) => one.key)).toEqual([`github.com/acme/api@${own.commit}`])
    expect(looked.found[0]?.title).toBe('tests failing on tade/refunds-retry — retry refunds twice')
  })

  it('starts the fix on it, with what failed and the tail of its log', async () => {
    // The other half of what the person asked for: the push is not the end of
    // it. A commit that settles red is picked up whether the agent that pushed
    // it is still running or not, because a lane dies with the window and CI
    // takes longer than a last turn.
    const { repo } = project()
    const own = worktree(repo, 'refunds-retry')
    const { host } = load({
      root: repo.root,
      runs: { [own.commit]: checkRuns(['tests', 'completed', 'failure']) },
      logs: { [`${own.commit}:tests`]: 'FAIL packages/core/test/spend.test.ts\n  8 failed\n' },
    })
    const looked = await look(await host)
    const finding = looked.found[0]
    if (!finding) throw new Error('nothing was found to start work on')
    const started = await looked.agent(finding)
    expect(started.context).toContain(own.commit.slice(0, 12))
    expect(started.context).toContain('8 failed')
    expect(started.prompt).toContain('Reproduce it here before you change anything')
    expect(started.prompt).toContain('Never force-push')
  })

  it('never asks the forge about a worktree commit nothing has pushed', async () => {
    // Remote ancestors may be read to find the CI that actually ran, but the
    // worktree's own local-only sha is never a candidate.
    const { repo } = project()
    const own = worktree(repo, 'refunds-retry', { pushed: false })
    const { host, replay } = load({
      root: repo.root,
      runs: { [own.commit]: checkRuns(['tests', 'completed', 'failure']) },
    })
    expect((await look(await host)).found).toEqual([])
    expect(replay.calls.some((call) => call.includes(own.commit))).toBe(false)
  })

  it('says nothing at all when the project’s own branch was handed to the other watch', async () => {
    // The one that would have said a worktree's sentence about the project: main
    // is red and has a review, so it goes to `review.checks-failed`, and the
    // worktree beside it has nothing pushed. "Nothing pushed yet" is true of the
    // worktree and a lie about the repository, so nothing is said.
    const { repo, commit } = project({ branch: 'shop/refunds-retry' })
    worktree(repo, 'refunds-retry', { pushed: false })
    const { host } = load({
      root: repo.root,
      home: watchOn(tmp('tade-branch-own-'), 'review.checks-failed'),
      runs: { [commit]: checkRuns(['tests', 'completed', 'failure']) },
    })
    const looked = await look(await host)
    expect(looked.found).toEqual([])
    // Nothing kept with the look, which is how "said when it starts being true"
    // stays honest: there is nothing true to say.
    expect(looked.said).toBeNull()
  })

  it('says the project’s own quiet answer, not a worktree’s', async () => {
    // Several kinds of quiet must not become one, and which one a person is
    // told about is the branch they mean by "this project". A worktree with
    // nothing pushed on it is not a fact about the repository.
    const { repo } = project({ remote: false })
    worktree(repo, 'refunds-retry', { pushed: false })
    const { host } = load({ root: repo.root })
    const looked = await look(await host)
    expect(looked.found).toEqual([])
    expect(looked.said).toContain('no remote')
  })
})

describe('a project that belongs to a second account', () => {
  // `~/zahlenzauber`'s remote is `git@github.com-ammujacic:ammujacic/…`: a
  // second GitHub account, reached over an SSH host alias. Asked as whoever
  // `gh` signed in last, GitHub answers "not found" for a repository that is
  // there, and this watch said the project was broken every ten minutes.

  /** A checkout of that repository, on the alias, with a real pushed commit. */
  const onTheAlias = (options: ReplayOptions & { env?: Record<string, string> } = {}) => {
    const { repo, commit } = project({
      remoteUrl: 'git@github.com-ammujacic:ammujacic/zahlenzauber.git',
    })
    return { commit, ...load({ ...options, root: repo.root }) }
  }

  it('asks GitHub as the account the remote names, and reads its checks', async () => {
    const { commit, host, replay } = onTheAlias({
      signedInAs: ['ammujacic', 'mujacica'],
      seenBy: 'ammujacic',
    })
    const looked = await look(await host)
    // It read them, which it could not do as the machine's default sign-in.
    expect(looked.found).toEqual([])
    expect(looked.said).toBeNull()
    expect(replay.calls).toContain('gh auth token --hostname github.com --user ammujacic')
    expect(commit).toBeTruthy()
  })

  it('keys a red commit by the real host, never by somebody\u2019s ssh alias', async () => {
    // An alias is a name for this machine: `github.com-ammujacic` on one
    // laptop and `gh-personal` on the next are the same repository, and a key
    // built out of one would start a second agent on the same failure the
    // moment somebody renamed their ssh config.
    const { repo, commit } = project({
      remoteUrl: 'git@github.com-ammujacic:ammujacic/zahlenzauber.git',
    })
    const { host } = load({
      root: repo.root,
      signedInAs: ['ammujacic'],
      seenBy: 'ammujacic',
      runs: { [commit]: checkRuns(['tests', 'completed', 'failure']) },
    })
    const looked = await look(await host)
    expect(looked.found.map((one) => one.key)).toEqual([
      `github.com/ammujacic/zahlenzauber@${commit}`,
    ])
  })

  it('says which account it is not signed in as, rather than "not found"', async () => {
    // The alias maps to an account `gh` knows nothing about. That is one
    // sentence somebody can act on — and it must name the account, because
    // telling somebody to run `gh auth login` when they are already signed in
    // as somebody else is the unhelpful half of this bug.
    const { host } = onTheAlias({ signedInAs: ['mujacica'] })
    await expect(look(await host)).rejects.toThrow(
      /not signed in as `ammujacic`, which is the account ammujacic\/zahlenzauber's remote names/,
    )
  })

  it('will not use the environment\u2019s token for a remote that named an account', async () => {
    // `$GITHUB_TOKEN` is whichever account this machine holds. Falling back to
    // it here is the same 404 with a credential attached.
    const { host, replay } = onTheAlias({
      signedInAs: ['mujacica'],
      env: { GITHUB_TOKEN: 'ghp_the_machines_default', PATH: '/usr/bin' },
    })
    await expect(look(await host)).rejects.toThrow(/not signed in as `ammujacic`/)
    expect(replay.calls.some((call) => call.startsWith('GET https://'))).toBe(false)
  })

  it('says no access from this account when the sign-in exists and cannot see it', async () => {
    // Signed in as the account the remote named, and that account still cannot
    // see the repository. GitHub hides what you may not see, so this is the
    // same 404 as a commit that is not there — and calling it "no such commit"
    // would send somebody looking at their branch instead of their access.
    const { host } = onTheAlias({ signedInAs: ['ammujacic'], seenBy: 'somebody-else' })
    await expect(look(await host)).rejects.toThrow(
      /no access to ammujacic\/zahlenzauber from this account: github\.com does not show it to `ammujacic`/,
    )
  })
})

describe('what the agent on a red branch is told', () => {
  /** A real repository whose commit CI has run and failed on, with a log kept. */
  const redProject = (settings?: Record<string, unknown>, home?: string) => {
    const { repo, commit } = project()
    return {
      commit,
      ...load({
        root: repo.root,
        runs: { [commit]: checkRuns(['tests', 'completed', 'failure']) },
        logs: {
          [`${commit}:tests`]: 'FAIL packages/core/test/spend.test.ts\n  8 failed, 412 passed\n',
        },
        ...(settings ? { settings } : {}),
        ...(home ? { home } : {}),
      }),
    }
  }

  it('gets the commit, what failed and the tail of its log, and is told to reproduce it here', async () => {
    const { host, commit } = redProject()
    const looked = await look(await host)
    const finding = looked.found[0]
    if (!finding) throw new Error('nothing was found to start work on')
    const started = await looked.agent(finding)
    expect(started.context).toContain(commit.slice(0, 12))
    expect(started.context).toContain('retry refunds once')
    expect(started.context).toContain('8 failed, 412 passed')
    expect(started.prompt).toContain('Reproduce it here before you change anything')
  })

  it('refuses on its own behalf: no force-push, no revert, no merge', async () => {
    const { host } = redProject()
    const looked = await look(await host)
    const finding = looked.found[0]
    if (!finding) throw new Error('nothing was found to start work on')
    const started = await looked.agent(finding)
    expect(started.prompt).toContain('Never force-push')
    expect(started.prompt).toContain('never revert somebody else’s commit')
    expect(started.prompt).toContain('never merge anything')
  })

  it('only reports when the settings do not let checks be fixed unasked', async () => {
    const { host } = redProject({ fix: ['bots'] })
    const looked = await look(await host)
    const finding = looked.found[0]
    if (!finding) throw new Error('nothing was found to start work on')
    const started = await looked.agent(finding)
    expect(started.prompt).toContain('Change nothing and push nothing')
    expect(started.prompt).toContain('do not let checks be fixed without asking')
  })

  it('stops fixing and only reports once this branch has had its attempts', async () => {
    // A watch may only ever add work, and after a few automatic fixes on one
    // branch it says what is wrong instead of trying again all night.
    const home = tmp('tade-branch-attempts-')
    writeFileSync(
      join(home, 'schedules.jsonl'),
      `${JSON.stringify({
        op: 'set',
        by: 'extension:review',
        at: '2026-09-19T00:00:00.000Z',
        schedule: {
          id: 'branch-checks-api',
          name: 'Failing CI on the branch you are on',
          project: 'api',
          said: '',
          when: { every: '10m' },
          does: {
            kind: 'watch',
            watch: 'review.branch-checks',
            input: {},
            found: 'agent',
            most: 2,
          },
          missed: 'once',
          by: 'extension:review',
          created: '2026-09-19T00:00:00.000Z',
        },
      })}\n`,
    )
    const fixed = (n: number, commit: string) =>
      JSON.stringify({
        seq: n,
        ts: new Date(NOW - 60 * 60_000).toISOString(),
        type: 'watch_found',
        urgency: 'notable',
        task: `api/fix-${n}`,
        detail: {
          schedule: 'branch-checks-api',
          key: `github.com/acme/api@${commit}`,
          title: 'tests failing on main',
        },
      })
    writeFileSync(join(home, 'events.jsonl'), `${fixed(1, 'aaaa')}\n${fixed(2, 'bbbb')}\n`)
    const { host } = redProject(undefined, home)
    const looked = await look(await host)
    const finding = looked.found[0]
    if (!finding) throw new Error('nothing was found to start work on')
    const started = await looked.agent(finding)
    expect(started.prompt).toContain('2 automatic fixes in the last 6 hours')
    expect(started.prompt).toContain('Change nothing and push nothing')
  })
})

describe('reading CI as the GitHub App the person connected', () => {
  // PKCS#1, as GitHub hands a key over; the replay checks every token the App
  // signs against the public half, as GitHub does.
  const keys = generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs1', format: 'pem' },
  })
  const app = (repositories: readonly string[]) => ({
    id: '4242',
    publicKey: keys.publicKey,
    installations: [{ id: 7, account: 'acme', repositories }],
  })
  const intake = { github_app_id: '4242', github_app_key: keys.privateKey }

  it('asks a repository the App is installed on as its installation, and finds the same', async () => {
    const { repo, commit } = project()
    const { host, replay } = load({
      root: repo.root,
      intake,
      app: app(['acme/api']),
      runs: { [commit]: checkRuns(['tests', 'completed', 'failure']) },
    })
    const looked = await look(await host)
    expect(looked.found.map((one) => one.key)).toEqual([`github.com/acme/api@${commit}`])
    const asked = replay.calls.flatMap((call, at) =>
      call.includes('/check-runs') ? [replay.as[at]] : [],
    )
    expect(asked).toEqual(['installation 7'])
  })

  it('asks as the person where the App is not installed, exactly as before it existed', async () => {
    const { repo, commit } = project()
    const { host, replay } = load({
      root: repo.root,
      intake,
      app: app(['acme/web']),
      runs: { [commit]: checkRuns(['tests', 'completed', 'failure']) },
    })
    const looked = await look(await host)
    expect(looked.found).toHaveLength(1)
    const asked = replay.calls.flatMap((call, at) =>
      call.includes('/check-runs') ? [replay.as[at]] : [],
    )
    expect(asked).toEqual(['mujacica'])
  })

  it('rings for CI finishing, on the project’s own repository', () => {
    const watches = Object.fromEntries(
      (reviewExtension.watches ?? []).map((one) => [one.id, one.doorbell]),
    )
    expect(watches['branch-checks']).toEqual({
      source: 'github',
      events: ['check_suite', 'workflow_run', 'status'],
    })
    expect(watches['checks-failed']).toEqual(watches['branch-checks'])
    expect(watches.comments?.events).toEqual([
      'pull_request_review',
      'pull_request_review_comment',
      'issue_comment',
    ])
    expect(watches.conflicts?.events).toEqual(['pull_request'])
    for (const id of ['branch-checks', 'checks-failed', 'comments', 'conflicts']) {
      expect(watches[id]?.input).toBeUndefined()
    }
  })
})
