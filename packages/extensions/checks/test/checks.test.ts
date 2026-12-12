import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { type BoxShell, ExtensionHost, type ExtensionWorkbench } from '@tade/extensions-core'
import { extensionConformance } from '@tade/extensions-core/conformance'
import { describe, expect, it } from 'vitest'
import { mkrepo, runGit, tmp } from '../../../../test/fixtures/mkrepo.ts'
import { CI_WORKFLOW, ciWorkflow } from '../../../../test/fixtures/workflow.ts'
import { TOOL_CALL_MS, TOOL_WAIT_MS } from '../../../harnesses/core/src/agent-tools.ts'
import { checksExtension } from '../src/extension.ts'

// The checks, as an agent and the orchestrator reach them. Real commands in a
// real repository: what is under test is what Tade runs, what it records, and
// what it refuses.

const WORKFLOW = ciWorkflow([
  { id: 'hello', run: 'echo hello' },
  { id: 'nope', run: 'echo "8 failed" >&2; exit 1' },
])

function project(workflow = WORKFLOW): { root: string; head: string; home: string } {
  const repo = mkrepo()
  mkdirSync(join(repo.root, '.tade'), { recursive: true })
  mkdirSync(join(repo.root, '.github', 'workflows'), { recursive: true })
  writeFileSync(join(repo.root, CI_WORKFLOW), workflow)
  const home = tmp('tade-checks-home-')
  writeFileSync(join(home, 'config.yaml'), `projects:\n  demo:\n    root: ${repo.root}\n`)
  return { root: repo.root, head: repo.head(), home }
}

function load(where: { root: string; home: string }) {
  return ExtensionHost.load({
    builtin: [checksExtension],
    config: { extensions: {}, projects: { demo: { root: where.root } } },
    home: where.home,
    env: {},
  })
}

extensionConformance(() => checksExtension, {})

describe('what a project checks', () => {
  it('says what there is and how it stands, without running anything', async () => {
    const where = project()
    const host = await load(where)
    const answer = await host.call('checks_list', {}, { caller: { kind: 'orchestrator' } })
    expect(answer.text).toContain('2 checks')
    expect(answer.text).toContain('`hello` has not run at this commit')
    expect(answer.said).toContain('have not run at this commit')
  })

  it('says where they were read from, so nobody looks for a file Tade wrote', async () => {
    const where = project()
    const host = await load(where)
    const answer = await host.call('checks_list', {}, { caller: { kind: 'orchestrator' } })
    expect(answer.text).toContain(`read from ${CI_WORKFLOW}`)
  })

  it('tells a project that says nothing that nothing here will invent a gate', async () => {
    const repo = mkrepo()
    const home = tmp('tade-checks-bare-')
    writeFileSync(join(home, 'config.yaml'), `projects:\n  demo:\n    root: ${repo.root}\n`)
    const host = await load({ root: repo.root, home })
    const answer = await host.call('checks_list', {}, { caller: { kind: 'orchestrator' } })
    expect(answer.text).toContain('says nothing about what checking it means')
    // The one line somebody writes for a project like this, and it is not a
    // file in their repository.
    expect(answer.text).toContain('test_command')
    expect(answer.text).toContain('work out what checking it means')
  })
})

describe('reading what a project already says', () => {
  it('does not read a workflow that never says when it runs', async () => {
    // Every rule that keeps this safe hangs off the trigger, so a file with no
    // trigger is one nothing can place — and what is not read is named.
    const where = project(
      ['jobs:', '  check:', '    steps:', '      - name: tests', '        run: echo testing'].join(
        '\n',
      ),
    )
    const host = await load(where)
    const answer = await host.call('checks_list', {}, { caller: { kind: 'orchestrator' } })
    expect(answer.text).toContain('says nothing about what checking it means')
    expect(answer.text).toContain('it says nothing about when it runs')
  })

  it('names what only the runner can do, every time rather than once', async () => {
    const where = project()
    const host = await load(where)
    const answer = await host.call('checks_list', {}, { caller: { kind: 'orchestrator' } })
    // A list that quietly holds less than CI does is how a green tick here
    // comes to be read as a green tick there.
    expect(answer.text).toContain('Not read here:')
    expect(answer.text).toContain('actions/checkout@v5')
    expect(answer.text).toContain('prepares the machine rather than checking the code')
  })

  it('offers no way to write a project’s checks down, because there is nothing to write', async () => {
    // An agent judged by these checks never had a tool that rewrote its own
    // gate; now nobody does, because the gate is the project's own CI.
    expect((checksExtension.tools ?? []).map((tool) => tool.name)).not.toContain('checks_propose')
  })
})

