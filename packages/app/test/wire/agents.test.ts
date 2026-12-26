import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { ConfigSchema, type TaskId } from '@tade/core'
import { Speaker } from '@tade/voice-tts'
import { Workbench } from '@tade/workbench'
import type { PendingApproval } from '@tade/workbench/workers'
import { describe, expect, it, vi } from 'vitest'
import { mkrepo, tmp } from '../../../../test/fixtures/mkrepo.ts'
import { App } from '../../src/app.ts'
import { RENDER_CEILING_MS } from '../../src/pace.ts'
import {
  BEAT_MS,
  FakeTerminal,
  HARNESSES,
  type Repo,
  SPAWNING_MS,
  screenOf,
  until,
  type Wired,
  windowUnderTest,
} from './harness.ts'

// An agent asked for, opened, told it is finished, and closed — and what its
// own page says about what it did.

describe('the window, starting and ending agents', () => {
  let terminal: FakeTerminal
  let client: Workbench
  let repo: Repo
  let wired: Wired
  const { start, click, find } = windowUnderTest((bound) => {
    wired = bound
    terminal = bound.terminal
    client = bound.client
    repo = bound.repo
  })

  it('starts a new agent from its button only after a size is picked', async () => {
    await start()
    await until('the first frame', () =>
      screenOf(terminal.written).some((row) => row.includes('AGENTS')),
    )
    // The + beside AGENTS: where agents are, not a button at the foot.
    const lines = Array.from(screenOf(terminal.written), (row) => row ?? '')
    const row = lines.findIndex((line) => line.includes('AGENTS'))
    click(lines[row]?.indexOf('+') ?? 0, row)
    await until('the size picker', () => terminal.written.includes('Start on which size?'))
    expect(await client.events({ types: ['task_created'] })).toEqual([])
    terminal.press('\x1b[A')
    terminal.press('\r')
    const deadline = Date.now() + 20_000
    while ((await client.events({ types: ['task_created'] })).length === 0) {
      if (Date.now() > deadline) throw new Error('no agent was made')
      await new Promise((resolve) => setTimeout(resolve, 50))
    }
    const [created] = await client.events({ types: ['task_created'] })
    // Named for nothing in particular, because nothing was said.
    expect(created).toMatchObject({ task: 'app/agent-1', detail: { size: 'small' } })
  })

  it('closes the agents that have finished, from the X beside the +', async () => {
    await start()
    await until('the first frame', () =>
      screenOf(terminal.written).some((row) => row.includes('AGENTS')),
    )
    // One of the two is finished, so there is something to clean up.
    await client.markDone('app/refunds', { by: 'you' })
    const heading = () => {
      const lines = Array.from(screenOf(terminal.written), (row) => row ?? '')
      const row = lines.findIndex((line) => line.includes('AGENTS'))
      return { row, text: lines[row] ?? '' }
    }
    // The X beside the + : `[X]` without colour, which is the whole chip.
    await until('the close button', () => heading().text.includes('[X]'))
    const bar = heading()
    click(bar.text.indexOf('[X]') + 1, bar.row)
    // It asks first, and says how many it would close.
    await until('the question', () => terminal.written.includes('Close 1 finished agent?'))
    const answer = find('Close 1 ')
    terminal.written = ''
    click(answer.col, answer.row)
    await until(
      'the agent to be closed',
      () => repo.git('branch', '--list', 'tade/refunds').trim() === '',
      20_000,
    )
    // The other one is untouched: only what had finished went.
    expect(repo.git('branch', '--list', 'tade/search')).toContain('tade/search')
  })

  it('shows what an agent committed on its ACTIONS tab, and says nobody ran the checks', async () => {
    // A commit of its own, attributed the way every commit an agent makes is,
    // and one beside it that is somebody else's.
    const worktree = join(repo.root, '..', 'worktrees', 'app-refunds')
    repo.commit(
      'charge once on retry\n\nTade-Task: app/refunds',
      { 'refunds.ts': 'once' },
      worktree,
    )
    repo.commit('tidy the readme', { 'README.md': '# fixture\n\ntidy\n' }, worktree)
    // Wide enough for the subject beside what it touched: at 80 columns the
    // sidebar's 43 leave the page a pane where a subject is cut to `charg…`,
    // and this is about whose commits are counted, not about a narrow pane.
    terminal.resize(120, 30)
    await start()
    await until('the first frame', () => terminal.written.includes('refunds'))
    const tab = find('actions')
    terminal.written = ''
    click(tab.col, tab.row)
    await until('the page', () =>
      screenOf(terminal.written).some((row) => row.includes('THIS AGENT')),
    )
    const lines = Array.from(screenOf(terminal.written), (row) => row ?? '')
    const page = lines.join('\n')
    // Its own commit is under its own heading, with what it touched. The
    // other one is on the branch and not its work, so it is not counted there:
    // it is under ALSO ON THIS BRANCH, the page's next section but one.
    const from = lines.findIndex((row) => row.includes('THIS AGENT'))
    const to = lines.findIndex((row) => row.includes('CHECKS'))
    const own = lines.slice(from, to).join('\n')
    expect(own).toContain('charge once on retry')
    expect(own).not.toContain('tidy the readme')
    expect(page).toContain('tidy the readme')
    // One file and one line: exactly what the agent wrote. It used to read
    // `1 +7`, because `git add -A` in the worktree swept Tade's own task file
    // into the commit — which is the whole of what moving it out fixes.
    expect(own).toContain('1 file +1')
    // And a project that says nothing about what checking it means says so,
    // rather than looking fine.
    expect(page).toContain('CHECKS')
    expect(page).toContain('Nothing here says what checking')
  })

  it("opens an agent's menu with a right-click, listing what can be done", async () => {
    await start()
    await until('the first frame', () => terminal.written.includes('refunds'))
    // With a space before it: the worktree's path under GIT can say refunds too.
    const task = find(' refunds')
    terminal.written = ''
    terminal.press(`\x1b[<2;${task.col + 2};${task.row + 1}M`)
    terminal.press(`\x1b[<2;${task.col + 2};${task.row + 1}m`)
    // Its last entries (Remove agent) are under a scroll on a terminal this short:
    // the menu scrolls, and never cuts what it lists.
    await until('the menu', () => terminal.written.includes('Copy branch name'))
    expect(terminal.written).toContain('Copy link')
    expect(terminal.written).toContain('Share its changes')
  })

  // Through the window's clipboard like every other copy, so a suite never
  // overwrites what a developer had copied by reaching the machine's own.
  it("copies an agent's branch from its menu onto the window's clipboard, and says so", async () => {
    await start()
    await until('the first frame', () => terminal.written.includes('refunds'))
    const task = find(' refunds')
    terminal.press(`\x1b[<2;${task.col + 2};${task.row + 1}M`)
    terminal.press(`\x1b[<2;${task.col + 2};${task.row + 1}m`)
    await until('the menu', () => terminal.written.includes('Copy branch name'))
    const item = find('Copy branch name')
    click(item.col + 1, item.row)
    await until('it copied', () => wired.copied.length === 1)
    const [branch] = wired.copied
    expect(branch).toContain('refunds')
    await until('it said so', () =>
      screenOf(terminal.written).some((row) => row.includes(`copied ${branch}`)),
    )
  })

  it('marks an agent finished from its menu, whatever its rule', async () => {
    await start()
    await until('the first frame', () => terminal.written.includes('refunds'))
    const task = find(' refunds')
    terminal.press(`\x1b[<2;${task.col + 2};${task.row + 1}M`)
    terminal.press(`\x1b[<2;${task.col + 2};${task.row + 1}m`)
    await until('the menu', () => terminal.written.includes('Mark finished'))
    const item = find('Mark finished')
    click(item.col + 1, item.row)
    await until(
      'it written down',
      async () => (await client.events({ types: ['task_done'] })).length === 1,
    )
    const [done] = await client.events({ types: ['task_done'] })
    expect(done).toMatchObject({ task: 'app/refunds', detail: { by: 'you' } })
    await until('finished on screen', () =>
      screenOf(terminal.written).some((row) => row.includes('✓ refunds')),
    )
  })

  it('starts an agent fresh from its menu, as a person asked, and says so', async () => {
    // The workbench's own `startFresh` is held by `start-fresh.test.ts`; this is the press.
    const asked: Parameters<Workbench['startFresh']>[0][] = []
    client.startFresh = async (req) => {
      asked.push(req)
      return {} as Awaited<ReturnType<Workbench['startFresh']>>
    }
    await start()
    await until('the first frame', () => terminal.written.includes('refunds'))
    const task = find(' refunds')
    terminal.press(`\x1b[<2;${task.col + 2};${task.row + 1}M`)
    terminal.press(`\x1b[<2;${task.col + 2};${task.row + 1}m`)
    await until('the menu', () => terminal.written.includes('Start fresh'))
    // No server's box holds it here, so there is no cap to raise, and the menu says why.
    expect(terminal.written).toContain('no cap here')
    const item = find('Start fresh')
    click(item.col + 1, item.row)
    await until('it asked', () => asked.length === 1)
    expect(asked[0]).toMatchObject({ task: 'app/refunds', by: 'you', pastLimit: true })
    expect(asked[0]?.cwd).toContain('refunds')
    await until('it said so', () =>
      screenOf(terminal.written).some((row) => row.includes('fresh conversation')),
    )
  })

  // Answering is Tade's to decide, so the card goes when it is pressed, before
  // the workbench has heard — and a look that still sees it waiting does not
  // put it back. A second press finds no card, and is told rather than ignored.
  it('takes an approval card away the moment it is answered, and says so of a second press', async () => {
    const pending: PendingApproval[] = [
      {
        run: 'run-1' as PendingApproval['run'],
        task: 'app/refunds' as TaskId,
        requestId: 'req-1',
        tool: 'bash',
        summary: 'rm -rf dist',
        tier: 'hard',
        rule: 'ask before deleting',
        reason: 'it deletes',
        at: 1,
      },
    ]
    // Settle on what was drawn or looked at, never a real-time poll a loaded
    // runner can miss. Only the render hold is faked; git and the workbench
    // still answer in real time.
    const draws = new Set<() => void>()
    const write = terminal.write.bind(terminal)
    terminal.write = (data) => {
      write(data)
      for (const check of [...draws]) check()
    }
    const drawn = (ok: () => boolean) =>
      new Promise<void>((resolve) => {
        const check = () => {
          if (!ok()) return
          draws.delete(check)
          resolve()
        }
        draws.add(check)
        check()
      })
    const settled = () => vi.advanceTimersByTimeAsync(RENDER_CEILING_MS)
    let answered = false
    let looked = () => {}
    const look = new Promise<void>((resolve) => {
      looked = resolve
    })
    let land = () => {}
    client.pendingApprovals = ((task?: string) => {
      if (task === undefined && answered) looked()
      return pending.filter((one) => task === undefined || one.task === task)
    }) as typeof client.pendingApprovals
    // Held until the test lets it land, and still waiting on the workbench till then.
    client.decideApproval = (() => {
      answered = true
      return new Promise<void>((resolve) => {
        land = () => {
          pending.length = 0
          resolve()
        }
      })
    }) as typeof client.decideApproval
    const card = drawn(() => screenOf(terminal.written).some((row) => row.includes('Allow once')))
    await start()
    await card
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      const allow = find('Allow once')
      const gone = drawn(() =>
        screenOf(terminal.written).every((row) => !row.includes('Allow once')),
      )
      click(allow.col + 1, allow.row)
      await settled()
      await gone
      // A look that still finds it waiting, then a second press drawn over it.
      await look
      const told = drawn(() => terminal.written.includes('already answered'))
      terminal.press('a')
      await settled()
      await told
      expect(screenOf(terminal.written).every((row) => !row.includes('Allow once'))).toBe(true)
      const approved = drawn(() => terminal.written.includes('approved: rm -rf dist'))
      land()
      await settled()
      await approved
    } finally {
      land()
      vi.useRealTimers()
    }
  })

  it('answers the allow key only while its card is drawn, says why otherwise, and still denies', async () => {
    const decided = waitingAgent()
    // Too narrow for a card: the side leaves the agent under thirty-four columns.
    terminal.columns = 50
    terminal.rows = 40
    await start()
    const shown = () => screenOf(terminal.written).join('\n')
    await until('the agent waiting', () => shown().includes('! refunds'))
    expect(shown()).not.toContain('Allow once')
    terminal.press('a')
    await until('why', () => terminal.written.includes('Not allowed'))
    expect(decided).toEqual([])
    terminal.press('d')
    await until('denied', () => decided.length > 0)
    expect(decided).toEqual([{ allow: false, reason: 'denied from the window' }])
  })

  it('allows with the key once its pane is wide enough to draw the card', async () => {
    const decided = waitingAgent()
    terminal.columns = 120
    await start()
    await until('the card', () => screenOf(terminal.written).join('\n').includes('Allow once'))
    terminal.press('a')
    await until('allowed', () => decided.length > 0)
    expect(decided).toEqual([{ allow: true }])
  })

  it('allows a command longer than its card only once page down has shown all of it', async () => {
    const long = Array.from({ length: 600 }, (_, n) => `step-${n}`).join(' && ')
    const decided = waitingAgent(long)
    terminal.columns = 120
    await start()
    const shown = () => screenOf(terminal.written).slice(0, terminal.rows).join('\n')
    await until('the card', () => shown().includes('scroll to read'))
    expect(shown()).not.toContain('Allow once')
    terminal.press('a')
    await until('why not', () => terminal.written.includes('Not allowed yet'))
    expect(decided).toEqual([])
    await until('the end', () => {
      if (shown().includes('Allow once')) return true
      terminal.press('\x1b[6~')
      return false
    })
    expect(shown()).toContain('step-599')
    terminal.press('a')
    await until('allowed', () => decided.length > 0)
    expect(decided).toEqual([{ allow: true }])
  })

  it('refuses a command longer than its card without reading it', async () => {
    const decided = waitingAgent('x'.repeat(9_000))
    terminal.columns = 120
    await start()
    const shown = () => screenOf(terminal.written).slice(0, terminal.rows).join('\n')
    await until('the card', () => shown().includes('scroll to read'))
    terminal.press('d')
    await until('denied', () => decided.length > 0)
    expect(decided).toEqual([{ allow: false, reason: 'denied from the window' }])
  })

  it('opens how hard an agent thinks from the button beside its model', async () => {
    terminal.columns = 160
    await start()
    await until('the thinking button', () =>
      screenOf(terminal.written).some(
        (row) => row.includes('thinking ▾') || row.includes('think ▾'),
      ),
    )
    // Its own button, on its pane's header near the top — not the
    // orchestrator's, which is the same control at the foot of the window.
    const button = (() => {
      const lines = Array.from(screenOf(terminal.written), (row) => row ?? '')
      for (let row = 0; row < lines.length; row++) {
        const col = (lines[row] ?? '').search(/think(ing)? ▾/)
        if (col >= 0) return { col, row }
      }
      throw new Error('no thinking button')
    })()
    terminal.written = ''
    click(button.col + 1, button.row)
    await until('the levels', () => {
      const shown = screenOf(terminal.written).join('\n')
      return shown.includes('Thinking') && shown.includes('xhigh') && shown.includes('max')
    })
  })

  it('closes a finished agent with its ×: stopped, and gone from the list', async () => {
    await start()
    await until('the agent', () =>
      screenOf(terminal.written).some((row) => row.includes('refunds')),
    )
    // Finished, and drawn so: only a finished agent goes in one press — any
    // other is asked about (`close-unfinished.test.ts`).
    await client.markDone('app/refunds', { by: 'you' })
    await until('it drawn finished', () =>
      screenOf(terminal.written).some((row) => row.includes('✓ refunds')),
    )
    const agent = find('refunds')
    terminal.press(`\x1b[<35;${agent.col + 1};${agent.row + 1}M`)
    await until('its buttons', () => (screenOf(terminal.written)[agent.row] ?? '').includes('×'))
    click((screenOf(terminal.written)[agent.row] ?? '').indexOf('×'), agent.row)
    // Finished and nothing of it unmerged, so nothing to ask: it goes.
    await until('it to be removed', async () =>
      (await client.events({ types: ['task_removed'] })).some(
        (event) => event.task === 'app/refunds',
      ),
    )
    // And its line says a person removed it here, not a sweep.
    const [gone] = await client.events({ types: ['task_removed'], task: 'app/refunds' })
    expect(gone?.detail).toMatchObject({ by: 'you', why: 'removed in the window' })
    await until('the list without it', () =>
      screenOf(terminal.written)
        .slice(0, 12)
        .every((row) => !row.includes('refunds')),
    )
  })

  it('asks before closing an agent whose worktree has work not merged', async () => {
    const worktree = repo.addTask('ledger', { project: 'app', intent: 'ledger rounding' })
    repo.commit('half the rounding fix', { 'ledger.ts': 'export const round = 2\n' }, worktree)
    await start()
    await until('the agent', () => screenOf(terminal.written).some((row) => row.includes('ledger')))
    const agent = find('ledger')
    terminal.press(`\x1b[<35;${agent.col + 1};${agent.row + 1}M`)
    await until('its buttons', () => (screenOf(terminal.written)[agent.row] ?? '').includes('×'))
    click((screenOf(terminal.written)[agent.row] ?? '').indexOf('×'), agent.row)
    // A commit that is nowhere else is asked about, not thrown away.
    await until('the question', () => terminal.written.includes('Remove ledger?'))
    expect(await client.events({ types: ['task_removed'] })).toEqual([])
  })

  /** An agent waiting on an approval, and what was decided about it. */
  function waitingAgent(summary = 'rm -rf dist'): unknown[] {
    const pending: PendingApproval[] = [
      {
        run: 'run-1' as PendingApproval['run'],
        task: 'app/refunds' as TaskId,
        requestId: 'req-1',
        tool: 'bash',
        summary,
        tier: 'hard',
        rule: 'ask before deleting',
        reason: 'it deletes',
        at: 1,
      },
    ]
    client.pendingApprovals = ((task?: string) =>
      pending.filter(
        (one) => task === undefined || one.task === task,
      )) as typeof client.pendingApprovals
    const decided: unknown[] = []
    client.decideApproval = (async (_run, _request, decision) => {
      decided.push(decision)
    }) as typeof client.decideApproval
    return decided
  }
})

