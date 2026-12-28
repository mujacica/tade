import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { finishedFrom, type Queued, queueStateOf, readyToStart } from '@tade/core'
import { loadConfig } from '@tade/core/config-file'
import { readTaskFileAt } from '@tade/core/task-file-read'
import { describe, expect, it } from 'vitest'
import { parse } from 'yaml'
import { mkrepo, runGit, tmp } from '../../../test/fixtures/mkrepo.ts'
import { ensureServerFile } from '../src/home.ts'
import {
  handOver,
  leavesOf,
  migrate,
  planMigration,
  settingFate,
  taskFate,
} from '../src/migrate.ts'
import { readServerJournal } from '../src/read.ts'

// A local Tade's home as ipax's looks, made by hand from the files a window
// writes: a journal with samples and a line nobody can read, notes, a
// schedule, Jev's reviews, a project whose checkout is a real repository with
// an agent's branch on it, tasks in each state, documents, and the things that
// must never move — a subscription's sign-in, the window's lanes, another
// machine's journal.

const line = (seq: number, ts: string, type: string, over: Record<string, unknown> = {}) =>
  JSON.stringify({
    seq,
    ts,
    type,
    urgency: 'routine',
    task: null,
    lane: null,
    run: null,
    detail: {},
    ...over,
  })

function localHome(): { from: string; root: string; origin: string } {
  const repo = mkrepo({ remote: true })
  repo.git('branch', 'tade/half-done')
  const from = join(tmp('tade-old-home-'), '.tade')
  const write = (path: string, text: string) => {
    mkdirSync(join(from, path, '..'), { recursive: true })
    writeFileSync(join(from, path), text)
  }
  write(
    'machine.json',
    JSON.stringify({
      id: '49d4b893-3dd2-4e8d-9ab5-0d3690dac283',
      epoch: { id: 'dc65e8d425ada0ac', at: '2026-11-24T15:35:46.363Z' },
    }),
  )
  write(
    'events.jsonl',
    [
      line(1, '2026-11-24T15:35:46.363Z', 'tade_opened'),
      line(2, '2026-11-24T15:40:00.000Z', 'task_created', { task: 'tade/old-one' }),
      line(3, '2026-11-24T15:41:00.000Z', 'output', {
        urgency: 'trace',
        lane: 'tade/old-one/agent',
        detail: { bytes: 900 },
      }),
      line(4, '2026-11-25T10:00:00.000Z', 'usage', { task: 'tade/old-one', detail: { usd: 0.42 } }),
      line(5, '2026-11-25T11:00:00.000Z', 'task_done', {
        task: 'tade/old-one',
        urgency: 'notable',
      }),
      line(6, '2026-12-09T08:00:00.000Z', 'queue_started', { task: 'tade/working' }),
      '{"seq": 7, "this is not',
      line(8, '2026-12-09T09:00:00.000Z', 'commit_seen', {
        task: 'tade/working',
        detail: { sha: 'abc' },
      }),
    ].join('\n') + '\n',
  )
  write(
    'memory.jsonl',
    `${JSON.stringify({ text: 'Payments talks to ledger over the queue, NOT http.', scope: 'tade', by: 'you', at: '2026-11-30T10:00:00.000Z' })}\nnot a note\n${JSON.stringify({ text: 'Test only your own tests.', scope: null, by: 'you', at: '2026-12-01T10:00:00.000Z' })}\n`,
  )
  write(
    'schedules.jsonl',
    `${JSON.stringify({ op: 'set', schedule: { id: 'nightly', name: 'nightly' }, by: 'you', at: '2026-12-01T00:00:00.000Z' })}\n`,
  )
  write('jev/reviews.jsonl', `${JSON.stringify({ kind: 'finding', id: 'f1' })}\n`)
  write('jev/version.json', '{}')
  write(
    'config.yaml',
    [
      'projects:',
      `  tade:\n    root: ${repo.root}\n    push: never`,
      'workspace:\n  driver: tmux',
      [
        'surfaces:\n  web:\n    enabled: true\n  intake:\n    enabled: true\n    sources:',
        '      github:\n        accept: true\n        reply: true\n        from: [a-maintainer]\n        projects: [tade]',
        '      linear:\n        accept: true\n        from: [lin-user-1]\n        mode: propose',
        '      cli:\n        accept: true',
      ].join('\n'),
      'extensions:\n  jev:\n    enabled: true\n    key: jev-from-the-laptop\n  sentry:\n    token: sentry-from-the-laptop\n    org: amir',
      'accounts:\n  personal:\n    harness: claude-code\n    kind: subscription',
      'agents:\n  instructions: Test only your own tests.',
      'nonsense:\n  key: 1',
      '',
    ].join('\n'),
  )
  const task = (folder: string, yaml: string) =>
    write(`projects/tade/tasks/${folder}/task.yaml`, yaml)
  task('old-one', 'id: tade/old-one\nproject: tade\nparked: false\n')
  task('queued', 'id: tade/queued\nproject: tade\nparked: false\nstart:\n  prompt: do it\n')
  task('parked', 'id: tade/parked\nproject: tade\nparked: true\n')
  task('working', 'id: tade/working\nproject: tade\nparked: false\nstart:\n  prompt: go\n')
  write('projects/tade/tasks/working/context.md', 'what the person asked\n')
  write('projects/tade/documents/old-one/plan.md', '# the plan\n')
  write('projects/tade/checks.jsonl', `${JSON.stringify({ run: 'r1', tree: 't1', ok: true })}\n`)
  write('projects/tade/batch/tree/file', 'x')
  write('projects/tade/checks.lock', '1')
  write('accounts/personal/.credentials.json', '{"token":"a-subscription"}')
  write('lanes.json', '[]')
  write('machines/laptop/events.jsonl', '')
  write('mystery.txt', 'nobody knows')
  return { from, root: repo.root, origin: repo.remote! }
}

