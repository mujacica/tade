import { appendFileSync, readFileSync, statSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import {
  expandHome,
  extensionsRoot,
  projectDir,
  recordsDir,
  runtimeDir,
  tadeHome,
  taskDir,
  taskFolder,
  typedHome,
} from '../src/home.ts'
import {
  attributionFile,
  attributionIn,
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

// Where everything Tade writes about a project goes, and the one way that
// could go wrong.
//
// These are the only roots: a project's folder for what is about the checkout
// everybody shares, a task's for what is about one task's own directory. They
// are pure — nothing here reads or writes anything — so what is worth holding
// is the shape they make and the names they refuse.

describe('where a project and a task are kept', () => {
  const home = '/h/.tade'

  it('is one folder per project, and one per task under it', () => {
    expect(projectDir(home, 'shop')).toBe('/h/.tade/projects/shop')
    expect(taskDir(home, 'shop/refunds')).toBe('/h/.tade/projects/shop/tasks/refunds')
  })

  it('flattens a task id rather than making a folder per level', () => {
    // `tasks/a/b` and the task `a` would otherwise be the same folder.
    expect(taskFolder('shop/a/b')).toBe('a-b')
    expect(taskDir(home, 'shop/a/b')).toBe('/h/.tade/projects/shop/tasks/a-b')
  })

  it('gives a task its own records only when it has a directory of its own', () => {
    // Every task in a project's checkout shares it, so they share one set of
    // records and one lock: four agents there must never start four suites.
    expect(recordsDir(home, 'shop')).toBe('/h/.tade/projects/shop')
    expect(recordsDir(home, 'shop', null)).toBe('/h/.tade/projects/shop')
    expect(recordsDir(home, 'shop', 'shop/refunds')).toBe('/h/.tade/projects/shop/tasks/refunds')
  })

  it('refuses a name that would climb out of the folder above it', () => {
    // A project's name comes out of `config.yaml` and a task's id can reach
    // here as whatever a model put in a tool call. Both are checked by a
    // schema first; this is what stops a path being built out of one that was
    // not. It throws rather than sanitising, because writing to a different
    // folder than the caller asked for is the worse failure.
    for (const bad of ['..', '.', '', 'a/b', 'a\\b']) {
      expect(() => projectDir(home, bad), bad).toThrow(/not a name Tade can make a folder from/)
    }
    for (const bad of ['../../etc/passwd', '..', 'shop/..', 'shop/']) {
      expect(() => taskDir(home, bad), bad).toThrow(/not a name Tade can make a folder from/)
    }
  })
})

describe('the home itself', () => {
  it('is `~/.tade` unless TADE_HOME says otherwise', () => {
    expect(tadeHome({})).toBe(join(homedir(), '.tade'))
    expect(tadeHome({ TADE_HOME: '/somewhere/else' })).toBe('/somewhere/else')
  })

  it('keeps its own tools, unless the config puts them somewhere', () => {
    // A second home reading — and committing — the first one's folder is what
    // the old `~/.tade/extensions` default did, to every test.
    const unset = ConfigSchema.parse({}).orchestrator.extensions
    expect(extensionsRoot('/somewhere/else', unset)).toBe('/somewhere/else/extensions')
    expect(extensionsRoot(tadeHome({}), unset)).toBe(join(homedir(), '.tade', 'extensions'))
    expect(extensionsRoot('/somewhere/else', '~/tools')).toBe(join(homedir(), 'tools'))
  })
})

describe('a path written with ~', () => {
  it('is the home’s, and is written back the way somebody typed it', () => {
    expect(expandHome('~/vrolta')).toBe(join(homedir(), 'vrolta'))
    expect(typedHome(expandHome('~/vrolta'))).toBe('~/vrolta')
    expect(typedHome(homedir())).toBe('~')
    // A folder beside the home whose name starts with it is not in it.
    expect(typedHome(`${homedir()}-old/src`)).toBe(`${homedir()}-old/src`)
    expect(typedHome('/src/shop')).toBe('/src/shop')
  })
})

describe('where a home’s sockets go', () => {
  it('is a short folder named after the home, the same for the same home', () => {
    const at = runtimeDir('/h/.tade', {})
    expect(dirname(at)).toBe(tmpdir())
    expect(basename(at)).toMatch(/^tade-[0-9a-f]{8}$/)
    expect(runtimeDir('/h/.tade', {})).toBe(at)
    expect(runtimeDir('/other/.tade', {})).not.toBe(at)
  })

  it('is the runtime folder the session has, and Tade’s own over that', () => {
    const name = basename(runtimeDir('/h/.tade', {}))
    expect(runtimeDir('/h/.tade', { XDG_RUNTIME_DIR: '/run/user/1000' })).toBe(
      `/run/user/1000/${name}`,
    )
    // Without moving XDG_RUNTIME_DIR, which systemctl --user finds its manager by.
    const both = { XDG_RUNTIME_DIR: '/run/user/1000', TADE_RUNTIME_DIR: '/tmp/suite' }
    expect(runtimeDir('/h/.tade', both)).toBe(`/tmp/suite/${name}`)
    expect(runtimeDir('/h/.tade', { TADE_RUNTIME_DIR: '', XDG_RUNTIME_DIR: '/r' })).toBe(
      `/r/${name}`,
    )
  })
})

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

  it('knows any line that signs the work as a tool’s, and not a change about one', () => {
    const signed = [
      'fix\n\nCo-Authored-By: Claude Opus <noreply@anthropic.com>',
      'fix\n\nCo-authored-by: Copilot <x@users.noreply.github.com>',
      '## Summary\n- x\n\n🤖 Generated with [Claude Code](https://claude.com/claude-code)',
      'Body\n\nGenerated with Claude Code',
      'Written by an AI agent.',
      'This PR is AI-assisted.',
      'done 🤖',
    ]
    for (const words of signed) expect(carriesTrailer(words), words).toBe(true)
    expect(attributionIn('fix\n\nCo-Authored-By: Claude <noreply@anthropic.com>\nok')).toBe(
      'Co-Authored-By: Claude <noreply@anthropic.com>',
    )
    const theirs = [
      'fix\n\nCo-authored-by: Kai Wong <kai@example.com>',
      'Mocks were generated with the pinned mockery v3.9.2.',
      'Add Pickles AI conversations and support rules',
      'Move agent instructions into path-scoped rules; CLAUDE.md points at AGENTS.md',
      'The OpenAPI docs were regenerated by make.',
    ]
    for (const words of theirs) expect(carriesTrailer(words), words).toBe(false)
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