describe('closing the last agent in a project', () => {
  it('leaves you in that project, on its own screen, and never in the next one', async () => {
    // The bug this is about: the window fell through to the first pane there
    // was, of any project, so emptying one moved you into another nobody had
    // asked to be in.
    // One home for both, the way one Tade home holds every project.
    const home = tmp('tade-app-')
    const one = mkrepo({ home })
    one.commit('first')
    one.addTask('rounding', { project: 'one', intent: 'ledger rounding' })
    const two = mkrepo({ home })
    two.commit('first')
    two.addTask('retries', { project: 'two', intent: 'webhook retries' })
    const client = await Workbench.open({ home, harnesses: HARNESSES })
    const terminal = new FakeTerminal()
    const speaker = await Speaker.create({
      soundDir: tmp('tade-app-sound-'),
      platform: 'darwin',
      run: async () => {},
    })
    const app = await App.start({
      client,
      config: ConfigSchema.parse({
        projects: { one: { root: one.root }, two: { root: two.root } },
        agents: { workspace: 'worktree' },
      }),
      home,
      cwd: two.root,
      terminal,
      speaker,
      frameMs: 50,
      beatMs: BEAT_MS,
    })
    const shown = () => screenOf(terminal.written)
    // Down the side, never in the pane: the agent's name is in its own header
    // too, and the × that closes it is only on the row in the list.
    const at = (text: string, side = false) => {
      const rows = shown()
      const row = rows.findIndex((line) => {
        const col = line.indexOf(text)
        return col >= 0 && (!side || col < 26)
      })
      return row < 0 ? null : { row, col: rows[row]?.indexOf(text) ?? 0 }
    }
    try {
      await until('both projects', () => at('one') !== null && at('two') !== null)
      // Stand in the second project, on its only agent.
      const tab = at('two') as { row: number; col: number }
      terminal.press(`\x1b[<0;${tab.col + 1};${tab.row + 1}M`)
      terminal.press(`\x1b[<0;${tab.col + 1};${tab.row + 1}m`)
      await until('its agent', () => at('retries', true) !== null)
      // Close it with its ×.
      const agent = at('retries', true) as { row: number; col: number }
      terminal.press(`\x1b[<35;${agent.col + 1};${agent.row + 1}M`)
      await until('its buttons', () => (shown()[agent.row] ?? '').includes('×'))
      const cross = (shown()[agent.row] ?? '').indexOf('×')
      terminal.press(`\x1b[<0;${cross + 1};${agent.row + 1}M`)
      terminal.press(`\x1b[<0;${cross + 1};${agent.row + 1}m`)
      // Not finished, so it is asked about first; removing it is the answer.
      await until('the question', () => shown().join('\n').includes('Remove anyway'))
      const anyway = at('Remove anyway') as { row: number; col: number }
      terminal.press(`\x1b[<0;${anyway.col + 2};${anyway.row + 1}M`)
      terminal.press(`\x1b[<0;${anyway.col + 2};${anyway.row + 1}m`)
      await until(
        'it to be removed',
        async () =>
          (await client.events({ types: ['task_removed'] })).some(
            (event) => event.task === 'two/retries',
          ),
        20_000,
      )
      // What is on screen now is the empty project's own screen, in `two`,
      // and the agent of the project next door is nowhere near it.
      await until('the empty screen', () => shown().join('\n').includes('+ New agent'))
      expect(shown().join('\n')).toContain('in two')
      expect(shown().join('\n')).not.toContain('rounding')
      // The mark, and nothing above the foot that takes what you type:
      // emptying a project does not move the orchestrator's line onto it.
      expect(shown().join('\n')).toContain('Ask Tade anything')

      // And typing from here goes to that line, which is where it always is.
      // The editor wraps at the width it is rendered at, so a sentence longer
      // than the window is where a wrong width would show: the tail of it
      // would be cut off rather than carried onto the next row.
      const said =
        'check every webhook retry path in the billing worker and say which ones are not idempotent'
      for (const key of said) terminal.press(key)
      await until('what was typed', () => shown().join('\n').includes('check every'))
      const screen = shown().join('\n')
      expect(screen).toContain('idempotent')
    } finally {
      await app.stop().catch(() => {})
      await client.close().catch(() => {})
    }
  })
})