describe('the rules, pure', () => {
  it('reads a task’s fate from its file and the journal', () => {
    expect(taskFate({ start: {} }, { done: true, started: true })).toBe('finished')
    expect(taskFate({ parked: true, start: {} }, { done: false, started: true })).toBe('parked')
    expect(taskFate({ start: {} }, { done: false, started: false })).toBe('queued')
    expect(taskFate({ start: {} }, { done: false, started: true })).toBe('unfinished')
    expect(taskFate({}, { done: false, started: false })).toBe('unfinished')
  })

  it('leaves what belongs to the old machine, keeps the server’s own, and carries the rest', () => {
    const server = {
      has: (key: string) => key === 'extensions.jev.key',
      projects: new Set(['mine']),
    }
    expect(settingFate('workspace.driver', 'tmux', server).fate).toBe('left')
    expect(settingFate('accounts.personal.kind', 'subscription', server).fate).toBe('left')
    expect(settingFate('surfaces.web.enabled', true, server).fate).toBe('left')
    // Intake grants are the server's to honour now; the local door's are gone.
    expect(settingFate('surfaces.intake.sources.github.from', ['a'], server).fate).toBe('carried')
    expect(settingFate('surfaces.intake.enabled', true, server).fate).toBe('carried')
    expect(settingFate('surfaces.intake.sources.cli.accept', true, server)).toMatchObject({
      fate: 'left',
      why: expect.stringMatching(/^surfaces\.intake\.sources\.cli/),
    })
    // Never one leaf of the old grant into one the server wrote: that would widen it.
    // The server wrote its own GitHub grant: who may file, and nothing else.
    const theirs = 'surfaces.intake.sources.github.from'
    const granted = {
      has: (key: string) => theirs === key || theirs.startsWith(`${key}.`),
      projects: new Set<string>(),
    }
    expect(settingFate('surfaces.intake.sources.github.mode', 'start', granted)).toMatchObject({
      fate: 'theirs',
      why: 'the server has intake grants of its own',
    })
    expect(settingFate('extensions.jev.key', 'k', server).fate).toBe('theirs')
    expect(settingFate('projects.mine.push', 'never', server).fate).toBe('theirs')
    expect(settingFate('agents.instructions', 'x', server)).toMatchObject({ fate: 'carried' })
    // A group comes whole or not at all, and a project's place in one with it.
    expect(settingFate('groups.client.push', 'branch', server).fate).toBe('carried')
    expect(settingFate('projects.app.group', 'client', server).fate).toBe('carried')
    const grouped = { ...server, has: (key: string) => key === 'groups.client' }
    expect(settingFate('groups.client.push', 'branch', grouped)).toMatchObject({
      fate: 'theirs',
      why: 'the server has a group called client of its own',
    })
    expect(settingFate('nonsense.key', 1, server)).toMatchObject({ fate: 'left' })
    expect(leavesOf({ a: { b: 1, c: [1, 2] } })).toEqual([
      ['a.b', 1],
      ['a.c', [1, 2]],
    ])
  })
})