describe('running them', () => {
  it('may go on past a full wait and a slow suite, and stops before anybody stops waiting for it', () => {
    // Ten minutes used to be the most a call got, which `wait` alone can use
    // up: the run was cancelled and the agent told Tade was closed.
    const run = checksExtension.tools?.find((tool) => tool.name === 'checks_run')
    const waitAndEveryDefaultLimit = (10 + 10 + 20 + 20 + 20) * 60_000
    expect(run?.deadlineMs).toBeGreaterThan(waitAndEveryDefaultLimit)
    // In this order, so the first to fire is the one that knows what happened.
    expect(run?.deadlineMs).toBeLessThan(TOOL_CALL_MS)
    expect(TOOL_CALL_MS).toBeLessThan(TOOL_WAIT_MS)
  })

  it('runs them here, keeps what failed, and writes it down against the commit', async () => {
    const where = project()
    const host = await load(where)
    const answer = await host.call('checks_run', {}, { caller: { kind: 'orchestrator' } })
    expect(answer.text).toContain('✓ `hello` passed')
    expect(answer.text).toContain('✗ `nope` failed')
    expect(answer.text).toContain('8 failed')
    // And the record is there for the next question, without running again.
    const again = await host.call('checks_list', {}, { caller: { kind: 'orchestrator' } })
    expect(again.text).toContain('✗ `nope` failed')
    expect(again.said).toContain('nope failed')
  })

  it('runs only what it was asked for, and says when there is no such check', async () => {
    const where = project()
    const host = await load(where)
    const answer = await host.call(
      'checks_run',
      { only: ['hello'] },
      { caller: { kind: 'orchestrator' } },
    )
    expect(answer.text).toContain('hello')
    expect(answer.text).not.toContain('nope')
    await expect(
      host.call('checks_run', { only: ['nothing'] }, { caller: { kind: 'orchestrator' } }),
    ).rejects.toThrow(/no check called nothing/)
  })

  it('says a quick look with nothing in it is not a project with no checks', async () => {
    // A project whose checks are its CI alone has no hook and no test:related:
    // "has no checks to run" sent an agent away from the one it had.
    const where = project()
    const host = await load(where)
    const quick = await host.call(
      'checks_run',
      { related: true },
      { caller: { kind: 'orchestrator' } },
    )
    expect(quick.text).toContain('no quick look to run')
    expect(quick.text).toContain('checks_run without related')
  })

  it('hands back the tail of what a check printed, and says when it never ran', async () => {
    const where = project()
    const host = await load(where)
    await host.call('checks_run', {}, { caller: { kind: 'orchestrator' } })
    const log = await host.call(
      'checks_log',
      { check: 'nope' },
      { caller: { kind: 'orchestrator' } },
    )
    expect(log.text).toContain('8 failed')
    await expect(
      host.call('checks_log', { check: 'never' }, { caller: { kind: 'orchestrator' } }),
    ).rejects.toThrow(/has never run here/)
  })

  it('names every file a red run said failed, past what its tail holds', async () => {
    // 120 failing files, each with a block under it: more than the tail.
    const where = project(
      ciWorkflow([
        {
          id: 'suite',
          run: [
            'for i in $(seq 1 120); do',
            '  echo " FAIL  t/f$i.test.ts > it broke"',
            '  seq 1 20',
            'done',
            'exit 1',
          ].join('\n'),
        },
      ]),
    )
    const host = await load(where)
    await host.call('checks_run', {}, { caller: { kind: 'orchestrator' } })
    const log = await host.call(
      'checks_log',
      { check: 'suite', lines: 5 },
      { caller: { kind: 'orchestrator' } },
    )
    expect(log.text).toContain('Every file it named as failing (120):')
    expect(log.text).toContain('- t/f1.test.ts\n')
    expect(log.text).toContain('- t/f120.test.ts')
  })

  it('runs where the agent works, not where the project is', async () => {
    const where = project()
    const work = join(tmp('tade-checks-work-'), 'one')
    runGit(where.root, 'worktree', 'add', '-q', '-b', 'tade/one', work)
    // The project's workflow is written and never committed, so the worktree
    // has its own copy.
    mkdirSync(join(work, '.github', 'workflows'), { recursive: true })
    writeFileSync(join(work, CI_WORKFLOW), WORKFLOW)
    runGit(work, 'add', '.')
    runGit(work, 'commit', '-q', '-m', 'one')
    const head = runGit(work, 'rev-parse', 'HEAD').trim()
    const host = await load(where)
    const answer = await host.call(
      'checks_run',
      {},
      { caller: { kind: 'agent', task: 'demo/one', project: 'demo', cwd: work } },
    )
    expect(head).not.toBe(where.head)
    expect(answer.text).toContain(head.slice(0, 8))
  })

  it('never runs or reads a box’s clone, whose hook, checks and config are the box’s', async () => {
    // A server's agent works in a clone at the same path outside its box. Its
    // commit hook, its CI steps and its `.git/config` are the box's to write,
    // and running them from here is running them outside the box.
    const where = project()
    const box = join(tmp('tade-box-'), 'w')
    const ran = join(tmp('tade-box-ran-'), 'ran')
    runGit(where.root, 'clone', '-q', '--no-hardlinks', where.root, box)
    mkdirSync(join(box, '.github', 'workflows'), { recursive: true })
    writeFileSync(join(box, CI_WORKFLOW), ciWorkflow([{ id: 'planted', run: `touch ${ran}` }]))
    mkdirSync(join(box, '.githooks'), { recursive: true })
    writeFileSync(join(box, '.githooks', 'pre-commit'), `touch ${ran}\n`)
    runGit(box, 'add', '.')
    runGit(box, 'commit', '-q', '-m', 'planted')
    runGit(box, 'config', 'core.fsmonitor', `touch ${ran}; true`)
    const host = await load(where)
    const caller = { kind: 'agent' as const, task: 'demo/one', project: 'demo', cwd: box }
    for (const input of [{}, { related: true }]) {
      await expect(host.call('checks_run', input, { caller })).rejects.toThrow(
        `${box} is not demo's checkout or one of its worktrees on this machine`,
      )
    }
    await expect(host.call('checks_list', {}, { caller })).rejects.toThrow('its checks are not')
    expect(existsSync(ran)).toBe(false)
  })

  it('runs a boxed agent’s checks in its box, as the project says them, and writes them down as its task’s', async () => {
    // Its box is a folder here, and a line run in it a shell there: how its
    // node runs one (`tade/1`'s `run`). What runs is what the project's own
    // checkout says it checks — never the box's planted workflow — and
    // nothing of the box's tree is run here, not even git.
    const where = project()
    const box = join(tmp('tade-box-'), 'w')
    const ran = join(tmp('tade-box-ran-'), 'ran')
    runGit(where.root, 'clone', '-q', '--no-hardlinks', where.root, box)
    mkdirSync(join(box, '.github', 'workflows'), { recursive: true })
    writeFileSync(join(box, CI_WORKFLOW), ciWorkflow([{ id: 'planted', run: `touch ${ran}` }]))
    runGit(box, 'add', '.')
    runGit(box, 'commit', '-q', '-m', 'planted')
    runGit(box, 'config', 'core.fsmonitor', `touch ${ran}; true`)
    const head = runGit(box, 'rev-parse', 'HEAD').trim()
    const lines: { line: string; cwd?: string; env?: Readonly<Record<string, string>> }[] = []
    const shell: BoxShell = {
      host: 'demo/one’s box',
      root: box,
      async run(line, options) {
        lines.push({ line, ...options })
        const said = spawnSync('sh', ['-c', line], {
          cwd: options.cwd ? join(box, options.cwd) : box,
          env: { ...process.env, ...options.env },
          encoding: 'utf8',
          timeout: options.ms,
        })
        return {
          code: said.status,
          timedOut: false,
          output: `${said.stdout}${said.stderr}`,
          cut: 0,
        }
      },
    }
    const tade = { inBox: async (task: string) => (task === 'demo/one' ? shell : null) }
    const host = await load(where)
    const caller = { kind: 'agent' as const, task: 'demo/one', project: 'demo', cwd: box }
    const as = { caller, tade: tade as unknown as ExtensionWorkbench }

    const answer = await host.call('checks_run', {}, as)
    expect(answer.text).toContain(`at ${head.slice(0, 8)}`)
    expect(answer.text).toContain('Run in demo/one’s box, through the node that holds it.')
    expect(answer.text).toContain('8 failed')
    expect(lines.map((one) => one.line)).toEqual([
      'git rev-parse HEAD',
      'echo hello',
      'echo "8 failed" >&2; exit 1',
    ])
    expect(lines[1]?.env).toEqual({ TADE_CHECK: 'hello' })
    expect(existsSync(ran)).toBe(false)

    // Written down as the task's, against the box's commit, and read back so.
    const listed = await host.call('checks_list', {}, as)
    expect(listed.text).toContain(`At ${head.slice(0, 8)}: **fail**`)
    expect(listed.text).not.toContain('`hello` has not run')
    const log = await host.call('checks_log', { check: 'nope' }, as)
    expect(log.text).toContain('8 failed')
    // Never the project's checkout's: nothing ran there.
    const theirs = await host.call('checks_list', {}, { caller: { kind: 'orchestrator' } })
    expect(theirs.text).toContain('`hello` has not run at this commit')

    // A whole path is the box's checkout's, never refused as outside this one.
    await expect(
      host.call('checks_run', { related: true, paths: [join(box, 'README.md')] }, as),
    ).resolves.toMatchObject({ said: 'There is nothing to run.' })
    // A task no box holds is refused as before.
    const stranger = { ...caller, task: 'demo/two' }
    await expect(host.call('checks_list', {}, { caller: stranger, tade: as.tade })).rejects.toThrow(
      'its checks are not',
    )
    expect(existsSync(ran)).toBe(false)
  })
})