describe('a project with nothing in it', () => {
  it('starts agents in the checkout together, and in worktree mode names a branch at the first change', async () => {
    const repo = mkrepo()
    repo.commit('first')
    const home = tmp('tade-app-')
    const yaml = (workspace: string) =>
      `projects:\n  empty:\n    root: ${repo.root}\nagents:\n  workspace: ${workspace}\n`
    writeFileSync(join(home, 'config.yaml'), yaml('worktree'))
    const client = await Workbench.open({ home, harnesses: HARNESSES })
    const terminal = new FakeTerminal()
    const speaker = await Speaker.create({
      soundDir: tmp('tade-app-sound-'),
      platform: 'darwin',
      run: async () => {},
    })
    const app = await App.start({
      client,
      config: ConfigSchema.parse({
        projects: { empty: { root: repo.root } },
        agents: { workspace: 'worktree' },
      }),
      home,
      cwd: repo.root,
      terminal,
      speaker,
      frameMs: 50,
      beatMs: BEAT_MS,
    })
    try {
      // Opening the window makes nothing: an agent is started when you ask for one.
      await new Promise((resolve) => setTimeout(resolve, 300))
      expect(await client.events({ types: ['task_created'] })).toEqual([])
      const button = () => {
        const lines = Array.from(screenOf(terminal.written), (row) => row ?? '')
        for (let row = lines.length - 1; row >= 0; row--) {
          const col = lines[row]?.indexOf('+ New agent') ?? -1
          if (col >= 0) return { col, row }
        }
        return null
      }
      const deadline = Date.now() + 20_000
      while (!button()) {
        if (Date.now() > deadline) throw new Error('no New agent button')
        await new Promise((resolve) => setTimeout(resolve, 50))
      }
      const at = button() as { col: number; row: number }
      terminal.press(`\x1b[<0;${at.col + 3};${at.row + 1}M`)
      terminal.press(`\x1b[<0;${at.col + 3};${at.row + 1}m`)
      await until('the size picker', () => terminal.written.includes('Start on which size?'))
      terminal.press('\r')
      const made = async () => (await client.events({ types: ['task_created'] }))[0]
      while (!(await made())) {
        if (Date.now() > deadline) throw new Error('no agent was opened')
        await new Promise((resolve) => setTimeout(resolve, 50))
      }
      const created = await made()
      expect(created).toMatchObject({
        task: 'empty/agent-1',
        detail: { branch: '', workspace: 'worktree' },
      })

      // Its first change is what gives it a branch.
      const worktree = String(created?.detail.worktree)
      writeFileSync(join(worktree, 'refunds.ts'), 'export const once = true\n')
      const named = Date.now() + 20_000
      while ((await client.events({ types: ['task_named'] })).length === 0) {
        if (Date.now() > named) throw new Error('the branch was never named')
        await new Promise((resolve) => setTimeout(resolve, 50))
      }
      const [event] = await client.events({ types: ['task_named'] })
      expect(event).toMatchObject({ task: 'empty/agent-1', detail: { branch: 'tade/agent-1' } })
    } finally {
      await app.stop().catch(() => {})
      await client.close().catch(() => {})
    }
  })
})