describe('tade server migrate', () => {
  it('plans without writing a byte, naming what moves, what stays and why', async () => {
    const { from, root } = localHome()
    const home = join(tmp('tade-server-'), 'server')
    const plan = await planMigration({ from, home })
    expect(plan.blockers).toEqual([])
    expect(existsSync(home)).toBe(false)
    expect(plan.machine).toEqual({
      id: '49d4b893-3dd2-4e8d-9ab5-0d3690dac283',
      epoch: 'dc65e8d425ada0ac',
    })
    expect(plan.journal).toMatchObject({
      lines: 8,
      carried: 6,
      unreadable: 1,
      samples: { output: 1 },
    })
    expect(Object.fromEntries(plan.tasks.map((one) => [one.id, one.fate]))).toEqual({
      'tade/old-one': 'finished',
      'tade/queued': 'queued',
      'tade/parked': 'parked',
      'tade/working': 'unfinished',
    })
    expect(plan.before).toEqual([
      expect.stringContaining('tade/working was started and never finished'),
    ])
    expect(plan.projects).toEqual([
      expect.objectContaining({
        name: 'tade',
        was: root,
        source: { kind: 'checkout', path: root },
        theirs: false,
      }),
    ])
    const left = plan.left.map((one) => one.path.slice(from.length + 1))
    expect(left).toEqual(
      expect.arrayContaining([
        'accounts',
        'lanes.json',
        'machines',
        'machine.json',
        'mystery.txt',
        'projects/tade/batch',
        'projects/tade/checks.lock',
      ]),
    )
    expect(plan.left.find((one) => one.path.endsWith('mystery.txt'))?.why).toMatch(/not known/)
    const fates = Object.fromEntries(plan.settings.map((one) => [one.key, one.fate]))
    expect(fates).toMatchObject({
      'projects.tade.push': 'carried',
      'workspace.driver': 'left',
      'accounts.personal.kind': 'left',
      'extensions.jev.key': 'carried',
      'agents.instructions': 'carried',
      'nonsense.key': 'left',
    })
  })

  it('imports once: the journal carried on with its times, notes verbatim, tasks, a clone, and settings by name', async () => {
    const { from, origin } = localHome()
    const home = join(tmp('tade-server-'), 'server')
    // The server set up beside it already holds its own Jev key.
    mkdirSync(home, { recursive: true, mode: 0o700 })
    writeFileSync(join(home, 'config.yaml'), 'extensions:\n  jev:\n    key: the-servers-own\n', {
      mode: 0o600,
    })
    const before = (await ensureServerFile(home)).file.epoch.id

    const done = await migrate({ from, home, trouble: () => {} })
    expect(done.epoch).not.toBe(before)

    const lines = await readServerJournal(home, { where: {}, order: 'asc', limit: 1_000 })
    const carried = lines.filter(
      (one) => one.seq >= done.carried!.first && one.seq <= done.carried!.last,
    )
    expect(carried.map((one) => [one.type, one.ts])).toEqual([
      ['tade_opened', '2026-11-24T15:35:46.363Z'],
      ['task_created', '2026-11-24T15:40:00.000Z'],
      ['usage', '2026-11-25T10:00:00.000Z'],
      ['task_done', '2026-11-25T11:00:00.000Z'],
      ['queue_started', '2026-12-09T08:00:00.000Z'],
      ['commit_seen', '2026-12-09T09:00:00.000Z'],
    ])
    expect(carried.every((one) => one.actor === undefined && one.for === undefined)).toBe(true)
    const record = lines.find((one) => one.type === 'home_migrated')!
    expect(record.detail).toMatchObject({
      machine: '49d4b893-3dd2-4e8d-9ab5-0d3690dac283',
      first: done.carried!.first,
      last: done.carried!.last,
      samples: { output: 1 },
      tasks: { queued: 1, parked: 2, finished: 1 },
      projects: ['tade'],
    })
    // Settings by name, never a value, in the journal or anywhere it says.
    const journalText = JSON.stringify(lines)
    expect(journalText).not.toContain('jev-from-the-laptop')
    expect(journalText).not.toContain('sentry-from-the-laptop')
    expect(journalText).not.toContain('a-subscription')
    const changed = lines
      .filter((one) => one.type === 'config_changed')
      .map((one) => one.detail.path)
    expect(changed).toEqual(
      expect.arrayContaining([
        'projects.tade.root',
        'extensions.sentry.token',
        'agents.instructions',
      ]),
    )
    expect(changed).not.toContain('extensions.jev.key')

    const config = parse(readFileSync(join(home, 'config.yaml'), 'utf8'))
    expect(config.projects.tade).toEqual({ root: join(home, 'repos', 'tade'), push: 'never' })
    expect(config.extensions.jev.key).toBe('the-servers-own')
    expect(config.extensions.sentry.token).toBe('sentry-from-the-laptop')
    expect(config.workspace).toBeUndefined()
    expect(config.accounts).toBeUndefined()
    // Who may file from GitHub and Linear, and how far, carried as written;
    // the old machine's away view and its local door are not.
    expect(config.surfaces).toEqual({
      intake: {
        enabled: true,
        sources: {
          github: { accept: true, reply: true, from: ['a-maintainer'], projects: ['tade'] },
          linear: { accept: true, from: ['lin-user-1'], mode: 'propose' },
        },
      },
    })
    expect(config.nonsense).toBeUndefined()
    expect((await loadConfig(join(home, 'config.yaml'))).ok).toBe(true)

    // Notes, verbatim, the unreadable line left; the rest appended.
    expect(readFileSync(join(home, 'memory.jsonl'), 'utf8')).toBe(
      readFileSync(join(from, 'memory.jsonl'), 'utf8').replace('not a note\n', ''),
    )
    expect(readFileSync(join(home, 'schedules.jsonl'), 'utf8')).toBe(
      readFileSync(join(from, 'schedules.jsonl'), 'utf8'),
    )
    expect(existsSync(join(home, 'jev', 'reviews.jsonl'))).toBe(true)
    expect(existsSync(join(home, 'projects/tade/checks.jsonl'))).toBe(true)
    expect(readFileSync(join(home, 'projects/tade/documents/old-one/plan.md'), 'utf8')).toBe(
      '# the plan\n',
    )

    // Tasks: queued and parked carried as they were, the unfinished one parked, the finished one not.
    const taskFile = (folder: string) =>
      parse(readFileSync(join(home, 'projects/tade/tasks', folder, 'task.yaml'), 'utf8'))
    expect(taskFile('queued')).toMatchObject({ parked: false, start: { prompt: 'do it' } })
    expect(taskFile('parked').parked).toBe(true)
    expect(taskFile('working').parked).toBe(true)
    expect(readFileSync(join(home, 'projects/tade/tasks/working/context.md'), 'utf8')).toBe(
      'what the person asked\n',
    )
    expect(existsSync(join(home, 'projects/tade/tasks/old-one'))).toBe(false)

    // Never moved.
    expect(existsSync(join(home, 'accounts'))).toBe(false)
    expect(existsSync(join(home, 'lanes.json'))).toBe(false)
    expect(existsSync(join(home, 'machines', 'laptop'))).toBe(false)
    expect(existsSync(join(home, 'projects/tade/batch'))).toBe(false)

    // The checkout is a clone, every branch of it a branch, origin where it pointed.
    const clone = join(home, 'repos', 'tade')
    expect(
      runGit(clone, 'branch', '--format=%(refname:short)').split('\n').filter(Boolean).sort(),
    ).toEqual(['main', 'tade/half-done'])
    expect(runGit(clone, 'remote', 'get-url', 'origin').trim()).toBe(origin)

    // Twice is refused, and says where it went the first time.
    const again = await planMigration({ from, home })
    expect(again.blockers.join('\n')).toMatch(/carried into .* already, at lines/)
    await expect(migrate({ from, home })).rejects.toThrow(/nothing was imported/)
  })

  it('carries a queued chain the server’s queue starts: behind the switch’s own task, and behind one finished and left', async () => {
    const { from } = localHome()
    const write = (path: string, text: string) => {
      mkdirSync(join(from, path, '..'), { recursive: true })
      writeFileSync(join(from, path), text)
    }
    // The switch's own task, started and not finished when the copy is made.
    writeFileSync(
      join(from, 'events.jsonl'),
      `${readFileSync(join(from, 'events.jsonl'), 'utf8')}${line(9, '2026-12-10T03:00:00.000Z', 'queue_started', { task: 'tade/switch' })}\n`,
    )
    const task = (folder: string, yaml: string) =>
      write(`projects/tade/tasks/${folder}/task.yaml`, yaml)
    task('switch', 'id: tade/switch\nproject: tade\nparked: false\nstart:\n  prompt: switch\n')
    const queued = (folder: string, after: string, why: string, prompt: string) =>
      task(
        folder,
        `id: tade/${folder}\nproject: tade\nintent_spoken: ${prompt}\ncreated: 2026-12-09T08:37:55.498Z\nparked: false\nstart:\n  after:\n    - task: ${after}\n      why: ${why}\n  prompt: ${prompt}\n`,
      )
    queued('p3', 'tade/switch', 'the server first', 'phase three, in a box')
    queued('p4', 'tade/p3', 'phase three first', 'phase four')
    queued('behind-old', 'tade/old-one', 'the old one first', 'after the old one')
    write('projects/tade/tasks/p3/context.md', 'what phase three is for\n')
    write('projects/tade/documents/p3/notes.md', '# notes for phase three\n')
    const home = join(tmp('tade-server-'), 'server')

    // Without the switch's task named, the plan says the chain would wait for ever.
    const unnamed = await planMigration({ from, home })
    expect(unnamed.before).toContainEqual(
      expect.stringMatching(
        /^tade\/p3 waits on tade\/switch, which is carried parked.*--finishes tade\/switch/,
      ),
    )
    expect(unnamed.before.join('\n')).not.toContain('tade/p4 waits')
    expect((await planMigration({ from, home, finishes: ['tade/nope'] })).blockers).toContainEqual(
      expect.stringMatching(/tade\/nope is not a task in/),
    )

    const named = await planMigration({ from, home, finishes: ['tade/switch'] })
    expect(named.finishes).toEqual(['tade/switch'])
    expect(named.before.join('\n')).not.toContain('tade/switch')
    expect(named.blockers).toEqual([])
    await migrate({ from, home, finishes: ['tade/switch'], trouble: () => {} })

    // The switch's task is finished on the server, after everything carried, and stays behind.
    const events = await readServerJournal(home, { where: {}, order: 'asc', limit: 1_000 })
    const finishedAt = events.findIndex(
      (one) => one.type === 'task_done' && one.task === 'tade/switch',
    )
    expect(finishedAt).toBeGreaterThan(events.findIndex((one) => one.type === 'queue_started'))
    expect(events[finishedAt]!.detail).toMatchObject({ by: 'you' })
    expect(existsSync(join(home, 'projects/tade/tasks/switch'))).toBe(false)

    // The chain arrives whole: its waits and why, its prompts, its context and its documents.
    const carried = new Map<string, Queued>()
    for (const folder of ['p3', 'p4', 'behind-old']) {
      const read = await readTaskFileAt(join(home, 'projects/tade/tasks', folder, 'task.yaml'))
      if (read.kind !== 'ok') throw new Error(`${folder}: ${JSON.stringify(read)}`)
      carried.set(`tade/${folder}`, {
        task: `tade/${folder}`,
        project: 'tade',
        parked: read.value.parked === true,
        start: read.value.start!,
      })
    }
    expect(carried.get('tade/p3')!.start).toMatchObject({
      after: [{ task: 'tade/switch', why: 'the server first' }],
      prompt: 'phase three, in a box',
    })
    expect(carried.get('tade/p4')!.start.after).toEqual([
      { task: 'tade/p3', why: 'phase three first' },
    ])
    expect(readFileSync(join(home, 'projects/tade/tasks/p3/context.md'), 'utf8')).toBe(
      'what phase three is for\n',
    )
    expect(readFileSync(join(home, 'projects/tade/documents/p3/notes.md'), 'utf8')).toBe(
      '# notes for phase three\n',
    )

    // The server's queue, by its own rule over its own journal: the one behind
    // the switch and the one behind the task left on the old machine start; the
    // next in the chain waits for the first.
    const facts = {
      tasks: new Map(
        [...carried.keys()].map((id) => [id, { state: 'queued' as const, reason: '' }]),
      ),
      finished: finishedFrom(events),
      events,
      now: Date.parse('2026-12-10T04:00:00.000Z'),
    }
    const items = [...carried.values()]
    expect(readyToStart(items, facts, new Map()).sort()).toEqual(['tade/behind-old', 'tade/p3'])
    expect(queueStateOf(carried.get('tade/p4')!, facts)).toEqual({
      kind: 'waiting',
      on: ['tade/p3'],
    })
  })

  it('refuses a home a running Tade holds: it reads a copy, never the live one', async () => {
    const { from } = localHome()
    writeFileSync(join(from, 'tade.lock'), `${process.pid}\n`)
    const plan = await planMigration({ from, home: join(tmp('tade-server-'), 'server') })
    expect(plan.blockers.join('\n')).toMatch(/held by a running Tade .* never a live home/)
  })

  it('clones from the bundle the old home’s user made, where the checkout cannot be read', async () => {
    const { from, root, origin } = localHome()
    mkdirSync(join(from, 'repos'))
    runGit(root, 'bundle', 'create', join(from, 'repos', 'tade.bundle'), '--all')
    writeFileSync(join(from, 'repos', 'tade.origin'), `${origin}\n`)
    // The checkout is gone as far as this user can tell.
    const text = readFileSync(join(from, 'config.yaml'), 'utf8').replace(root, '/nowhere/tade')
    writeFileSync(join(from, 'config.yaml'), text)
    const home = join(tmp('tade-server-'), 'server')
    const plan = await planMigration({ from, home })
    expect(plan.projects[0]).toMatchObject({ source: { kind: 'bundle' }, origin })
    await migrate({ from, home, trouble: () => {} })
    const clone = join(home, 'repos', 'tade')
    expect(runGit(clone, 'branch', '--format=%(refname:short)')).toContain('tade/half-done')
    expect(runGit(clone, 'remote', 'get-url', 'origin').trim()).toBe(origin)
  })

  it('refuses a project whose name would reach outside the server’s folders', async () => {
    const { from } = localHome()
    writeFileSync(
      join(from, 'config.yaml'),
      `${readFileSync(join(from, 'config.yaml'), 'utf8')}projects:\n  ../../escape:\n    root: /tmp\n`.replace(
        /^projects:\n {2}tade:[\s\S]*?(?=^workspace)/m,
        '',
      ),
    )
    const plan = await planMigration({ from, home: join(tmp('tade-server-'), 'server') })
    expect(plan.blockers.join('\n')).toMatch(/"\.\.\/\.\.\/escape" is not a project's name/)
    expect(plan.projects.map((one) => one.name)).not.toContain('../../escape')
  })

  it('names a project it has nothing to clone from, and refuses to import without it', async () => {
    const { from, root } = localHome()
    writeFileSync(
      join(from, 'config.yaml'),
      readFileSync(join(from, 'config.yaml'), 'utf8').replace(root, '/nowhere/tade'),
    )
    const plan = await planMigration({ from, home: join(tmp('tade-server-'), 'server') })
    expect(plan.blockers.join('\n')).toMatch(/tade: neither its checkout .* bundle create/)
  })
})

describe('tade server handover', () => {
  it('copies only what the import carries, bundles each checkout, and the import reads it', async () => {
    const { from, origin } = localHome()
    const to = join(tmp('tade-handover-'), 'import')
    const done = await handOver({ from, to })
    expect(done.bundles).toEqual([
      { project: 'tade', bundle: join(to, 'home', 'repos', 'tade.bundle'), origin },
    ])
    for (const gone of ['accounts', 'lanes.json', 'machines', 'mystery.txt', 'projects/tade/batch'])
      expect(existsSync(join(to, 'home', gone)), gone).toBe(false)
    expect(done.left.map((one) => one.path.slice(from.length + 1))).toEqual(
      expect.arrayContaining(['accounts', 'lanes.json', 'mystery.txt', 'projects/tade/batch']),
    )
    expect(existsSync(join(to, 'home', 'machine.json'))).toBe(true)
    expect(existsSync(join(to, 'home', 'projects/tade/tasks/queued/task.yaml'))).toBe(true)
    const home = join(tmp('tade-server-'), 'server')
    const plan = await planMigration({ from: join(to, 'home'), home })
    expect(plan.blockers).toEqual([])
    expect(plan.projects[0]).toMatchObject({ source: { kind: 'bundle' }, origin })
  })

  it('refuses a home a running Tade holds, and a folder with something in it', async () => {
    const { from } = localHome()
    writeFileSync(join(from, 'tade.lock'), `${process.pid}\n`)
    await expect(handOver({ from, to: join(tmp('tade-handover-'), 'x') })).rejects.toThrow(
      /held by a running Tade .* --while-running/,
    )
    const full = tmp('tade-handover-')
    writeFileSync(join(full, 'something'), '')
    await expect(handOver({ from, to: full, whileRunning: true })).rejects.toThrow(/empty folder/)
  })
})