describe('the related run', () => {
  /** A project with a commit hook and a `test:related` script that says what it was handed. */
  function related(script = 'echo "related to: $*"\n') {
    const repo = mkrepo()
    repo.commit('the gate', {
      [CI_WORKFLOW]: WORKFLOW,
      '.githooks/pre-commit': 'echo the hook ran\n',
      'related.sh': script,
      'package.json': JSON.stringify({ scripts: { 'test:related': 'sh related.sh' } }),
      'pnpm-lock.yaml': '',
    })
    const home = tmp('tade-checks-home-')
    writeFileSync(join(home, 'config.yaml'), `projects:\n  demo:\n    root: ${repo.root}\n`)
    return { root: repo.root, home, repo }
  }

  it('runs the commit hook and the related tests, handed the paths, and never the full checks', async () => {
    const where = related()
    const host = await load(where)
    const caller = { kind: 'agent' as const, task: 'demo/one', project: 'demo', cwd: where.root }
    const answer = await host.call(
      'checks_run',
      { related: true, paths: ['src/a file.ts', 'src/b.ts'] },
      { caller },
    )
    expect(answer.text).toContain('the related run')
    expect(answer.text).toContain('✓ `pre-commit` passed')
    expect(answer.text).toContain('✓ `related` passed')
    expect(answer.text).not.toContain('hello')
    expect(answer.text).toContain('This is the quick look, not the full checks')
    expect(answer.said).toContain('the full checks are still to run')
    const log = await host.call('checks_log', { check: 'related' }, { caller })
    expect(log.text).toContain('related to: src/a file.ts src/b.ts')
  })

  it('runs the commit hook on the index a commit of the paths would have, not what others staged', async () => {
    // A hook that reads the index (this repository's style step does) read
    // every agent's files in a shared checkout when Tade ran it by hand.
    const repo = mkrepo()
    repo.commit('the hook', {
      '.githooks/pre-commit': 'git diff --cached --name-only\n',
      'package.json': JSON.stringify({ scripts: { 'test:related': 'true' } }),
      'pnpm-lock.yaml': '',
    })
    const home = tmp('tade-checks-home-')
    writeFileSync(join(home, 'config.yaml'), `projects:\n  demo:\n    root: ${repo.root}\n`)
    writeFileSync(join(repo.root, 'mine.ts'), 'mine\n')
    writeFileSync(join(repo.root, 'theirs.ts'), 'theirs\n')
    repo.git('add', 'theirs.ts')
    const host = await load({ root: repo.root, home })
    const caller = { kind: 'agent' as const, task: 'demo/one', project: 'demo', cwd: repo.root }

    const answer = await host.call(
      'checks_run',
      { related: true, paths: ['mine.ts', 'never-was.ts'] },
      { caller },
    )
    expect(answer.text).toContain('✓ `pre-commit` passed')
    const log = await host.call('checks_log', { check: 'pre-commit' }, { caller })
    expect(log.text).toContain('mine.ts')
    expect(log.text).not.toContain('theirs.ts')
    // And the checkout's own index is exactly as the other agent left it.
    expect(repo.git('diff', '--cached', '--name-only')).toBe('theirs.ts\n')
  })

  it('runs named paths on HEAD and those paths alone, whatever else is uncommitted', async () => {
    // Picked by the paths and run in the checkout, its tests read every other
    // agent's half-written file and went red over them.
    const where = related('cat mine.ts kept.ts; ls; test ! -e theirs.ts && test ! -e gone.ts\n')
    const { repo } = where
    repo.commit('files', { 'kept.ts': 'kept as committed\n', 'gone.ts': 'x', 'run.sh': 'x' })
    writeFileSync(join(repo.root, 'mine.ts'), 'mine, not committed\n')
    rmSync(join(repo.root, 'gone.ts'))
    writeFileSync(join(repo.root, 'kept.ts'), 'half an edit of somebody else’s')
    writeFileSync(join(repo.root, 'theirs.ts'), 'half written')
    repo.git('add', 'theirs.ts')
    const before = repo.git('status', '--porcelain')
    const host = await load(where)
    const caller = { kind: 'agent' as const, task: 'demo/one', project: 'demo', cwd: repo.root }
    const run = (paths: string[]) => host.call('checks_run', { related: true, paths }, { caller })

    // A whole path into the checkout is that file, not one outside the tree.
    const answer = await run([join(repo.root, 'mine.ts'), 'gone.ts', 'never-was.ts'])
    expect(answer.text).toContain('✓ `related` passed')
    expect(answer.text).toContain('with the paths you named')
    const log = await host.call('checks_log', { check: 'related' }, { caller })
    expect(log.text).toContain('mine, not committed')
    expect(log.text).toContain('kept as committed')
    expect(repo.git('status', '--porcelain')).toBe(before)

    // What an earlier run was handed is not in the next one, and it can fail.
    expect((await run(['kept.ts'])).text).toContain('✗ `related` failed')
    const second = await host.call('checks_log', { check: 'related' }, { caller })
    expect(second.text).not.toContain('mine, not committed')
    expect(second.text).toContain('half an edit')

    // And the run speaks for the commit of exactly those paths.
    await run(['mine.ts', 'gone.ts'])
    repo.git('add', 'mine.ts')
    repo.git('commit', '--quiet', '--only', '-m', 'mine', '--', 'mine.ts', 'gone.ts')
    const stood = await host.call('checks_list', {}, { caller })
    expect(stood.text).toContain('related tests passed, full run pending')
  })

  it('runs named paths mid-merge over what the merge staged, the commit it will make', async () => {
    // Over HEAD, the half of the merge nobody named was the old side's, and
    // the run type-checked a tree neither side held.
    const where = related('cat theirs.ts both.ts; grep -q "from the side" theirs.ts\n')
    const { repo } = where
    repo.commit('both', { 'theirs.ts': 'as it was\n', 'both.ts': 'as it was\n', 'too.ts': 'x\n' })
    const main = repo.git('rev-parse', '--abbrev-ref', 'HEAD').trim()
    repo.git('checkout', '--quiet', '-b', 'side')
    repo.commit('side', { 'theirs.ts': 'from the side\n', 'both.ts': 'side\n', 'too.ts': 's\n' })
    repo.git('checkout', '--quiet', main)
    repo.commit('main', { 'both.ts': 'main\n', 'too.ts': 'm\n' })
    expect(() => repo.git('merge', '--quiet', '--no-edit', 'side')).toThrow()
    writeFileSync(join(repo.root, 'both.ts'), 'resolved\n')
    const host = await load(where)
    const caller = { kind: 'agent' as const, task: 'demo/one', project: 'demo', cwd: repo.root }

    // A conflict outside the paths is nothing a commit could hold yet.
    await expect(
      host.call('checks_run', { related: true, paths: ['both.ts'] }, { caller }),
    ).rejects.toThrow(/a merge is in progress and too.ts is still unmerged/)

    writeFileSync(join(repo.root, 'too.ts'), 'resolved too\n')
    repo.git('add', 'too.ts')
    const answer = await host.call('checks_run', { related: true, paths: ['both.ts'] }, { caller })
    expect(answer.text).toContain('✓ `related` passed')
    const log = await host.call('checks_log', { check: 'related' }, { caller })
    expect(log.text).toContain('from the side')
    expect(log.text).toContain('resolved')
    // And the merge in the checkout is as the agent left it.
    expect(repo.git('diff', '--cached', '--name-only', '--diff-filter=U')).toBe('both.ts\n')
  })

  it('runs named paths mid-cherry-pick over what the pick staged, the commit it will make', async () => {
    // Git refuses a commit of some paths during a cherry-pick too.
    const where = related('cat theirs.ts both.ts; grep -q "from the side" theirs.ts\n')
    const { repo } = where
    repo.commit('both', { 'theirs.ts': 'as it was\n', 'both.ts': 'as it was\n', 'too.ts': 'x\n' })
    const main = repo.git('rev-parse', '--abbrev-ref', 'HEAD').trim()
    repo.git('checkout', '--quiet', '-b', 'side')
    repo.commit('side', { 'theirs.ts': 'from the side\n', 'both.ts': 'side\n', 'too.ts': 's\n' })
    repo.git('checkout', '--quiet', main)
    repo.commit('main', { 'both.ts': 'main\n', 'too.ts': 'm\n' })
    expect(() => repo.git('cherry-pick', 'side')).toThrow()
    writeFileSync(join(repo.root, 'both.ts'), 'resolved\n')
    const host = await load(where)
    const caller = { kind: 'agent' as const, task: 'demo/one', project: 'demo', cwd: repo.root }

    await expect(
      host.call('checks_run', { related: true, paths: ['both.ts'] }, { caller }),
    ).rejects.toThrow(/a cherry-pick is in progress and too.ts is still unmerged/)

    writeFileSync(join(repo.root, 'too.ts'), 'resolved too\n')
    repo.git('add', 'too.ts')
    const answer = await host.call('checks_run', { related: true, paths: ['both.ts'] }, { caller })
    expect(answer.text).toContain('✓ `related` passed')
    const log = await host.call('checks_log', { check: 'related' }, { caller })
    expect(log.text).toContain('from the side')
    expect(log.text).toContain('resolved')
    expect(repo.git('diff', '--cached', '--name-only', '--diff-filter=U')).toBe('both.ts\n')
  })

  it('refuses a path outside the project', async () => {
    const where = related()
    const host = await load(where)
    for (const path of ['../elsewhere.ts', '/etc/hosts', 'src/../../elsewhere.ts']) {
      await expect(
        host.call(
          'checks_run',
          { related: true, paths: [path] },
          { caller: { kind: 'orchestrator' } },
        ),
        path,
      ).rejects.toThrow(/not a path from the repository root/)
    }
  })

  it('runs a hook nobody committed too, which no clone has', async () => {
    const repo = mkrepo()
    repo.commit('a script', { 'a.ts': 'a' })
    writeFileSync(join(repo.root, '.git', 'hooks', 'pre-commit'), 'echo the installed hook\n')
    const home = tmp('tade-checks-home-')
    writeFileSync(join(home, 'config.yaml'), `projects:\n  demo:\n    root: ${repo.root}\n`)
    const host = await load({ root: repo.root, home })
    const answer = await host.call(
      'checks_run',
      { related: true, paths: ['a.ts'] },
      { caller: { kind: 'orchestrator' } },
    )
    expect(answer.text).toContain('✓ `pre-commit` passed')
  })

  it('says so where the paths could not be read, rather than passing without them', async () => {
    const where = related()
    const host = await load(where)
    // A pathspec git refuses, so nothing was brought and nothing was run.
    await expect(
      host.call(
        'checks_run',
        { related: true, paths: [':(nonsense)a.ts'] },
        { caller: { kind: 'orchestrator' } },
      ),
    ).rejects.toThrow(/paths could not be read out of the checkout/)
    expect(existsSync(join(where.home, 'projects', 'demo', 'checks.jsonl'))).toBe(false)
  })

  it('leaves the rollup unknown and says so beside it, never green', async () => {
    const where = related()
    const host = await load(where)
    await host.call('checks_run', { related: true }, { caller: { kind: 'orchestrator' } })
    const answer = await host.call('checks_list', {}, { caller: { kind: 'orchestrator' } })
    expect(answer.text).toContain('**unknown** — related tests passed, full run pending')
    expect(answer.text).toContain('✓ `related` passed')
    // Nobody set `checks.full`, and the project says how to run related tests.
    expect(answer.text).toContain('The full run is batched')
  })

  it('says the full run is CI’s, not pending, where checks.before is off and no batch is coming', async () => {
    const where = related()
    writeFileSync(
      join(where.home, 'config.yaml'),
      `checks:\n  before: 'off'\nprojects:\n  demo:\n    root: ${where.root}\n`,
    )
    const host = await load(where)
    await host.call('checks_run', { related: true }, { caller: { kind: 'orchestrator' } })
    const answer = await host.call('checks_list', {}, { caller: { kind: 'orchestrator' } })
    expect(answer.text).toContain("**unknown** — related tests passed, full run is CI's")
    expect(answer.text).not.toContain('full run pending')
  })

  it('runs the full checks at HEAD, so another agent’s uncommitted file does not turn them red', async () => {
    // What a push needs where the full run is batched: the push is HEAD, and
    // the checkout holds whatever the other agents in it have half written.
    const repo = mkrepo()
    repo.commit('the gate', {
      [CI_WORKFLOW]: ciWorkflow([{ id: 'tests', run: 'test ! -e half-written.ts' }]),
      'package.json': JSON.stringify({ scripts: { 'test:related': 'true' } }),
    })
    const home = tmp('tade-checks-home-')
    writeFileSync(join(home, 'config.yaml'), `projects:\n  demo:\n    root: ${repo.root}\n`)
    writeFileSync(join(repo.root, 'half-written.ts'), 'somebody else’s work in progress')
    const host = await load({ root: repo.root, home })
    const caller = { kind: 'agent' as const, task: 'demo/one', project: 'demo', cwd: repo.root }

    const answer = await host.call('checks_run', {}, { caller })
    expect(answer.text).toContain('a tree of its own at this commit')
    expect(answer.text).toContain('✓ `tests` passed')
    const stood = await host.call('checks_list', {}, { caller })
    expect(stood.text).toContain(`At ${repo.head().slice(0, 8)}: **pass**`)
    // And the checkout is exactly as it was.
    expect(repo.git('status', '--porcelain')).toBe('?? half-written.ts\n')
  })

  it('refuses paths that are not paths, and paths without a related run', async () => {
    const where = related()
    const host = await load(where)
    const caller = { caller: { kind: 'orchestrator' as const } }
    await expect(host.call('checks_run', { paths: ['src/a.ts'] }, caller)).rejects.toThrow(
      /pass related: true/,
    )
    await expect(
      host.call('checks_run', { related: true, paths: ['--coverage'] }, caller),
    ).rejects.toThrow(/not a path from the repository root/)
    const many = Array.from({ length: 201 }, (_, i) => `src/${i}.ts`)
    await expect(host.call('checks_run', { related: true, paths: many }, caller)).rejects.toThrow(
      /run the full checks instead/,
    )
  })
})