describe('a project opened, and the window opened again', () => {
  let terminal: FakeTerminal
  let client: Workbench
  let repo: Repo
  let home: string
  const { start, newTerminal, beats, find, click } = windowUnderTest((wired) => {
    terminal = wired.terminal
    client = wired.client
    repo = wired.repo
    home = wired.home
  })

  /** Every agent lane the workbench knows of, running or not. */
  const agentLanes = (of: Workbench) => of.lanes().filter((lane) => lane.kind === 'agent')

  /** Where one of the fixture's tasks works, and the branch it is on. */
  const taskAt = (name: string) => ({
    worktree: join(repo.root, '..', 'worktrees', `app-${name}`),
    branch: `tade/${name}`,
    task: `app/${name}`,
  })

  /**
   * Adding a project used to make an agent in it so there was somewhere to
   * type. The empty screen is that somewhere now, and it says what is true —
   * a project with nothing started in it — where `agent-1` said a person had
   * asked for an agent nobody had.
   */
  it('opens a project on its empty screen, and starts nothing in it', async () => {
    const app = await start()
    await until('the first frame', () => terminal.written.includes('refunds'))
    // A repository Tade has never worked in, which is what adding one is.
    const fresh = mkrepo()
    fresh.commit('first')
    terminal.written = ''
    await app.configTools().openProject({ path: fresh.root, name: 'payments', create: false })
    await until('the empty screen', () => terminal.written.includes('+ New agent'), SPAWNING_MS)
    expect(screenOf(terminal.written).join('\n')).toContain('in payments')

    // And nothing was started to fill it. Given a second of frames to change
    // its mind, which is many times longer than making a task ever took: the
    // agent this used to fabricate was on screen well inside the first one.
    const settle = Date.now() + 1_000
    while (Date.now() < settle) {
      expect(await client.events({ types: ['task_created'] })).toEqual([])
      expect(agentLanes(client)).toEqual([])
      await new Promise((resolve) => setTimeout(resolve, 50))
    }
  })

  it('opens again with none, in a project whose agents you took away', async () => {
    const first = await start()
    await until('the first frame', () => terminal.written.includes('refunds'))
    // Both of them gone, which is a choice the next window must not undo.
    for (const name of ['refunds', 'search']) {
      await client.removeTask({ root: repo.root, ...taskAt(name), force: true })
    }
    await until('the empty screen', () => terminal.written.includes('+ New agent'), SPAWNING_MS)
    await first.stop()

    terminal = newTerminal()
    await start()
    await until(
      'the empty screen again',
      () => terminal.written.includes('+ New agent'),
      SPAWNING_MS,
    )
    expect(await client.events({ types: ['task_created'] })).toEqual([])
    expect(agentLanes(client)).toEqual([])
  })

  it('brings back the agent that was working when Tade closed, and only that one', async () => {
    const first = await start()
    await until('the first frame', () => terminal.written.includes('refunds'))
    const refunds = taskAt('refunds')
    await client.startAgent({ task: refunds.task as TaskId, cwd: refunds.worktree, prompt: '' })
    await first.stop()
    // Closing lets go of the lanes rather than writing them off, so the next
    // window finds the registry saying alive and the driver unable to hand
    // the lane back. That is what `lost` means, and it is the one thing
    // opening the window is allowed to start.
    await client.close()
    const after = await Workbench.open({ home, harnesses: HARNESSES })
    try {
      expect(after.lanes().find((lane) => lane.task === refunds.task)?.lost).toBe(true)
      terminal = newTerminal()
      await start({ client: after })
      await until(
        'it back where it left off',
        () => agentLanes(after).some((lane) => lane.task === refunds.task && lane.alive),
        SPAWNING_MS,
      )
      // Only that one: the agent nobody had started is still not started, and
      // no `agent-1` was invented beside them.
      expect(agentLanes(after).map((lane) => lane.task)).toEqual([refunds.task])
      expect(await after.events({ types: ['task_created'] })).toEqual([])
    } finally {
      await after.close().catch(() => {})
    }
  })

  // vrolta, closed with more agents working than its limit: the first few came
  // back and each of the rest was refused with a line about a start a person
  // asks for. And the look that runs the queue is the one that sends for them,
  // so anything queued could take the room they were on their way back to.
  it('brings back every agent the closure stopped past max_parallel, with the queue behind them', async () => {
    const config = ConfigSchema.parse({ projects: { app: { root: repo.root, max_parallel: 2 } } })
    const working = ['refunds', 'search', 'receipts'].map((name) => {
      if (name === 'receipts') repo.addTask(name, { project: 'app', intent: 'send receipts' })
      return taskAt(name)
    })
    const stopped = taskAt('stopped')
    repo.addTask('stopped', { project: 'app', intent: 'stopped by hand' })
    for (const one of [...working, stopped]) {
      await client.startAgent({ task: one.task as TaskId, cwd: one.worktree, prompt: '' })
    }
    await client.stopAgent(stopped.task)
    await client.planTasks({
      project: 'app',
      said: 'later',
      agents: [{ name: 'later', said: 'later', prompt: 'do it', after: [], touches: ['later.ts'] }],
    })
    await client.close()

    const after = await Workbench.open({ home, harnesses: HARNESSES })
    after.config = config
    try {
      const lostNow = agentLanes(after).filter((lane) => lane.lost === true)
      expect(lostNow.map((lane) => lane.task).sort()).toEqual(working.map((w) => w.task).sort())
      terminal = newTerminal()
      await start({ client: after, config })
      const running = () =>
        after
          .runs()
          .map((run) => run.task as string)
          .sort()
      await until(
        'all three back, where the limit is two',
        () => running().length === 3,
        SPAWNING_MS,
      )
      expect(running()).toEqual(working.map((w) => w.task).sort())
      // Past it, and saying so in the journal and in the window.
      // Waited on as written down: a run is listed a moment before its line lands.
      const startedBefore = 4
      await until(
        'each written down',
        async () => (await after.events({ types: ['run_started'] })).length === startedBefore + 3,
      )
      const since = (await after.events({ types: ['run_started'] })).slice(startedBefore)
      expect(since.map((line) => line.detail.over ?? null)).toContainEqual({ limit: 2, running: 3 })
      expect(since.every((line) => line.task !== stopped.task)).toBe(true)
      await until('it said so', () => terminal.written.includes('came back past'))
      expect(terminal.written).not.toContain('already has')

      // Nothing new goes in the room they took, however many looks there are.
      await beats(3)
      expect(running()).not.toContain('app/later')
      expect(await after.events({ types: ['queue_started'] })).toEqual([])
      // Stopped by hand stays stopped, until somebody opens it: past the limit
      // too, because they asked.
      expect(after.lane(`${stopped.task}/agent` as never)?.alive).toBe(false)
      const row = find('Stopped')
      click(row.col, row.row)
      await until(
        'it opened, written down',
        async () =>
          (await after.events({ types: ['run_started'], task: stopped.task })).length === 2,
        SPAWNING_MS,
      )
      const [, opened] = await after.events({ types: ['run_started'], task: stopped.task })
      expect(opened?.detail.over).toEqual({ limit: 2, running: 4 })
      expect(terminal.written).not.toContain('already has')

      // Three finish, leaving one of two: now, and only now, the queue goes.
      for (const one of working) await after.markDone(one.task, { by: 'you' })
      await until('the queued work started', () => running().includes('app/later'), SPAWNING_MS)
    } finally {
      await after.close().catch(() => {})
    }
  })
})
