import {
  appendFileSync,
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { readRuns, rollup } from '@tade/checks-core'
import { ConfigSchema, parseConfig, routingOf, type TadeEvent } from '@tade/core'
import { COPY, COPY_AT } from '@tade/extension-jev'
import { ExtensionHost, type ExtensionWorkbench, type GateSaid } from '@tade/extensions-core'
import { extensionConformance } from '@tade/extensions-core/conformance'
import { ScriptedJudge } from '@tade/judge-scripted'
import { makeDeviceKey } from '@tade/protocol/keys'
import { afterEach, describe, expect, it } from 'vitest'
import { mkrepo, tmp } from '../../../../test/fixtures/mkrepo.ts'
import { UNLINKED } from '../../../../test/fixtures/open-door.ts'
import { askOf, askWords } from '../src/ask.ts'
import { accountDir, accountName, accountTrouble, claudeSaid, promptOf } from '../src/checker.ts'
import { copyPoints, wordsIn } from '../src/copy.ts'
import {
  doneGateExtension,
  finishedIn,
  goingNow,
  INSTALL_TITLE,
  sentBack,
  watchesProject,
} from '../src/extension.ts'
import { CHECK, runGate } from '../src/gate.ts'
import { DIGESTS, detect, engineProblem, tellsOf } from '../src/impeccable.ts'
import { forgetJournals, journalLines } from '../src/journal.ts'
import { dayStart, heldBy, windowsFor } from '../src/plan.ts'
import {
  type Finished,
  type Line,
  LOST_MS,
  lastFinished,
  lookedSince,
  overrulesOf,
  readRecord,
  standingOf,
  startsFor,
  startsSince,
  TURN_MS,
  writeLine,
} from '../src/record.ts'
import {
  chosen,
  previewOf,
  shellWord,
  shoot,
  shootCommand,
  sizeOf,
  wholeInstall,
} from '../src/shots.ts'
import { globRegExp, patternsOf, UI_PATTERNS, uiFiles } from '../src/ui.ts'
import {
  checkOf,
  GRADES,
  jsonIn,
  noteFor,
  overruledCheck,
  type Point,
  pointsOf,
  tally,
  wantingLines,
} from '../src/verdict.ts'

// The done-gate. Real git in a real repository, a real journal file, a real
// check record; what stands in is Claude Code (a script on PATH that prints
// what `claude -p --output-format json` prints) and the judge (a table) —
// a test that ran Claude would be a test of somebody's plan.

afterEach(() => forgetJournals())

let seq = 0
function line(
  type: string,
  task: string | null,
  detail: Record<string, unknown>,
  ts = new Date(),
): TadeEvent {
  seq += 1
  return {
    seq,
    ts: ts.toISOString(),
    type,
    urgency: 'routine',
    task,
    lane: null,
    run: null,
    detail,
  } as TadeEvent
}

function graded(id: string, grade: Point['grade'], over: Partial<Point> = {}): Point {
  return { id, point: id, grade, evidence: `${id} evidence`, ...over }
}

function journal(home: string, events: readonly TadeEvent[]): void {
  writeFileSync(
    join(home, 'events.jsonl'),
    `${events.map((one) => JSON.stringify(one)).join('\n')}\n`,
  )
}

/** A `claude` that answers with the points given, and writes down what it was asked. */
function fakeClaude(
  bin: string,
  answer: unknown,
  opts: { usd?: number; error?: boolean } = {},
): string {
  mkdirSync(bin, { recursive: true })
  const said = JSON.stringify({
    type: 'result',
    subtype: opts.error ? 'error_max_budget_usd' : 'success',
    is_error: opts.error === true,
    result: opts.error ? '' : `Here it is:\n${JSON.stringify(answer)}`,
    total_cost_usd: opts.usd ?? 0.09,
    num_turns: 4,
  })
  const asked = join(bin, 'asked.txt')
  const answers = join(bin, 'answer.json')
  writeFileSync(answers, said)
  const script = join(bin, 'claude')
  // The prompt is the last argument; what it prints is what `claude -p --output-format json` does.
  writeFileSync(
    script,
    `#!/bin/sh\nfor last; do :; done\nprintf '%s' "$last" > '${asked}'\nprintf '%s\\n' "$CLAUDE_CONFIG_DIR $*" | head -n 1 >> '${asked}.how'\ncat '${answers}'\n`,
  )
  chmodSync(script, 0o755)
  return asked
}

/** An account's own list of models, as Tade keeps it: read now, so nobody is asked. */
function has(home: string, account: string | null, ...ids: string[]): void {
  mkdirSync(join(home, 'models'), { recursive: true })
  writeFileSync(
    join(home, 'models', `${account ?? 'default'}.json`),
    JSON.stringify({
      account,
      who: null,
      readAt: Date.now(),
      triedAt: Date.now(),
      problem: null,
      models: ids.map((id) => ({ id: `claude-code/${id}`, provider: 'claude-code', name: id })),
    }),
  )
}

/** A runner folder with the Playwright MCP the checker needs (it is never started: claude is fake). */
function runner(home: string): string {
  const dir = join(home, 'runner')
  mkdirSync(join(dir, 'node_modules', '.bin'), { recursive: true })
  writeFileSync(join(dir, 'node_modules', '.bin', 'playwright-mcp'), '#!/bin/sh\n')
  return dir
}

// Ready, as the suite needs it: turned on, a `claude` on PATH and the
// Playwright MCP where it is looked for. Nothing in the suite starts either.
const READY_HOME = tmp('tade-dg-ready-')
fakeClaude(join(READY_HOME, 'bin'), { points: [] })
extensionConformance(() => doneGateExtension, {
  settings: { enabled: true, runner: runner(READY_HOME) },
  env: { PATH: `${join(READY_HOME, 'bin')}:/usr/bin:/bin` },
})

describe('on and off', () => {
  it('is on unless somebody turned it off, like Tade’s other extensions', async () => {
    const host = (settings: Record<string, unknown> | undefined, env = {}) =>
      ExtensionHost.load({
        builtin: [doneGateExtension],
        config: { extensions: settings ? { 'done-gate': settings } : {}, projects: {} },
        home: tmp('tade-dg-home-'),
        env,
      })
    // A config that says nothing, with what it needs here: on, and watching.
    const env = { PATH: `${join(READY_HOME, 'bin')}:/usr/bin:/bin` }
    const on = await host({ runner: runner(READY_HOME) }, env)
    expect(on.list()[0]).toMatchObject({ state: 'ready' })
    expect(on.watches()[0]).toMatchObject({ problem: null, standing: true, gates: true })
    // Nothing installed: it says what to do, and its watch cannot look, so it holds nothing.
    const bare = await host(undefined)
    expect(bare.list()[0]?.state).toBe('needs setup')
    expect(bare.list()[0]?.problem).toMatch(/Claude Code/)
    expect(bare.watches()[0]?.problem).toMatch(/Claude Code/)
    // Turned off stays off.
    expect((await host({ enabled: false })).list()[0]).toMatchObject({
      state: 'off',
      problem: 'turned off',
    })
  })

  it('looks at a project only where `projects` names it, or names none', () => {
    expect(watchesProject({}, 'shop')).toBe(true)
    expect(watchesProject({ projects: [] }, 'shop')).toBe(true)
    expect(watchesProject({ projects: ['site'] }, 'shop')).toBe(false)
    expect(watchesProject({ projects: ['site', 'shop'] }, 'shop')).toBe(true)
  })
})

describe('setting it up: the runner, installed from a button', () => {
  // Turned on with `claude` on PATH and no runner: what is missing is the
  // runner, which one pinned command installs, so the page offers a button.
  const home = tmp('tade-dg-setup-')
  fakeClaude(join(home, 'bin'), { points: [] })
  const env = { PATH: `${join(home, 'bin')}:/usr/bin:/bin` }
  const dir = join(home, 'the runner')
  const load = () =>
    ExtensionHost.load({
      builtin: [doneGateExtension],
      config: { extensions: { 'done-gate': { enabled: true, runner: dir } }, projects: {} },
      home,
      env,
    })

  it('needs setting up while the runner is missing, and offers the whole pinned install', async () => {
    const host = await load()
    const [loaded] = host.list()
    expect(loaded?.state).toBe('needs setup')
    expect(loaded?.install).toEqual({ title: INSTALL_TITLE, command: wholeInstall(dir, '0.0.88') })
    // What it says points at the button, with the line the button types.
    expect(loaded?.problem).toContain(INSTALL_TITLE)
    expect(loaded?.problem).toContain(loaded?.install?.command)
    // The watch says the same, rather than a bare command to type.
    expect(host.watches()[0]?.problem).toContain(INSTALL_TITLE)
  })

  it('installs the MCP, Playwright and both Chromiums into the folder, quoted as one word', () => {
    const line = wholeInstall(dir, '0.0.88')
    expect(line).toContain(
      `--prefix ${shellWord(dir)} playwright@1.64.1 axe-core@4.14.0 @playwright/mcp@0.0.88`,
    )
    expect(line).toContain(
      `${shellWord(join(dir, 'node_modules', '.bin', 'playwright'))} install chromium`,
    )
    // The headless shell the MCP starts is its own Playwright's build, so the MCP installs it.
    expect(line).toContain("playwright-mcp' install-browser --only-shell chromium")
    expect(shellWord('/plain/path')).toBe('/plain/path')
    expect(shellWord("/it's here")).toBe(`'/it'\\''s here'`)
  })

  it('is ready once the runner is there, asked again — no new start, no new settings', async () => {
    const host = await load()
    expect(host.list()[0]?.state).toBe('needs setup')
    mkdirSync(join(dir, 'node_modules', '.bin'), { recursive: true })
    writeFileSync(join(dir, 'node_modules', '.bin', 'playwright-mcp'), '#!/bin/sh\n')
    // Installed by hand, behind the window's back: what it says is stale until asked.
    expect(host.list()[0]?.state).toBe('needs setup')
    await host.askReady('done-gate')
    expect(host.list()[0]).toMatchObject({ state: 'ready', problem: null, install: null })
    expect(host.watches()[0]?.problem).toBeNull()
  })

  it('offers no install where what is missing is Claude Code, which no command here fixes', async () => {
    const host = await ExtensionHost.load({
      builtin: [doneGateExtension],
      config: { extensions: { 'done-gate': { enabled: true, runner: dir } }, projects: {} },
      home,
      env: { PATH: '/nonexistent' },
    })
    expect(host.list()[0]).toMatchObject({ state: 'needs setup', install: null })
    expect(host.list()[0]?.problem).toMatch(/claude/)
  })
})

describe('what is a UI change, read off the diff', () => {
  it('uses the project’s patterns when it gave some, and the defaults otherwise', () => {
    expect(patternsOf(['src/ui/**', 'assets/**'])).toEqual(['src/ui/**', 'assets/**'])
    expect(patternsOf(undefined)).toBe(UI_PATTERNS)
    expect(patternsOf([])).toBe(UI_PATTERNS)
    expect(patternsOf(['', '   '])).toBe(UI_PATTERNS)
    expect(patternsOf('src/ui/**')).toBe(UI_PATTERNS)
  })

  it('takes routes, components, styles and Away, and leaves tests, scripts and pictures', () => {
    const changed = [
      'apps/web/src/routes/plans/+page.svelte',
      'apps/web/src/components/Table.tsx',
      'src/pages/index.astro',
      'src/styles/site.css',
      'packages/web/src/assets/next/screens.js',
      'packages/server/src/desk/desk.js',
      'src/app/settings/page.ts',
      'src/lib/money.ts',
      'packages/core/src/state.ts',
      'apps/web/test/table.test.tsx',
      'src/components/Table.stories.tsx',
      'scripts/shoot.mjs',
      'images/away-page.svg',
      'README.md',
    ]
    expect(uiFiles(changed)).toEqual([
      'apps/web/src/routes/plans/+page.svelte',
      'apps/web/src/components/Table.tsx',
      'src/pages/index.astro',
      'src/styles/site.css',
      'packages/web/src/assets/next/screens.js',
      'packages/server/src/desk/desk.js',
      'src/app/settings/page.ts',
    ])
    expect(uiFiles(['src/lib/money.ts', 'packages/core/src/state.ts'])).toEqual([])
    // A project says its own, and then only that.
    expect(uiFiles(changed, ['src/lib/**'])).toEqual(['src/lib/money.ts'])
  })

  it('counts a phone app’s Swift, Kotlin and Interface Builder files, and leaves its tests out', () => {
    // tade-mobile's own paths: every one of its 24 tasks was skipped as "not ui" on 27 Dec.
    const changed = [
      'App/Sources/Launch.swift',
      'App/Sources/Agents/AgentScreen.swift',
      'TadeKit/Sources/TadeLink/Link.swift',
      'Widgets/Base.lproj/Main.storyboard',
      'ShareExtension/ShareView.xib',
      'android/app/src/main/java/net/tade/InboxScreen.kt',
      'App/Tests/TadeViewTests.swift',
      'App/UITests/ScreensUITests.swift',
      'TadeKit/Tests/TadeProtocolTests/ProtocolTests.swift',
      'android/app/src/androidTest/java/net/tade/InboxTest.kt',
      'android/app/src/main/java/net/tade/InboxScreenTest.kt',
      'project.yml',
      'scripts/screens.sh',
    ]
    expect(uiFiles(changed)).toEqual([
      'App/Sources/Launch.swift',
      'App/Sources/Agents/AgentScreen.swift',
      'TadeKit/Sources/TadeLink/Link.swift',
      'Widgets/Base.lproj/Main.storyboard',
      'ShareExtension/ShareView.xib',
      'android/app/src/main/java/net/tade/InboxScreen.kt',
    ])
  })

  it('reads a glob the way it is written', () => {
    expect(globRegExp('**/*.css').test('a.css')).toBe(true)
    expect(globRegExp('**/*.css').test('a/b/c.css')).toBe(true)
    expect(globRegExp('src/*.ts').test('src/a/b.ts')).toBe(false)
    expect(globRegExp('a/{b,c}/*.js').test('a/c/x.js')).toBe(true)
    expect(globRegExp('a.b').test('axb')).toBe(false)
  })
})

describe('the gate’s record', () => {
  it('folds each task’s standing, including final skips and starts lost with a closed window', () => {
    const now = Date.parse('2026-12-10T12:00:00Z')
    const lines: Line[] = [
      { kind: 'queued', at: now - 5_000, task: 'shop/a', project: 'shop' },
      { kind: 'started', at: now - 4_000, task: 'shop/a', run: 'a1' },
      {
        kind: 'finished',
        at: now - 3_000,
        task: 'shop/a',
        run: 'a1',
        state: 'failed',
        summary: '1 not done',
        usd: null,
        folder: '/runs/a1',
      },
      { kind: 'started', at: now - 1_000, task: 'shop/a', run: 'a2' },
      {
        kind: 'skipped',
        at: now - 900,
        task: 'shop/retry',
        why: 'the plan window is full',
        final: false,
      },
      { kind: 'skipped', at: now - 800, task: 'shop/not-ui', why: 'not ui', final: true },
      { kind: 'started', at: now - LOST_MS - 1, task: 'shop/lost', run: 'lost' },
      { kind: 'started', at: now - LOST_MS, task: 'shop/edge', run: 'edge' },
    ]

    expect(standingOf(lines, 'shop/missing', now)).toBe('new')
    expect(standingOf(lines.slice(0, 3), 'shop/a', now)).toBe('done')
    expect(standingOf(lines, 'shop/a', now)).toBe('running')
    expect(standingOf(lines, 'shop/a', now + LOST_MS)).toBe('late')
    // Let go is for good, whatever an older Tade wrote it as.
    expect(standingOf(lines, 'shop/retry', now)).toBe('done')
    expect(standingOf(lines, 'shop/not-ui', now)).toBe('done')
    expect(standingOf(lines, 'shop/lost', now)).toBe('late')
    expect(standingOf(lines, 'shop/edge', now)).toBe('running')
    // Lost with a window it is run again once, and no more for that finish.
    const twice: Line[] = [
      ...lines,
      { kind: 'started', at: now - 1, task: 'shop/edge', run: 'edge2' },
    ]
    expect(standingOf(twice, 'shop/edge', now)).toBe('late')
    // Its turn never came: it has counted as finished since.
    const queued: Line[] = [{ kind: 'queued', at: now, task: 'shop/q', project: 'shop' }]
    expect(standingOf(queued, 'shop/q', now + TURN_MS)).toBe('queued')
    expect(standingOf(queued, 'shop/q', now + TURN_MS + 1)).toBe('late')
    // Finished again after the gate was done with it: new, for the budget to decide.
    expect(standingOf(lines, 'shop/not-ui', now, now - 900)).toBe('done')
    expect(standingOf(lines, 'shop/not-ui', now, now - 700)).toBe('new')
    const sent: Line[] = [
      ...lines.slice(0, 3),
      {
        kind: 'settled',
        at: now,
        task: 'shop/a',
        run: 'a1',
        how: 'sent back',
        said: '',
        by: 'you',
      },
    ]
    expect(standingOf(sent, 'shop/a', now + 1, now - 1)).toBe('done')
    expect(standingOf(sent, 'shop/a', now + 2, now + 1)).toBe('new')
  })

  it('caps a day per project, counting only runs that looked', () => {
    const day = Date.parse('2026-12-27T00:00:00Z')
    const now = day + 12 * 3_600_000
    const finished = (run: string, task: string, state: string): Line => ({
      kind: 'finished',
      at: now - 1_000,
      task,
      run,
      state,
      summary: state,
      usd: null,
      folder: `/runs/${run}`,
    })
    const lines: Line[] = [
      // Looked: a red one and a look that found nothing.
      { kind: 'started', at: day + 1_000, task: 'tade/a', run: 'r1' },
      finished('r1', 'tade/a', 'failed'),
      { kind: 'started', at: day + 2_000, task: 'tade/b', run: 'r2' },
      finished('r2', 'tade/b', 'skipped'),
      // Could not look: Claude Code was not signed in.
      { kind: 'started', at: day + 3_000, task: 'tade/c', run: 'r3' },
      finished('r3', 'tade/c', 'cancelled'),
      // Started hours ago and never finished: the window that ran it closed.
      { kind: 'started', at: day + 4_000, task: 'tade/d', run: 'r4' },
      // Looking now.
      { kind: 'started', at: now - 60_000, task: 'tade/e', run: 'r5' },
      // Another project's look spends none of this one's day.
      { kind: 'started', at: day + 5_000, task: 'tade-mobile/f', run: 'r6' },
      finished('r6', 'tade-mobile/f', 'failed'),
      // Yesterday's.
      { kind: 'started', at: day - 1, task: 'tade/g', run: 'r7' },
      finished('r7', 'tade/g', 'failed'),
    ]
    expect(lookedSince(lines, 'tade', day, now)).toBe(3)
    expect(lookedSince(lines, 'tade-mobile', day, now)).toBe(1)
    // A project's name is never a prefix of another's tasks.
    expect(lookedSince(lines, 'tad', day, now)).toBe(0)
    expect(heldBy({ windows: [], windowAt: 85, forTask: 0, perTask: 2, today: 3, perDay: 3 })).toBe(
      '3 runs that looked today in this project is extensions.done-gate.per_day',
    )
  })

  it('counts starts per task and per day, and reads the newest finish and one run’s overrules', () => {
    const day = Date.parse('2026-12-10T00:00:00Z')
    const lines: Line[] = [
      { kind: 'started', at: day - 1, task: 'shop/a', run: 'r0' },
      { kind: 'started', at: day, task: 'shop/a', run: 'r1' },
      { kind: 'started', at: day + 1_000, task: 'shop/b', run: 'r2' },
      { kind: 'started', at: day + 2_000, task: 'shop/a', run: 'r3' },
      {
        kind: 'finished',
        at: day + 3_000,
        task: 'shop/a',
        run: 'r1',
        state: 'failed',
        summary: 'old',
        usd: null,
        folder: '/runs/r1',
      },
      {
        kind: 'finished',
        at: day + 4_000,
        task: 'shop/a',
        run: 'r3',
        state: 'skipped',
        summary: 'new',
        usd: 0.2,
        folder: '/runs/r3',
      },
      { kind: 'skipped', at: day + 5_000, task: 'shop/a', why: 'not ui', final: true },
      {
        kind: 'overruled',
        at: day + 6_000,
        task: 'shop/a',
        run: 'r3',
        point: 'p2',
        said: 'kept on purpose',
        by: 'person',
      },
      {
        kind: 'overruled',
        at: day + 6_001,
        task: 'shop/b',
        run: 'r2',
        point: 'p9',
        said: 'another run',
        by: 'person',
      },
      {
        kind: 'overruled',
        at: day + 6_002,
        task: 'shop/a',
        run: 'r3',
        point: 'p1',
        said: 'not a requirement',
        by: 'person',
      },
    ]

    expect(startsFor(lines, 'shop/a')).toBe(3)
    expect(startsFor(lines, 'shop/b')).toBe(1)
    expect(startsFor(lines, 'shop/missing')).toBe(0)
    // Midnight itself is in the new day; one millisecond earlier is not.
    expect(startsSince(lines, day)).toBe(3)
    expect(startsSince(lines, day + 1)).toBe(2)
    // The day's cap counts what looked, in one project: r2 is still within its
    // window and counts, and nothing in another project does.
    expect(lookedSince(lines, 'shop', day, day + 10_000)).toBe(3)
    expect(lookedSince(lines, 'cafe', day, day + 10_000)).toBe(0)
    expect(lastFinished(lines, 'shop/a')).toMatchObject({ run: 'r3', folder: '/runs/r3' })
    expect(lastFinished(lines, 'shop/b')).toBeNull()
    expect(overrulesOf(lines, 'r3')).toEqual([
      { point: 'p2', said: 'kept on purpose' },
      { point: 'p1', said: 'not a requirement' },
    ])
    expect(overrulesOf(lines, 'r2')).toEqual([{ point: 'p9', said: 'another run' }])
    expect(overrulesOf(lines, 'missing')).toEqual([])
  })
})

describe('the ask, verbatim, out of the journal', () => {
  it('is the words the task was made with and the person’s later words, never the agent’s summary', () => {
    const task = 'shop/plans-page'
    const events = [
      line('task_created', task, {
        intent_spoken: 'Plans page is out of order and is showing too much stuff',
        worktree: '/w/shop',
        base: 'abc1234',
        workspace: 'checkout',
      }),
      line('person_answered', task, { words: 'and keep the calculator' }),
      line('task_done', task, { by: 'agent', summary: 'Reordered plans; all done and polished.' }),
      line('task_created', 'shop/other', { intent_spoken: 'something else' }),
    ]
    const ask = askOf(task, events)
    expect(ask).toMatchObject({ worktree: '/w/shop', base: 'abc1234', workspace: 'checkout' })
    const words = askWords(ask)
    expect(words).toContain('Plans page is out of order and is showing too much stuff')
    expect(words).toContain('and keep the calculator')
    expect(words).not.toContain('polished')
    expect(words).not.toContain('something else')
    const prompt = promptOf({
      task,
      ask: words,
      folder: '/f',
      shots: [{ file: 'plans-phone-light.png', size: 'phone' }],
      noShots: null,
      preview: null,
      tells: [],
      noTells: null,
      uiFiles: ['src/plans.tsx'],
    })
    expect(prompt).toContain(words)
    expect(prompt).not.toContain('polished')
    expect(prompt).toContain('/f/shots/plans-phone-light.png')
    // Four answers, and none of them approves anything.
    for (const grade of GRADES) expect(prompt).toContain(`"${grade}"`)
    expect(prompt).not.toMatch(/approve[sd]?\b(?! anything)/i)
  })

  it('reads only the kinds of line it keeps, and then only what was appended', async () => {
    const home = tmp('tade-dg-journal-')
    journal(home, [line('task_done', 'a/b', {}), line('output', 'a/b', { bytes: 3 })])
    expect((await journalLines(home)).map((one) => one.type)).toEqual(['task_done'])
    // A line still being written (no newline yet) waits for the next read.
    const more = JSON.stringify(line('task_created', 'a/c', { intent_spoken: 'x' }))
    writeFileSync(join(home, 'events.jsonl'), more.slice(0, 20), { flag: 'a' })
    expect((await journalLines(home)).length).toBe(1)
    writeFileSync(join(home, 'events.jsonl'), `${more.slice(20)}\n`, { flag: 'a' })
    expect((await journalLines(home)).map((one) => one.type)).toEqual(['task_done', 'task_created'])
  })

  it('finds the finished tasks of one project, once each, since it was turned on', () => {
    const before = new Date(Date.now() - 60_000)
    const events = [
      line('task_done', 'shop/old', {}, before),
      line('task_done', 'shop/a', {}),
      line('task_done', 'site/b', {}),
      line('task_done', 'shop/a', {}),
    ]
    expect(finishedIn(events, 'shop', Date.now() - 30_000)).toEqual(['shop/a'])
  })
})

describe('the verdict', () => {
  it('is never passed: wanting points are red, nothing found is a look, no answer is unknown', () => {
    const done = pointsOf({
      points: [
        { id: 'p1', point: 'a calculator', grade: 'done', evidence: 'seen in plans-desk.png' },
      ],
    })
    expect(checkOf(done, null).state).toBe('skipped')
    expect(checkOf(done, null).summary).toMatch(/not an approval/)
    const wrong = pointsOf({
      points: [
        { id: 'p1', grade: 'done', evidence: 'there' },
        { id: 'p2', grade: 'looks wrong', evidence: 'clipped at "FIRST P" on the phone' },
      ],
    })
    expect(checkOf(wrong, null)).toEqual({ state: 'failed', summary: '1 done, 1 looks wrong' })
    expect(checkOf(null, 'Claude Code: error_max_budget_usd').state).toBe('cancelled')
    for (const points of [done, wrong]) expect(checkOf(points, null).state).not.toBe('passed')
  })

  it('turns a grade with no evidence into one that could not be told', () => {
    const read = pointsOf({
      points: [
        { id: 'p1', grade: 'not done' },
        { grade: 'cannot tell', evidence: 'no hover' },
      ],
    })
    expect(read?.map((one) => one.grade)).toEqual(["can't tell", "can't tell"])
    expect(read?.[1]?.id).toBe('p2')
    expect(pointsOf({ nope: true })).toBeNull()
  })

  it('reads what Claude Code printed, and its failures as failures', () => {
    expect(claudeSaid('{"result":"x","total_cost_usd":0.1,"num_turns":3}')).toEqual({
      result: 'x',
      usd: 0.1,
      turns: 3,
      error: null,
    })
    expect(claudeSaid('{"is_error":true,"result":"","subtype":"error_max_turns"}')?.error).toBe(
      'error_max_turns',
    )
    expect(claudeSaid('not json')).toBeNull()
  })

  it('tallies each grade in order, leaves out zeroes, and says when there are no points', () => {
    const points = [
      graded('p1', 'done'),
      graded('p2', 'not done'),
      graded('p3', 'not done'),
      graded('p4', 'looks wrong'),
      graded('p5', "can't tell"),
    ]
    expect(tally(points)).toBe("1 done, 2 not done, 1 looks wrong, 1 can't tell")
    expect(tally([graded('p1', 'done'), graded('p2', "can't tell")])).toBe("1 done, 1 can't tell")
    expect(tally([])).toBe('no points graded')
  })

  it('reads the JSON object inside surrounding prose, and null where there is none', () => {
    const answer = { points: [{ id: 'p1', grade: 'done' }] }
    expect(jsonIn(`The checker said:\n${JSON.stringify(answer)}\nThat is all.`)).toEqual(answer)
    expect(jsonIn('the checker gave no JSON at all')).toBeNull()
    expect(jsonIn('{not valid JSON}')).toBeNull()
  })

  it('writes lines and a note for wanting points only, with their evidence and folder', () => {
    const points = [
      graded('p1', 'done', { point: 'plans in order', evidence: 'seen on desk' }),
      graded('p2', 'not done', { point: '', evidence: 'no calculator' }),
      graded('p3', 'looks wrong', {
        point: 'fits a phone',
        evidence: 'clipped at FIRST P',
        shot: 'phone.png',
      }),
      graded('p4', "can't tell", { point: 'hover works', evidence: 'not shown' }),
    ]
    expect(wantingLines(points)).toEqual([
      '- **not done** — p2: no calculator',
      '- **looks wrong** — fits a phone: clipped at FIRST P (phone.png)',
    ])
    expect(noteFor('shop/plans', points, '/runs/r1')).toBe(
      [
        "Tade's done-gate looked at shop/plans against what was asked and found 1 done, 1 not done, 1 looks wrong, 1 can't tell.",
        '- not done: p2 — no calculator',
        '- looks wrong: fits a phone — clipped at FIRST P',
        'The screenshots and the whole verdict are in /runs/r1. This is a second look, not an instruction: weigh it, and say what you make of it.',
      ].join('\n'),
    )
  })

  it('is overruled only where every wanting point has a person’s sentence', () => {
    const points =
      pointsOf({
        points: [
          { id: 'p1', grade: 'not done', evidence: 'a' },
          { id: 'p2', grade: 'looks wrong', evidence: 'b' },
        ],
      }) ?? []
    expect(overruledCheck(points, [{ point: 'p1', said: 'deliberate' }])).toBeNull()
    expect(
      overruledCheck(points, [
        { point: 'p1', said: 'deliberate' },
        { point: 'p2', said: 'a sticker' },
      ]),
    ).toMatchObject({ state: 'skipped' })
  })
})

describe('spending', () => {
  it('reads the newest windows for one sign-in and drops only those that have reset', () => {
    const now = Date.parse('2026-12-10T12:00:00Z')
    const events = [
      line('plan_said', 'shop/a', {
        at: now - 2_000,
        harness: 'claude-code',
        account: 'work',
        windows: [{ minutes: 300, used: 5, resetsAt: now + 60_000 }],
      }),
      line('plan_said', 'shop/a', {
        at: now - 1_000,
        harness: 'claude-code',
        account: 'work',
        windows: [
          { minutes: 300, used: 91, resetsAt: now },
          { minutes: 10_080, used: 42, resetsAt: now + 60_000 },
          { minutes: 60, used: 10, resetsAt: 0 },
        ],
      }),
      line('plan_said', 'shop/b', {
        at: now - 1_000,
        harness: 'claude-code',
        account: null,
        windows: [{ minutes: 300, used: 20, resetsAt: now + 60_000 }],
      }),
    ]

    expect(windowsFor(events, 'durable', 'work', now)).toEqual([
      { label: '7d', used: 42, resetsAt: now + 60_000 },
      { label: '1h', used: 10, resetsAt: 0 },
    ])
    expect(windowsFor(events, 'durable', null, now)).toEqual([
      { label: '5h', used: 20, resetsAt: now + 60_000 },
    ])
    expect(windowsFor(events, 'durable', 'other', now)).toEqual([])
    expect(windowsFor([], 'durable', 'work', now)).toEqual([])
  })

  it('starts the machine’s local day across a UTC date boundary and a DST change', () => {
    const was = process.env.TZ
    try {
      process.env.TZ = 'America/New_York'
      // 23:30 on 9 December in New York, already 10 December in UTC.
      expect(dayStart(Date.parse('2026-12-10T04:30:00Z'))).toBe(Date.parse('2026-12-09T05:00:00Z'))
      // After the spring forward, midnight still keeps its own UTC offset.
      expect(dayStart(Date.parse('2026-03-08T07:30:00Z'))).toBe(Date.parse('2026-03-08T05:00:00Z'))
    } finally {
      if (was === undefined) delete process.env.TZ
      else process.env.TZ = was
    }
  })

  it('has no limit but a plan that is used up, unless one is set', () => {
    const none = { forTask: 50, today: 500 }
    const at = (used: number) => [{ label: '5h', used, resetsAt: 0 }]
    expect(heldBy({ ...none, windows: at(99) })).toBeNull()
    expect(heldBy({ ...none, windows: at(100) })).toBe("the plan's 5h window is used up")
  })

  it('holds to the limits somebody set, and says which', () => {
    const base = { windows: [], windowAt: 85, forTask: 0, perTask: 2, today: 0, perDay: 10 }
    expect(heldBy(base)).toBeNull()
    expect(heldBy({ ...base, forTask: 2 })).toMatch(/per_task/)
    expect(heldBy({ ...base, today: 10 })).toMatch(/per_day/)
    expect(heldBy({ ...base, windows: [{ label: '5h', used: 91, resetsAt: 0 }] })).toMatch(
      /5h window is 91% used/,
    )
    expect(heldBy({ ...base, windows: [{ label: '7d', used: 47, resetsAt: 0 }] })).toBeNull()
  })
})

describe('the checker’s account', () => {
  const ctx = (settings: Record<string, unknown>, account?: string) => ({
    home: join('/tmp', 'tade-home'),
    settings,
    routing: () =>
      ConfigSchema.parse({
        accounts: { work: { harness: 'durable' }, personal: { harness: 'durable' } },
        workers: { accounts: account ? { durable: account } : {} },
      }),
  })

  it('prefers the setting, then the durable account, and treats default as the own sign-in', () => {
    expect(accountName(ctx({ account: '  personal  ' }, 'work'))).toBe('personal')
    expect(accountName(ctx({}, 'work'))).toBe('work')
    expect(accountName(ctx({ account: ' ' }, 'work'))).toBe('work')
    expect(accountName(ctx({ account: 'default' }, 'work'))).toBeNull()
    expect(accountName(ctx({}))).toBeNull()
  })

  it('runs in the folder the account is, and as nobody where that or the own sign-in cannot be', () => {
    const dir = tmp('tade-dg-folder-')
    const config = (workers: object, folder = dir) =>
      ConfigSchema.parse({ accounts: { work: { harness: 'durable', folder } }, workers })
    const on = (settings: Record<string, unknown>, of: ReturnType<typeof config>) => ({
      home: '/tmp/tade-home',
      settings,
      routing: () => of,
    })
    const chosen = config({ accounts: { durable: 'work' } })
    expect(accountDir(on({}, chosen))).toBe(dir)
    expect(accountTrouble(on({}, chosen))).toBeNull()
    expect(accountTrouble(on({}, config({})))).toBeNull()
    expect(accountTrouble(on({}, config({ own_sign_in: false })))).toMatch(/turned off/)
    expect(accountTrouble(on({ account: 'gone' }, chosen))).toMatch(/no account/)
    const nowhere = config({ accounts: { durable: 'work' } }, join(dir, 'nope'))
    expect(accountTrouble(on({}, nowhere))).toMatch(/is not there/)
    // The own sign-in by the name it was given is still it, never a folder of that name.
    const named = config({ default_names: { durable: 'home' } })
    expect(accountDir(on({ account: 'home' }, named))).toBeNull()
  })

  it('puts a named account under Tade’s home and leaves the own sign-in without a folder', () => {
    expect(accountDir(ctx({ account: 'personal' }, 'work'))).toBe(
      join('/tmp', 'tade-home', 'accounts', 'personal'),
    )
    expect(accountDir(ctx({}, 'work'))).toBe(join('/tmp', 'tade-home', 'accounts', 'work'))
    expect(accountDir(ctx({ account: 'default' }))).toBeNull()
  })
})

describe('Impeccable, pinned and quiet', () => {
  it('refuses an engine that is missing or not the pinned one, with the line that installs it', async () => {
    const home = tmp('tade-dg-imp-')
    const missing = await engineProblem({ home, settings: {} }, 'darwin', 'arm64')
    expect(missing).toMatch(/engine 0\.1\.55/)
    expect(missing).toContain(DIGESTS['impeccable-darwin-arm64'])
    const fake = join(home, 'impeccable')
    writeFileSync(fake, 'not the engine')
    expect(
      await engineProblem({ home, settings: { impeccable: fake } }, 'darwin', 'arm64'),
    ).toMatch(/is not Impeccable engine/)
    expect(await engineProblem({ home, settings: {} }, 'plan9', 'mips')).toMatch(/no engine/)
  })

  it('reads nothing where no changed file is there, and says why where it has no engine', async () => {
    const repo = mkrepo()
    repo.write({ 'src/a.html': '<h1>hi</h1>' })
    const ctx = {
      home: repo.home,
      settings: { impeccable: join(repo.home, 'none') },
      exec: execIn({}),
    }
    expect(await detect(ctx, repo.root, ['src/gone.html'])).toEqual({
      ran: true,
      files: 0,
      tells: [],
    })
    const missing = await detect(ctx, repo.root, ['src/a.html'])
    expect(missing).toMatchObject({ ran: false, files: 1 })
  })

  it('reads what the detector prints, and nothing else as findings', () => {
    const printed = JSON.stringify([
      {
        antipattern: 'gradient-text',
        name: 'Gradient text',
        file: '/r/src/a.html',
        line: 3,
        snippet: 'clip',
      },
      { name: 'no rule' },
    ])
    expect(tellsOf(printed, '/r')).toEqual([
      {
        rule: 'gradient-text',
        name: 'Gradient text',
        file: 'src/a.html',
        line: 3,
        snippet: 'clip',
      },
    ])
    expect(tellsOf('error: no', '/r')).toBeNull()
  })
})

describe('shots', () => {
  it('reads phone and desk sizes from whole name parts, not substrings', () => {
    expect(sizeOf('HOME-phone-light.PNG')).toBe('phone')
    expect(sizeOf('home_mobile.png')).toBe('phone')
    expect(sizeOf('home-390.png')).toBe('phone')
    expect(sizeOf('home-desk.png')).toBe('desk')
    expect(sizeOf('home_desktop.png')).toBe('desk')
    expect(sizeOf('home-1440.png')).toBe('desk')
    expect(sizeOf('myphone.png')).toBe('other')
    expect(sizeOf('phonebook.png')).toBe('other')
    expect(sizeOf('home-1440p.png')).toBe('other')
    expect(sizeOf('home.png')).toBe('other')
  })

  it('finds Tade’s own harness, a project’s own command, and says none for the rest', () => {
    const repo = mkrepo()
    expect(shootCommand({}, 'shop', repo.root)).toBeNull()
    expect(shootCommand({ shoot: { shop: 'pnpm shoot' } }, 'shop', repo.root)).toBe('pnpm shoot')
    repo.write({ 'packages/web/scripts/browser-desk.ts': '' })
    expect(shootCommand({}, 'tade', repo.root)).toMatch(/browser-desk\.ts --quick --shots/)
    expect(shootCommand({}, 'tade', repo.root)).not.toContain('browser-desk-linking')
    // Where Tade has its server's linking harness, that is shot too, into the same folder,
    // and a red away harness still leaves the linking screens drawn.
    repo.write({ 'packages/server/scripts/browser-desk-linking.ts': '' })
    const both = shootCommand({}, 'tade', repo.root) ?? ''
    expect(both).toMatch(/browser-desk\.ts --quick --shots "\$DONE_GATE_SHOTS"; /)
    expect(both).toContain(
      'TADE_SHOTS="$DONE_GATE_SHOTS" node packages/server/scripts/browser-desk-linking.ts',
    )
    expect(both).not.toContain('browser-desk-inbox-sets')
    // And an Inbox press, pressed, where its harness is there: into the same folder.
    repo.write({ 'packages/web/scripts/browser-desk-inbox-sets.ts': '' })
    expect(shootCommand({}, 'tade', repo.root)).toContain(
      '; node packages/web/scripts/browser-desk-inbox-sets.ts --shots "$DONE_GATE_SHOTS"; ',
    )
  })

  it('runs the project’s own command with the pinned Playwright, and says why where it drew nothing', async () => {
    const repo = mkrepo()
    const home = repo.home
    const ctx = (settings: Record<string, unknown>) => ({ home, settings, exec: execIn({}) })
    const out = join(home, 'shots')
    // No Playwright where it is looked for: said, with the line that installs it.
    const none = await shoot(ctx({ shoot: { shop: 'true' } }), {
      project: 'shop',
      root: repo.root,
      out,
    })
    expect(none.why).toMatch(/npm install --prefix .* playwright@1\.64\.1/)
    const dir = runner(home)
    mkdirSync(join(dir, 'node_modules', 'playwright'), { recursive: true })
    writeFileSync(join(dir, 'node_modules', 'playwright', 'index.mjs'), '')
    const drew = await shoot(
      ctx({
        runner: dir,
        shoot: {
          shop: 'touch "$DONE_GATE_SHOTS/home-phone.png" "$DONE_GATE_SHOTS/home-desk.png"; test -n "$TADE_PLAYWRIGHT"',
        },
      }),
      { project: 'shop', root: repo.root, out },
    )
    expect(drew).toMatchObject({
      shots: [
        { file: 'home-phone.png', size: 'phone' },
        { file: 'home-desk.png', size: 'desk' },
      ],
      why: null,
    })
    const blank = await shoot(ctx({ runner: dir, shoot: { shop: 'echo broke >&2; exit 3' } }), {
      project: 'shop',
      root: repo.root,
      out: join(home, 'shots-2'),
    })
    expect(blank.why).toMatch(/wrote no picture \(it answered 3: broke\)/)
    expect(previewOf({ preview: { shop: 'http://localhost:4321' } }, 'shop')).toBe(
      'http://localhost:4321',
    )
    expect(previewOf({ preview: { shop: 'file:///etc' } }, 'shop')).toBeNull()
  })

  it('hands over the light ones, phone first', () => {
    expect(
      chosen(['you-desk-light.png', 'you-desk-dark.png', 'you-phone-light.png', 'notes.txt']),
    ).toEqual([
      { file: 'you-phone-light.png', size: 'phone' },
      { file: 'you-desk-light.png', size: 'desk' },
    ])
  })
})

describe('Jev’s copy questions', () => {
  it('finds the words a person reads in added lines, and not the code', () => {
    const words = wordsIn(
      [
        '<h1>Supercharge your workflow with seamless plans</h1>',
        'const cls = "flex items-center gap-2"',
        "label: 'Plans for every team, billed monthly',",
        'if (a === b) return',
      ].join('\n'),
    )
    expect(words).toContain('Supercharge your workflow with seamless plans')
    expect(words).toContain('Plans for every team, billed monthly')
    expect(words).not.toContain('flex items-center')
  })

  it('adds a point that looks wrong past its bar, and nothing under it or with no judge', async () => {
    const ctx = { env: {}, home: tmp('tade-dg-copy-'), fetch, settings: {}, ...UNLINKED }
    const added = '<p>Unlock effortless, seamless productivity for teams of every size</p>'
    const judge = (yes: number) =>
      new ScriptedJudge({ answers: { copy_generated: yes, copy_too_much: 0.1 } })
    const raised = await copyPoints(ctx, 'shop', added, judge(0.9))
    expect(raised).toHaveLength(1)
    expect(raised[0]).toMatchObject({ id: 'copy_generated', grade: 'looks wrong' })
    expect(raised[0]?.evidence).toContain(COPY.find((one) => one.id === 'copy_generated')?.ask)
    expect(await copyPoints(ctx, 'shop', added, judge(COPY_AT - 0.01))).toEqual([])
    // No key anywhere: no judge, and nothing added or taken away.
    expect(await copyPoints(ctx, 'shop', added)).toEqual([])
    expect(
      await copyPoints({ ...ctx, settings: { copy: false } }, 'shop', added, judge(0.99)),
    ).toEqual([])
    // A judge that fails says so as a point it could not tell, never a pass.
    const refused = await copyPoints(
      ctx,
      'shop',
      added,
      new ScriptedJudge({ refuse: { message: 'no' } }),
    )
    expect(refused[0]?.grade).toBe("can't tell")
  })
})

describe('a run, from a finished task to the check row and the Inbox', () => {
  function world(answer: unknown, opts: { usd?: number; error?: boolean } = {}) {
    const repo = mkrepo()
    const home = repo.home
    const bin = join(home, 'bin')
    const asked = fakeClaude(bin, answer, opts)
    has(home, null, 'claude-opus-5-6', 'claude-sonnet-5-5')
    const task = 'shop/plans-page'
    repo.commit('plans: reorder\n\nTade-Task: shop/plans-page', {
      'src/components/Plans.tsx': 'export const Plans = () => <h1>Every plan, in order</h1>\n',
    })
    repo.commit('core: unrelated\n\nTade-Task: shop/other', { 'src/lib/money.ts': 'export {}\n' })
    const settings = {
      enabled: true,
      runner: runner(home),
      impeccable: join(home, 'none'),
      copy: false,
    }
    journal(home, [
      line('task_created', task, {
        intent_spoken: 'Plans page is out of order',
        worktree: repo.root,
        workspace: 'checkout',
      }),
      line('task_done', task, { by: 'agent', summary: 'Everything is perfect now.' }),
    ])
    const env = { PATH: `${bin}:${process.env.PATH}` }
    return { repo, home, task, settings, env, asked }
  }

  function window(): ExtensionWorkbench & {
    told: string[]
    questions: unknown[]
    gates: { task: string; said: GateSaid }[]
    sent: { task: string; words: string }[]
  } {
    const told: string[] = []
    const questions: unknown[] = []
    const gates: { task: string; said: GateSaid }[] = []
    const sent: { task: string; words: string }[] = []
    return {
      pid: process.pid,
      lanes: () => [],
      agents: () => [],
      startAgent: async () => {
        throw new Error('the done-gate never starts an agent')
      },
      tell: async (task, words) => {
        told.push(`${task}: ${words}`)
        return true
      },
      ask: async (question) => {
        questions.push(question)
      },
      gate: async (task, said) => {
        gates.push({ task, said })
      },
      sendBack: async (task, words) => {
        sent.push({ task, words })
        return { task, again: false }
      },
      told,
      questions,
      gates,
      sent,
    }
  }

  it('grades the work against the ask, writes a red row that is never required, and puts it to the person where they decide', async () => {
    const answer = {
      points: [
        { id: 'p1', point: 'plans are in order', grade: 'done', evidence: 'in order on desk' },
        {
          id: 'p2',
          point: 'fits a phone',
          grade: 'looks wrong',
          evidence: 'clipped at FIRST P',
          shot: '',
        },
      ],
    }
    const w = world(answer)
    const host = await ExtensionHost.load({
      builtin: [doneGateExtension],
      config: {
        extensions: { 'done-gate': { ...w.settings, decides: 'person' } },
        projects: { shop: { root: w.repo.root } },
      },
      home: w.home,
      env: w.env,
      exec: execIn(w.env),
    })
    expect(host.list()[0]?.state).toBe('ready')
    const tade = window()
    const look = {
      project: 'shop',
      input: {},
      since: null,
      turnedOn: new Date(0).toISOString(),
      tade,
    }
    // The first look starts the run and finds nothing yet: a run is minutes.
    expect((await host.look('done-gate.finished', look)).found).toEqual([])
    await Promise.all(goingNow())
    // It was given the person's words, and not the agent's summary.
    const prompt = readFileSync(w.asked, 'utf8')
    expect(prompt).toContain('Plans page is out of order')
    expect(prompt).not.toContain('Everything is perfect')
    // Only its own commits' files are its change, in a checkout every task shares.
    expect(prompt).toContain('src/components/Plans.tsx')
    expect(prompt).not.toContain('money.ts')
    // The row: beside the project's own, red, never required, never passed.
    const runs = await readRuns(join(w.home, 'projects', 'shop'))
    expect(runs).toHaveLength(1)
    expect(runs[0]).toMatchObject({
      check: CHECK,
      state: 'failed',
      required: false,
      commit: w.repo.head(),
    })
    expect(rollup([], runs, w.repo.head()).state).toBe('unknown')
    // The agent was told, as material.
    expect(tade.told[0]).toMatch(/second look, not an instruction/)
    // Said on the task itself, named for the gate by Tade: a look begun, then a
    // red verdict with a line per point and where the shots are.
    expect(tade.gates.map((one) => [one.task, one.said.kind, one.said.gate])).toEqual([
      [w.task, 'checking', 'done-gate'],
      [w.task, 'judged', 'done-gate'],
    ])
    const judged = tade.gates[1]?.said
    expect(judged).toMatchObject({ state: 'failed', summary: '1 done, 1 looks wrong' })
    expect(judged?.kind === 'judged' && judged.points).toEqual([
      'looks wrong: fits a phone — clipped at FIRST P',
    ])
    // Its evidence is under the project, beside its tasks' folders and never in
    // one: removing the task does not take the shots with it.
    const run = lastFinished(await readRecord(w.home), w.task)
    expect(run?.folder).toContain(join('projects', 'shop', 'done-gate', 'plans-page'))
    expect(run?.folder).not.toContain(join('shop', 'tasks'))
    expect(existsSync(join(run?.folder ?? '', 'verdict.json'))).toBe(true)
    // The next look tells the person: one Inbox item, with the phone shot's place.
    const second = await host.look('done-gate.finished', look)
    expect(second.found).toHaveLength(1)
    expect(second.found[0]?.title).toMatch(/1 done, 1 looks wrong/)
    expect(tade.questions).toHaveLength(1)
    expect(JSON.stringify(tade.questions[0])).toMatch(/clipped at FIRST P/)
    // One item with the stop it holds the task at, never two.
    expect(tade.questions[0]).toMatchObject({ about: `blocked:${w.task}` })
    await host.look('done-gate.finished', look)
    expect(tade.questions).toHaveLength(1)
    // It ran once; a finished task is not looked at again.
    expect((await readRecord(w.home)).filter((one) => one.kind === 'started')).toHaveLength(1)
    // Overruled point by point with a person's sentence: a second row that is
    // not red, and the red kept in the record beside it.
    await expect(
      host.call(
        'done_gate_overrule',
        { task: w.task, point: 'p2', said: 'looks fine to me', looked: 'verdict.json' },
        { caller: { kind: 'orchestrator' } },
      ),
    ).rejects.toThrow(/is the person's to decide/)
    appendFileSync(
      join(w.home, 'events.jsonl'),
      `${JSON.stringify(line('said', null, { text: 'Overrule it: the table scrolls sideways on purpose' }, new Date()))}\n`,
    )
    await host.call(
      'done_gate_overrule',
      { task: w.task, point: 'p2', person: 'the table scrolls sideways on purpose' },
      { caller: { kind: 'orchestrator' }, tade },
    )
    const after = await readRuns(join(w.home, 'projects', 'shop'))
    expect(after.map((one) => one.state)).toEqual(['failed', 'skipped'])
    expect(after[1]?.summary).toMatch(/scrolls sideways on purpose/)
    expect((await host.look('done-gate.finished', look)).found).toEqual([])
    // Every point overruled settles it on the task, which counts as finished again.
    expect(tade.gates.at(-1)?.said).toMatchObject({
      kind: 'settled',
      how: 'overruled',
      decided: 'person',
      by: 'orchestrator',
    })
    const status = await host.call(
      'done_gate_status',
      { task: w.task },
      { caller: { kind: 'agent', task: w.task, project: 'shop', cwd: w.repo.root } },
    )
    expect(status.text).toMatch(/1 overruled · overruled by the person/)
    // A folder an older Tade kept inside the task's went with it, and is said gone.
    rmSync(lastFinished(await readRecord(w.home), w.task)?.folder ?? '', { recursive: true })
    const gone = await host.call(
      'done_gate_status',
      { task: w.task },
      { caller: { kind: 'orchestrator' } },
    )
    expect(gone.text).toMatch(/\(gone with its task\)/)
  })

  it('sends a red task back to its own agent with the points, once, and looks again when it finishes again', async () => {
    const w = world({
      points: [{ id: 'p1', point: 'fits a phone', grade: 'not done', evidence: 'no phone row' }],
    })
    const host = await ExtensionHost.load({
      builtin: [doneGateExtension],
      config: {
        extensions: { 'done-gate': w.settings },
        projects: { shop: { root: w.repo.root } },
      },
      home: w.home,
      env: w.env,
      exec: execIn(w.env),
    })
    const tade = window()
    const look = {
      project: 'shop',
      input: {},
      since: null,
      turnedOn: new Date(0).toISOString(),
      tade,
    }
    await host.look('done-gate.finished', look)
    await Promise.all(goingNow())
    // The orchestrator's to decide: told all of it, and nothing in the Inbox.
    const first = (await host.look('done-gate.finished', look)).found[0]
    expect(first?.yours).toMatch(/yours to decide/)
    expect(first?.yours).not.toMatch(/red on the same ask/)
    expect(tade.questions).toEqual([])
    expect(tade.told).toHaveLength(1)
    const answer = await host.call(
      'done_gate_send_back',
      { task: w.task, said: 'and keep the header' },
      { caller: { kind: 'orchestrator' }, tade },
    )
    expect(answer.text).toMatch(/working again/)
    // Its own agent, with each point, what the orchestrator said, and where the shots are.
    expect(tade.sent).toHaveLength(1)
    expect(tade.sent[0]?.task).toBe(w.task)
    expect(tade.sent[0]?.words).toMatch(/not done: fits a phone — no phone row/)
    expect(tade.sent[0]?.words).toMatch(/keep the header/)
    expect(tade.sent[0]?.words).toContain(join('done-gate', 'plans-page'))
    expect(tade.sent[0]?.words).toMatch(/Tade’s orchestrator sent this back/)
    expect(tade.gates.at(-1)?.said).toMatchObject({
      kind: 'settled',
      how: 'sent back',
      decided: 'orchestrator',
    })
    // Settled: the next look asks nobody again and starts nothing.
    expect((await host.look('done-gate.finished', look)).found).toEqual([])
    expect((await readRecord(w.home)).filter((one) => one.kind === 'started')).toHaveLength(1)
    // Finished again after it was sent back: looked at again, under the same budget.
    journal(w.home, [
      line('task_created', w.task, {
        intent_spoken: 'Plans page is out of order',
        worktree: w.repo.root,
        workspace: 'checkout',
      }),
      line('task_done', w.task, { by: 'agent', summary: 'first' }, new Date(Date.now() - 60_000)),
      line('task_done', w.task, { by: 'agent', summary: 'again' }, new Date(Date.now() + 1)),
    ])
    forgetJournals()
    await host.look('done-gate.finished', look)
    await Promise.all(goingNow())
    expect((await readRecord(w.home)).filter((one) => one.kind === 'started')).toHaveLength(2)
    // Red again on the same ask: nobody is sent back or told by itself, and the
    // orchestrator is told it is the second and chooses again.
    const second = await host.look('done-gate.finished', look)
    expect(second.found).toHaveLength(1)
    expect(second.found[0]?.key).not.toBe(first?.key)
    expect(second.found[0]?.yours).toMatch(/its second red on the same ask/)
    expect(tade.sent).toHaveLength(1)
    expect(tade.told).toHaveLength(1)
    expect(tade.questions).toEqual([])
  })

  it('settles a send back to an agent still running, and looks again past the day’s cap', async () => {
    const w = world({
      points: [{ id: 'p1', point: 'fits a phone', grade: 'not done', evidence: 'no phone row' }],
    })
    const host = await ExtensionHost.load({
      builtin: [doneGateExtension],
      config: {
        // One run a day: the first look uses it up.
        extensions: { 'done-gate': { ...w.settings, per_day: 1 } },
        projects: { shop: { root: w.repo.root } },
      },
      home: w.home,
      env: w.env,
      exec: execIn(w.env),
    })
    const tade = window()
    // Its agent is still running: the window tells it rather than starting one.
    tade.sendBack = async (task, words) => {
      tade.sent.push({ task, words })
      return { task, again: false, steered: true }
    }
    const look = {
      project: 'shop',
      input: {},
      since: null,
      turnedOn: new Date(0).toISOString(),
      tade,
    }
    await host.look('done-gate.finished', look)
    await Promise.all(goingNow())
    await host.look('done-gate.finished', look)
    const answer = await host.call(
      'done_gate_send_back',
      { task: w.task, said: 'make it fit' },
      { caller: { kind: 'orchestrator' }, tade },
    )
    expect(answer.text).toMatch(/still running, so it was told/)
    // Settled as sent back: out of the Inbox and out of waiting on its verdict.
    expect(tade.gates.at(-1)?.said).toMatchObject({ kind: 'settled', how: 'sent back' })
    expect((await host.look('done-gate.finished', look)).found).toEqual([])
    // It says it has finished again with the day's one run spent: looked at
    // anyway, the look the person asked for, never left held and red.
    journal(w.home, [
      line('task_created', w.task, {
        intent_spoken: 'Plans page is out of order',
        worktree: w.repo.root,
        workspace: 'checkout',
      }),
      line('task_done', w.task, { by: 'agent', summary: 'first' }, new Date(Date.now() - 60_000)),
      line('task_done', w.task, { by: 'agent', summary: 'again' }, new Date(Date.now() + 1)),
    ])
    forgetJournals()
    const again = await host.look('done-gate.finished', look)
    expect(again.said ?? '').not.toMatch(/per_day/)
    await Promise.all(goingNow())
    expect((await readRecord(w.home)).filter((one) => one.kind === 'started')).toHaveLength(2)
    // Looked at again, it is under the day's cap like any other from then on.
    expect(sentBack(await readRecord(w.home), w.task)).toBe(false)
  })

  it('shoots a phone app in the simulator against a frozen copy of this machine’s Tade', async () => {
    const w = world({
      points: [{ id: 'p1', point: 'the inbox opens', grade: 'done', evidence: 'opens' }],
    })
    // A Swift change: UI for a phone app, in a project that says its simulator.
    w.repo.commit('inbox: scroll\n\nTade-Task: shop/plans-page', {
      'App/Sources/Inbox.swift': 'struct Inbox {}\n',
    })
    const bin = join(w.home, 'bin')
    const reached = join(bin, 'reached.txt')
    const ask = join(bin, 'link.json')
    writeFileSync(
      ask,
      JSON.stringify({ key: makeDeviceKey().publicKey, label: 'sim', kind: 'phone' }),
    )
    // `simctl`, as far as a run needs it: one booted simulator per size, and a
    // launch that dials the copy the way the app does — what it read is the proof.
    writeFileSync(
      join(bin, 'xcrun'),
      [
        '#!/bin/sh',
        'case "$2" in',
        `  list) printf '%s' '{"devices":{"ios":[{"udid":"D","name":"Done-gate · iPhone Duo","state":"Booted"},{"udid":"P","name":"Done-gate · iPhone 17 Pro","state":"Booted"},{"udid":"T","name":"Done-gate · iPad Pro 13-inch (M5)","state":"Booted"}]}}' ;;`,
        `  launch) curl -s -o /dev/null -w "%{http_code}" -X POST -H 'content-type: application/json' -d @'${ask}' "$SIMCTL_CHILD_DONE_GATE_TADE/v1/devices/link" >> '${reached}'; echo " $6" >> '${reached}' ;;`,
        '  io) printf png > "$5" ;;',
        'esac',
      ].join('\n'),
    )
    chmodSync(join(bin, 'xcrun'), 0o755)
    const host = await ExtensionHost.load({
      builtin: [doneGateExtension],
      config: {
        extensions: {
          'done-gate': {
            ...w.settings,
            simulator: {
              'shop:app': 'build/Shop.app',
              'shop:bundle': 'net.shop',
              'shop:launch': ['-TadeFixture', '{tade}'],
            },
          },
        },
        projects: { shop: { root: w.repo.root } },
      },
      home: w.home,
      env: w.env,
      exec: execIn(w.env),
    })
    const tade = window()
    let copied = 0
    tade.frozen = async () => {
      copied++
      return {
        at: Date.now(),
        glance: 'your Tade has not looked at its projects yet',
        standings: {},
        lines: [],
      }
    }
    const look = {
      project: 'shop',
      input: {},
      since: null,
      turnedOn: new Date(0).toISOString(),
      tade,
    }
    await host.look('done-gate.finished', look)
    await Promise.all(goingNow())
    expect(copied).toBe(1)
    // Each size's app reached the copy at its address, and asked to link.
    const dialled = readFileSync(reached, 'utf8').trim().split('\n')
    expect(dialled).toHaveLength(3)
    for (const one of dialled) expect(one).toMatch(/^201 http:\/\/127\.0\.0\.1:\d+$/)
    // The checker was told what the shots are of and what they were shot against.
    const prompt = readFileSync(w.asked, 'utf8')
    expect(prompt).toContain('App/Sources/Inbox.swift')
    expect(prompt).toContain('in the iOS simulator on an iPhone Duo, an iPhone 17 Pro, an iPad Pro')
    expect(prompt).toContain('app-duo-phone.png')
    expect(prompt).toMatch(/Shot against a frozen copy of this machine’s Tade/)
    const run = (await readRecord(w.home)).find((one) => one.kind === 'finished')
    const verdict = JSON.parse(
      readFileSync(join(run?.kind === 'finished' ? run.folder : '', 'verdict.json'), 'utf8'),
    )
    expect(verdict.frozen).toMatchObject({ why: null, unread: [] })
    expect(verdict.frozen.origin).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/)

    // A window that cannot copy itself: said to be against nothing. Its simulators
    // will not boot this time, so the run says that too and waits on no launch.
    rmSync(reached)
    writeFileSync(
      join(bin, 'xcrun'),
      readFileSync(join(bin, 'xcrun'), 'utf8').replace(
        'case "$2" in',
        'case "$2" in\n  bootstatus) echo \'no runtime\' >&2; exit 1 ;;',
      ),
    )
    journal(w.home, [
      line('task_created', 'shop/second', {
        intent_spoken: 'Inbox again',
        worktree: w.repo.root,
        workspace: 'checkout',
      }),
      line('task_done', 'shop/second', { by: 'agent', summary: 'done' }),
    ])
    w.repo.commit('inbox: again\n\nTade-Task: shop/second', {
      'App/Sources/Inbox.swift': 'struct Inbox { }\n',
    })
    forgetJournals()
    const bare = window()
    await host.look('done-gate.finished', { ...look, tade: bare })
    await Promise.all(goingNow())
    const second = readFileSync(w.asked, 'utf8')
    expect(second).toMatch(/no size could be shot: iPhone Duo: it did not boot \(no runtime\)/)
    expect(second).toMatch(
      /against no copy of this machine’s Tade \(the window that ran it holds no Away to copy\)/,
    )

    // A window whose copy could not be made: said with why, and shot all the same.
    journal(w.home, [
      line('task_created', 'shop/third', {
        intent_spoken: 'Inbox a third time',
        worktree: w.repo.root,
        workspace: 'checkout',
      }),
      line('task_done', 'shop/third', { by: 'agent', summary: 'done' }),
    ])
    w.repo.commit('inbox: third\n\nTade-Task: shop/third', {
      'App/Sources/Inbox.swift': 'struct Inbox {  }\n',
    })
    forgetJournals()
    const broken = window()
    broken.frozen = async () => {
      throw new Error('tade/1 is not open on this machine’s Away')
    }
    await host.look('done-gate.finished', { ...look, tade: broken })
    await Promise.all(goingNow())
    expect(readFileSync(w.asked, 'utf8')).toMatch(
      /against no copy of this machine’s Tade \(the copy could not be made: tade\/1 is not open on this machine’s Away\)/,
    )
  })

  it('says it found nothing as a look, never a pass, and tells nobody', async () => {
    const w = world({ points: [{ id: 'p1', grade: 'done', evidence: 'in order' }] })
    const tade = window()
    const finished = await runGate(
      {
        home: w.home,
        settings: w.settings,
        exec: execIn(w.env),
        env: w.env,
        now: Date.now,
        fetch,
        ...UNLINKED,
        routing: () => undefined,
      },
      {
        task: w.task,
        project: 'shop',
        root: w.repo.root,
        shared: true,
        uiFiles: ['src/components/Plans.tsx'],
        commits: [],
        run: 'r1',
        tell: tade.tell,
      },
    )
    expect(finished.state).toBe('skipped')
    expect(tade.told).toEqual([])
    expect(existsSync(join(finished.folder, 'verdict.json'))).toBe(true)
  })

  it('writes down a run that could not look as unknown, with why', async () => {
    const w = world({}, { error: true })
    const finished = await runGate(
      {
        home: w.home,
        settings: w.settings,
        exec: execIn(w.env),
        env: w.env,
        now: Date.now,
        fetch,
        ...UNLINKED,
        routing: () => undefined,
      },
      {
        task: w.task,
        project: 'shop',
        root: w.repo.root,
        shared: true,
        uiFiles: [],
        commits: [],
        run: 'r2',
        // The window refusing to write it on the task: the run still stands, and says so.
        judged: async () => {
          throw new Error('the journal is closed')
        },
      },
    )
    expect(finished).toMatchObject({ state: 'cancelled' })
    expect(finished.summary).toMatch(/error_max_budget_usd/)
    expect((await readRecord(w.home)).at(-1)).toMatchObject({
      kind: 'skipped',
      why: expect.stringMatching(/could not be said on the task: Error: the journal is closed/),
    })
  })

  it('leaves a finished task that changed no UI, and lets go when the plan is at the limit set', async () => {
    const w = world({ points: [] })
    // Its change is only the unrelated file: not a UI.
    journal(w.home, [
      line('task_created', 'shop/other', {
        intent_spoken: 'money',
        worktree: w.repo.root,
        workspace: 'checkout',
      }),
      line('task_done', 'shop/other', {}),
      line('task_created', w.task, {
        intent_spoken: 'Plans',
        worktree: w.repo.root,
        workspace: 'checkout',
      }),
      line('plan_said', w.task, {
        harness: 'durable',
        account: null,
        at: Date.now(),
        windows: [{ minutes: 300, used: 93, resetsAt: Date.now() + 3_600_000 }],
      }),
      line('task_done', w.task, {}),
    ])
    const host = await ExtensionHost.load({
      builtin: [doneGateExtension],
      config: {
        extensions: { 'done-gate': { ...w.settings, window_at: 85 } },
        projects: { shop: { root: w.repo.root } },
      },
      home: w.home,
      env: w.env,
      exec: execIn(w.env),
    })
    const looked = await host.look('done-gate.finished', {
      project: 'shop',
      input: {},
      since: null,
      turnedOn: new Date(0).toISOString(),
      tade: window(),
    })
    expect(looked.said).toMatch(/5h window is 93% used/)
    const record = await readRecord(w.home)
    expect(record.find((one) => one.task === 'shop/other' && one.kind === 'skipped')).toMatchObject(
      { why: 'not ui', final: true },
    )
    expect(record.some((one) => one.kind === 'started')).toBe(false)
    expect(existsSync(w.asked)).toBe(false)
  })
})

describe('the account and the model a run is on', () => {
  /** One finished UI task in `shop`, a config that links it or not, and one look at it. */
  async function looked(opts: {
    links?: string
    settings?: Record<string, unknown>
    models?: Record<string, string[]>
    before?: Partial<Line>[]
    env?: Record<string, string>
  }) {
    const repo = mkrepo()
    const { home } = repo
    const asked = fakeClaude(join(home, 'bin'), {
      points: [{ id: 'p1', grade: 'done', evidence: 'in order' }],
    })
    const task = 'shop/plans-page'
    repo.commit(`plans\n\nTade-Task: ${task}`, { 'src/components/Plans.tsx': 'export {}\n' })
    journal(home, [
      line('task_created', task, {
        intent_spoken: 'Plans in order',
        worktree: repo.root,
        workspace: 'checkout',
      }),
      line('task_done', task, {}),
    ])
    const yaml = [
      'accounts:',
      '  northwind: { harness: durable }',
      '  bluefin: { harness: durable }',
      'projects:',
      `  shop: { root: ${repo.root}${opts.links ? `, links: ${opts.links}` : ''} }`,
      '  tides: { root: /src/tides }',
      '',
    ].join('\n')
    writeFileSync(join(home, 'config.yaml'), yaml)
    for (const [account, ids] of Object.entries(
      opts.models ?? { default: ['claude-sonnet-5-5'], northwind: ['claude-sonnet-5-6'] },
    ))
      has(home, account === 'default' ? null : account, ...ids)
    for (const one of opts.before ?? []) await writeLine(home, one as Line)
    const read = parseConfig(yaml)
    if (!read.ok) throw new Error('the config of the test does not load')
    const env = { PATH: `${join(home, 'bin')}:${process.env.PATH}`, ...opts.env }
    const host = await ExtensionHost.load({
      builtin: [doneGateExtension],
      config: {
        extensions: {
          'done-gate': {
            enabled: true,
            runner: runner(home),
            impeccable: join(home, 'none'),
            copy: false,
            ...opts.settings,
          },
        },
        projects: read.config.projects,
      },
      routing: routingOf(read.config),
      home,
      env,
      exec: execIn(env),
    })
    host.useWork(async () => false)
    const answer = await host.look('done-gate.finished', {
      project: 'shop',
      input: {},
      since: null,
      turnedOn: new Date(0).toISOString(),
    })
    await Promise.all(goingNow())
    const how = existsSync(`${asked}.how`) ? readFileSync(`${asked}.how`, 'utf8') : ''
    return { said: answer.said ?? '', how, home, record: await readRecord(home) }
  }

  const ran = (over: Partial<Finished>): Partial<Line> => ({
    kind: 'finished',
    at: 1,
    task: 'shop/before',
    run: 'r0',
    state: 'skipped',
    summary: '',
    usd: null,
    folder: '/none',
    ...over,
  })

  it('is the newest Sonnet its account has, by its id, and that is written down', async () => {
    const one = await looked({
      models: { default: ['claude-opus-5-6', 'claude-sonnet-5-5', 'claude-sonnet-5-6'] },
    })
    expect(one.how).toContain('--model claude-sonnet-5-6 ')
    expect(one.record.find((each) => each.kind === 'finished')).toMatchObject({
      account: null,
      model: 'claude-sonnet-5-6',
      unchosen: true,
    })
  })

  it('stays on the one it has run on when a newer one appears, until somebody chooses', async () => {
    const models = { default: ['claude-sonnet-5-5', 'claude-sonnet-5-6'] }
    const before = [ran({ account: null, model: 'claude-sonnet-5-5', unchosen: true })]
    expect((await looked({ models, before })).how).toContain('--model claude-sonnet-5-5 ')
    const chosen = await looked({ models, before, settings: { model: 'claude-sonnet-5-6' } })
    expect(chosen.how).toContain('--model claude-sonnet-5-6 ')
  })

  it('says plainly that the account has none, runs nothing, and uses up no run', async () => {
    const none = await looked({ models: { default: ['claude-opus-5-6'] } })
    expect(none.said).toMatch(/no model to run on: your own sign-in does not have sonnet/)
    expect(none.said).toContain('extensions.done-gate.model')
    expect(none.how).toBe('')
    expect(none.record.some((one) => one.kind === 'started')).toBe(false)
    const gone = await looked({
      models: { default: ['claude-sonnet-5-6'] },
      before: [ran({ account: null, model: 'claude-sonnet-5-5', unchosen: true })],
    })
    expect(gone.said).toMatch(/has run on claude-sonnet-5-5 and moves to no other by itself/)
    expect(gone.how).toBe('')
  })

  it('is an account its project links, on that account’s model', async () => {
    const one = await looked({ links: '[{ account: northwind }]' })
    expect(one.how).toContain(`${join(one.home, 'accounts', 'northwind')} `)
    expect(one.how).toContain('--model claude-sonnet-5-6 ')
  })

  it('is nothing where its project links none that may carry it, with why', async () => {
    const one = await looked({ links: '[]' })
    expect(one.said).toMatch(/shop is linked to no account that can run it/)
    expect(one.how).toBe('')
    expect(one.record.some((each) => each.kind === 'started')).toBe(false)
  })

  it('is never what an exported key would send it to instead', async () => {
    const one = await looked({
      links: '[{ account: northwind }]',
      env: { ANTHROPIC_API_KEY: 'somebody-elses' },
    })
    // Taken out of what `claude` is given, so the account in the folder is who receives it.
    expect(one.how).toContain('--model claude-sonnet-5-6 ')
  })
})

/** What `ctx.exec` is, with a PATH that finds the fake `claude`. */
function execIn(env: Record<string, string>) {
  return async (
    command: string,
    args: readonly string[],
    options: { cwd?: string; timeoutMs?: number; env?: Readonly<Record<string, string>> } = {},
  ) => {
    const { runProgram } = await import('@tade/core')
    const ran = await runProgram(command, args, {
      cwd: options.cwd,
      timeoutMs: options.timeoutMs ?? 60_000,
      env: { ...process.env, ...env, ...options.env },
    })
    return { code: ran.code, stdout: ran.stdout, stderr: ran.stderr }
  }
}