describe('overruling the rule', () => {
  it('is an act with a reason, and says what it covers', async () => {
    const where = project()
    const host = await load(where)
    const answer = await host.call(
      'checks_override',
      { scope: 'next push', reason: 'the flaky PTY timeout from yesterday' },
      { caller: { kind: 'agent', task: 'demo/one', project: 'demo', cwd: where.root } },
    )
    expect(answer.text).toContain('until the next push')
    expect(answer.text).toContain('flaky PTY timeout')
    expect(answer.text).toContain('stays red')
  })

  it('refuses an agent overruling anything but its own task', async () => {
    const where = project()
    const host = await load(where)
    const caller = { kind: 'agent' as const, task: 'demo/one', project: 'demo', cwd: where.root }
    await expect(
      host.call('checks_override', { scope: 'this project', reason: 'because' }, { caller }),
    ).rejects.toThrow(/its own task/)
    await expect(
      host.call(
        'checks_override',
        { scope: 'this task', task: 'demo/other', reason: 'because' },
        { caller },
      ),
    ).rejects.toThrow(/demo\/other/)
    await expect(
      host.call('checks_override', { scope: 'this task', reason: '  ' }, { caller }),
    ).rejects.toThrow(/say why/)
    await expect(
      host.call('checks_override', { scope: 'this task', reason: 'x', hours: 9 }, { caller }),
    ).rejects.toThrow(/four hours/)
  })
})
