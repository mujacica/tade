import type { PlanSource, TadeEvent } from '@tade/core'
import { textOf } from '@tade/input'
import { describe, expect, it } from 'vitest'
import { dragFileBy, initialState, panelMoved } from '../src/model.ts'
import {
  extensionSetupPanel,
  extensionViewPanel,
  type SetupFieldView,
  setupControls,
} from '../src/panels/extensions/setup.ts'
import {
  chosenEntry,
  type ExtensionView,
  extensionControls,
  extensionEntries,
  extensionsPanel,
  HARNESS,
  toolSummary,
  WRITTEN,
  watchControls,
} from '../src/panels/extensions/state.ts'
import { type FilePanel, filePanel, fileSelection, savedFile } from '../src/panels/file/state.ts'
import {
  accountMenuItems,
  agentOffers,
  branchMenuItems,
  changeMenuItems,
  fileMenuItems,
  laneMenuItems,
  menuItems,
  terminalMenuItems,
  thinkingMenuItems,
} from '../src/panels/menu/state.ts'
import { perMillion, priceCells, priceSaid } from '../src/panels/models/state.ts'
import { searchPanel } from '../src/panels/search/state.ts'
import { accountActions } from '../src/panels/settings/accounts.ts'
import { settingsPanel } from '../src/panels/settings/state.ts'
import {
  closeDonePanel,
  findPanel,
  noteFacts,
  noteHeadlinePanel,
  notePanel,
  promptPanel,
} from '../src/panels/small/state.ts'
import { spendPanel } from '../src/panels/spend/state.ts'
import { type Panel, panelClick, panelDismiss, panelKey } from '../src/panels.ts'
import type { SearchEntry } from '../src/search.ts'
import { spendView } from '../src/spend.ts'

// What a key or a click does to a panel, without a terminal.

/**
 * A key, and the move it asks for made as the window makes it: against a
 * body whose bar said it drew `reach.shown` of `reach.total` lines.
 */
function moved(
  panel: Panel,
  key: string,
  reach: { total: number; shown: number },
  inputs: Parameters<typeof panelKey>[3] = {},
): Panel | null {
  return panelMoved({ ...initialState(), panel }, panelKey(panel, key, '', inputs), reach).panel
}

describe('the Spend panel', () => {
  it('opens on today, by agent', () => {
    expect(spendPanel()).toMatchObject({ window: 'today', by: 'agent' })
  })

  // Which range it is on and how it is reached are `spend-ranges.test.ts`'s.
  it('moves through the groupings with tab', () => {
    expect(panelKey(spendPanel(), 'tab', '').panel).toMatchObject({ by: 'project' })
  })

  it('changes by click on its tabs, and closes on escape', () => {
    expect(panelClick(spendPanel(), 'by:model').panel).toMatchObject({ by: 'model' })
    expect(panelClick(spendPanel(), 'window:week').panel).toMatchObject({ window: 'week' })
    expect(panelKey(spendPanel(), 'escape', '').panel).toBeNull()
  })

  it('includes agent spend in the rows', () => {
    const view = spendView(
      [
        {
          seq: 1,
          ts: new Date().toISOString(),
          type: 'usage',
          urgency: 'routine',
          task: 'search/pagination',
          lane: null,
          run: 'search/pagination/agent',
          detail: { model: 'anthropic/claude-sonnet-5', tokens: 1500, usd: 0.351 },
        },
      ],
      {
        window: 'today',
        by: 'agent',
        now: Date.now(),
        openedAt: Date.now() - 3_600_000,
        projects: ['checkout', 'search'],
        budgets: {},
      },
    )
    expect(view.rows).toHaveLength(1)
    expect(view.rows[0]).toMatchObject({
      label: 'search/pagination',
      kind: 'task',
      tokens: 1500,
      usd: 0.351,
    })
  })

  describe('what it says about a subscription', () => {
    const now = Date.parse('2026-09-13T14:00:00.000Z')
    const HOUR = 3_600_000
    const view = (plan: PlanSource[]) =>
      spendView([], {
        window: 'today',
        by: 'agent',
        now,
        openedAt: now - HOUR,
        projects: ['search'],
        budgets: {},
        plan,
      })

    it('reads a plan as shares of windows and how long until each comes back', () => {
      const [row] = view([
        {
          harness: 'claude-code',
          account: null,
          can: 'while-working',
          pays: 'plan',
          why: 'says it while an agent replies',
          said: {
            at: now - 4 * 60_000,
            windows: [
              { label: '5h', used: 78, resetsAt: now + 2 * HOUR },
              { label: '7d', used: 21, resetsAt: now + 40 * HOUR },
            ],
          },
        },
      ]).plan
      expect(row?.label).toBe('default')
      expect(row?.cannotTell).toBeNull()
      expect(row?.windows).toEqual([
        { label: '5h', used: 78, resetsIn: 2 * HOUR },
        { label: '7d', used: 21, resetsIn: 40 * HOUR },
      ])
      expect(row?.saidAgo).toBe(4 * 60_000)
    })

    it('gives a harness that cannot say its own sentence, and no figures', () => {
      const [row] = view([
        {
          harness: 'pi',
          account: null,
          can: 'none',
          pays: 'per-token',
          why: 'is never told what a plan has left: it prices every turn instead',
          said: null,
        },
      ]).plan
      expect(row?.windows).toEqual([])
      expect(row?.saidAgo).toBeNull()
      expect(row?.cannotTell).toBe(
        'is never told what a plan has left: it prices every turn instead',
      )
    })

    it('names the account, never the harness, so two are told apart', () => {
      const rows = view([
        { harness: 'codex', account: 'work', can: 'none', pays: 'plan', why: 'none', said: null },
        { harness: 'codex', account: null, can: 'none', pays: 'plan', why: 'none', said: null },
      ]).plan
      expect(rows.map((row) => row.label)).toEqual(['@work', 'default'])
    })

    it('lists every sign-in there is, and never draws a window that has gone as a share', () => {
      const rows = view([
        {
          harness: 'claude-code',
          account: null,
          can: 'while-working',
          pays: 'plan',
          why: 'says it while an agent replies',
          said: { at: now - 60_000, windows: [{ label: '5h', used: 94, resetsAt: now + HOUR }] },
        },
        {
          harness: 'codex',
          account: 'work',
          can: 'while-working',
          pays: 'plan',
          why: 'says it as each turn ends',
          said: { at: now, windows: [{ label: '5h', used: 20, resetsAt: now + 2 * HOUR }] },
        },
        {
          harness: 'claude-code',
          account: 'reviews',
          can: 'while-working',
          pays: 'plan',
          why: 'says it while an agent replies',
          said: { at: now - 6 * HOUR, windows: [{ label: '5h', used: 41, resetsAt: now - HOUR }] },
        },
        {
          harness: 'pi',
          account: null,
          can: 'none',
          pays: 'per-token',
          why: 'prices every turn instead',
          said: null,
        },
      ]).plan
      // Two accounts across two harnesses, one that reports nothing, and one
      // whose window started over: 41% belonged to a window that is gone, so
      // the row says it cannot tell rather than drawing a figure that is wrong
      // and looks exactly like one that is right.
      expect(rows.map((row) => row.label)).toEqual(['default', '@work', '@reviews', 'default'])
      expect(rows.slice(2).map((row) => row.windows)).toEqual([[], []])
      expect(rows[2]?.cannotTell).toContain('started over')
      expect(JSON.stringify(rows)).not.toContain('41')
    })

    it('has nothing to say when no harness was read', () => {
      expect(
        spendView([], {
          window: 'today',
          by: 'agent',
          now,
          openedAt: now - HOUR,
          projects: ['search'],
          budgets: {},
        }).plan,
      ).toEqual([])
    })
  })

  describe('what it says about runtime', () => {
    const now = Date.parse('2026-09-13T14:00:00.000Z')
    const at = (minutes: number) => new Date(now - minutes * 60_000).toISOString()
    const run = (type: 'run_started' | 'run_exited', task: string, minutes: number): TadeEvent =>
      ({
        seq: 1,
        ts: at(minutes),
        type,
        urgency: 'notable',
        task,
        lane: `${task}/agent`,
        run: `${task}/agent`,
        detail: type === 'run_started' ? { model: 'anthropic/claude-sonnet-5' } : {},
      }) as TadeEvent
    const view = (by: 'agent' | 'project' | 'model', runs: TadeEvent[]) =>
      spendView([spent], {
        // Measured from when the window opened, which no timezone moves.
        window: 'window',
        by,
        now,
        openedAt: now - 3_600_000,
        projects: ['search'],
        budgets: {},
        runs,
      })
    const spent = {
      seq: 1,
      ts: at(30),
      type: 'usage',
      urgency: 'routine',
      task: 'search/pagination',
      lane: null,
      run: 'search/pagination/agent',
      detail: { model: 'anthropic/claude-sonnet-5', tokens: 1500, usd: 0.351 },
    } as TadeEvent

    it('puts the time of each agent on its row, and the lot in the total', () => {
      const seen = view('agent', [
        run('run_started', 'search/pagination', 45),
        run('run_exited', 'search/pagination', 15),
        run('run_started', 'checkout/refunds', 20),
      ])
      expect(seen.runtime.ms).toBe(50 * 60_000)
      expect(seen.rows.find((r) => r.label === 'search/pagination')?.runtime).toMatchObject({
        ms: 30 * 60_000,
        running: false,
      })
      // An agent that ran and reported no money still gets a row.
      expect(seen.rows.find((r) => r.label === 'checkout/refunds')?.runtime).toMatchObject({
        ms: 20 * 60_000,
        running: true,
      })
    })

    it('gives the orchestrator no runtime: it has no run of its own', () => {
      const seen = view('agent', [run('run_started', 'search/pagination', 10)])
      const usage = {
        ...spent,
        task: null,
        detail: { ...spent.detail, by: 'orchestrator' },
      } as TadeEvent
      const withOrchestrator = spendView([spent, usage], {
        window: 'window',
        by: 'agent',
        now,
        openedAt: now - 3_600_000,
        projects: ['search'],
        budgets: {},
        runs: [run('run_started', 'search/pagination', 10)],
      })
      expect(seen.rows[0]?.runtime).not.toBeNull()
      expect(withOrchestrator.rows.find((r) => r.kind === 'orchestrator')?.runtime).toBeNull()
    })

    it('adds it up by project and by model too', () => {
      const runs = [
        run('run_started', 'search/pagination', 45),
        run('run_exited', 'search/pagination', 15),
      ]
      expect(view('project', runs).rows.find((r) => r.label === 'search')?.runtime?.ms).toBe(
        30 * 60_000,
      )
      // Under the model's own name: `anthropic/claude-sonnet-5` is how the
      // route reached it, and the row is the model rather than the route.
      expect(view('model', runs).rows.find((r) => r.label === 'claude-sonnet-5')?.runtime?.ms).toBe(
        30 * 60_000,
      )
    })

    it('has run for no time when no runs were read', () => {
      expect(view('agent', []).runtime).toMatchObject({ ms: 0, runs: 0, running: false })
    })
  })
})

describe('the Search panel', () => {
  const entries: SearchEntry[] = [
    {
      id: 'open\0/r/src/app.ts\0\0',
      kind: 'file',
      label: 'src/app.ts',
      mark: '□',
      complete: 'src/app.ts',
    },
    {
      id: 'task:checkout/refunds',
      kind: 'agent',
      label: 'refunds',
      mark: '○',
      complete: '@refunds',
    },
  ]

  it('types, moves, and opens the chosen result', () => {
    let panel = panelKey(searchPanel(), undefined, 'app', { entries }).panel
    expect(panel).toMatchObject({ query: 'app', index: 0 })
    panel = panel ? panelKey(panel, 'down', '', { entries }).panel : null
    const outcome = panel ? panelKey(panel, 'enter', '\r', { entries }) : null
    expect(outcome).toMatchObject({ submit: true, choice: 'task:checkout/refunds' })
  })

  it('completes with tab', () => {
    const panel = panelKey(searchPanel('app:3'), 'tab', '\t', { entries }).panel
    expect(panel).toMatchObject({ query: 'src/app.ts:3' })
  })

  it('narrows with a scope chip, keeping the words', () => {
    const panel = panelClick(searchPanel('#ref'), 'scope:@', { entries }).panel
    expect(panel).toMatchObject({ query: '@ref' })
  })
})

describe('the file viewer', () => {
  it('opens at a line with some of what comes before it in view', () => {
    expect(filePanel('/r/a.ts', 40)).toMatchObject({ line: 40, scroll: 34, formatted: false })
    // Markdown reads formatted, unless a line was asked for.
    expect(filePanel('/r/README.md', null, true).formatted).toBe(true)
    expect(filePanel('/r/README.md', 3, true).formatted).toBe(false)
  })

  it('scrolls within the file, and not past its last screen', () => {
    const at = filePanel('/r/a.ts')
    // Twenty of fifty lines drawn: the last screen starts at the thirtieth.
    const reach = { total: 50, shown: 20 }
    expect(moved(at, 'up', reach)).toMatchObject({ scroll: 0 })
    expect(moved(at, 'pageDown', reach)).toMatchObject({ scroll: 20 })
    const end = moved(at, 'end', reach) as Panel
    expect(end).toMatchObject({ scroll: 30 })
    // So a page back from the end is a whole page, not one spent getting back to it.
    expect(moved(end, 'pageUp', reach)).toMatchObject({ scroll: 10 })
  })

  it('goes to the editor on e, enter or its button', () => {
    const at = filePanel('/r/a.ts')
    expect(panelKey(at, 'e', 'e')).toMatchObject({ submit: true, choice: 'editor' })
    expect(panelClick(at, 'editor')).toMatchObject({ submit: true, choice: 'editor' })
    expect(panelKey(at, 'escape', '\x1b').panel).toBeNull()
  })
})

describe('finding in a file, and going to a line', () => {
  const text = ['const event = 1', '', 'if (event) return', 'const other = 2', 'done(event)']
  const inputs = { text, body: 3, columns: 60 }
  const type = (panel: Panel, word: string) => {
    let out = panel
    for (const char of word) out = panelKey(out, char, char, inputs).panel as Panel
    return out as FilePanel
  }

  it('opens the find bar on ctrl+f and walks the matches, wrapping', () => {
    let panel = panelKey(filePanel('/r/a.ts'), 'ctrl+f', '\x06', inputs).panel as FilePanel
    expect(panel.asking).toEqual({ kind: 'find', query: '', index: 0 })
    panel = type(panel, 'event')
    // Typing lands on the first match and marks its line, counting from 1.
    expect(panel).toMatchObject({ line: 1, asking: { query: 'event', index: 0 } })
    panel = panelKey(panel, 'enter', '\r', inputs).panel as FilePanel
    expect(panel).toMatchObject({ line: 3, asking: { index: 1 } })
    panel = panelKey(panel, 'enter', '\r', inputs).panel as FilePanel
    expect(panel).toMatchObject({ line: 5, asking: { index: 2 }, scroll: 3 })
    // Round the end, and back the other way with the bar's own arrows.
    panel = panelKey(panel, 'enter', '\r', inputs).panel as FilePanel
    expect(panel).toMatchObject({ line: 1, asking: { index: 0 } })
    panel = panelClick(panel, 'match-previous', inputs).panel as FilePanel
    expect(panel).toMatchObject({ line: 5, asking: { index: 2 } })
  })

  it('shuts the bar on escape, and leaves the file open', () => {
    const panel = panelKey(filePanel('/r/a.ts'), 'ctrl+f', '\x06', inputs).panel as FilePanel
    const shut = panelKey(panel, 'escape', '\x1b', inputs).panel as FilePanel
    expect(shut.asking).toBeNull()
    expect(panelKey(shut, 'escape', '\x1b', inputs).panel).toBeNull()
  })

  it('goes to the line typed, and no further than the file goes', () => {
    let panel = panelKey(filePanel('/r/a.ts'), 'ctrl+g', '\x07', inputs).panel as FilePanel
    panel = type(panel, '4')
    expect(panel.asking).toEqual({ kind: 'goto', digits: '4' })
    panel = panelKey(panel, 'enter', '\r', inputs).panel as FilePanel
    expect(panel).toMatchObject({ line: 4, scroll: 2 })
    panel = type(panelKey(panel, 'ctrl+g', '\x07', inputs).panel as FilePanel, '900')
    panel = panelKey(panel, 'enter', '\r', inputs).panel as FilePanel
    expect(panel.line).toBe(5)
  })

  it('reads the source: neither of them has a formatted line to land on', () => {
    const markdown = filePanel('/r/README.md', null, true)
    expect(markdown.formatted).toBe(true)
    expect(panelKey(markdown, 'ctrl+f', '\x06', inputs).panel).toMatchObject({ formatted: false })
    expect(panelKey(markdown, 'ctrl+g', '\x07', inputs).panel).toMatchObject({ formatted: false })
  })
})

describe('typing into a file', () => {
  const text = ['const a = 1', 'const b = 2', 'done()']
  const inputs = { text, body: 3, columns: 60 }
  const clicked = (panel: Panel, line: number, cell: number) =>
    panelClick(panel, `caret:${line}:${cell}`, inputs).panel as FilePanel

  it('puts the caret where the click landed, and types there', () => {
    let panel = clicked(filePanel('/r/a.ts'), 1, 7)
    expect(panel.edit).toMatchObject({ row: 1, column: 7, dirty: false })
    panel = panelKey(panel, undefined, 'X', inputs).panel as FilePanel
    expect(panel.edit?.lines[1]).toBe('const bX = 2')
    expect(panel.edit?.dirty).toBe(true)
    // Reading keys are typed now: the file is what has the keyboard.
    panel = panelKey(panel, 'e', 'e', inputs).panel as FilePanel
    expect(panel.edit?.lines[1]).toBe('const bXe = 2')
  })

  it('saves on ctrl+s, and only when there is something to save', () => {
    const put = clicked(filePanel('/r/a.ts'), 0, 0)
    expect(panelKey(put, 'ctrl+s', '\x13', inputs)).toMatchObject({ submit: false })
    const typed = panelKey(put, undefined, 'x', inputs).panel as FilePanel
    expect(panelKey(typed, 'ctrl+s', '\x13', inputs)).toMatchObject({
      submit: true,
      choice: 'save',
    })
    expect(panelClick(typed, 'save', inputs)).toMatchObject({ submit: true, choice: 'save' })
  })

  it('asks once before throwing away what was typed, and never silently', () => {
    const typed = panelKey(clicked(filePanel('/r/a.ts'), 0, 0), undefined, 'x', inputs)
      .panel as FilePanel
    const asked = panelKey(typed, 'escape', '\x1b', inputs).panel as FilePanel
    expect(asked.said).toMatch(/ctrl\+s/)
    expect(asked.warned).toBe(true)
    expect(panelKey(asked, 'escape', '\x1b', inputs).panel).toBeNull()
    // The same for the two ways out that are clicks.
    expect(panelClick(typed, 'close', inputs).panel).toMatchObject({ warned: true })
    expect(panelClick(typed, 'editor', inputs)).toMatchObject({ submit: false })
    // And for the third: a click on the window behind it, which is a miss far
    // more often than it is a decision.
    expect(panelDismiss(typed).panel).toMatchObject({ warned: true })
    expect(panelDismiss(panelDismiss(typed).panel as FilePanel).panel).toBeNull()
    // Nothing typed, nothing to ask about.
    const put = clicked(filePanel('/r/a.ts'), 0, 0)
    expect(panelKey(put, 'escape', '\x1b', inputs).panel).toBeNull()
    expect(panelDismiss(put).panel).toBeNull()
    expect(panelDismiss(searchPanel('refunds')).panel).toBeNull()
  })

  it('takes a paste as the lines it is', () => {
    const put = clicked(filePanel('/r/a.ts'), 0, 11)
    const pasted = panelKey(put, undefined, '\x1b[200~ // one\n// two\x1b[201~', inputs)
      .panel as FilePanel
    expect(pasted.edit?.lines).toEqual(['const a = 1 // one', '// two', 'const b = 2', 'done()'])
  })

  it('is scrolled by a selection dragged past its edge, as far as its last screen', () => {
    const many = Array.from({ length: 40 }, (_, i) => `line ${i}`)
    const wide = { text: many, body: 10, columns: 60 }
    const typed = panelClick(filePanel('/r/a.ts'), 'caret:0:0', wide).panel as FilePanel
    // Ten of forty lines drawn: the last screen starts at the thirtieth.
    const reach = { total: 40, shown: 10 }
    const step = (panel: Panel, rows: number) =>
      dragFileBy({ ...initialState(), panel }, rows, reach)
    // Down, the selection reaches the foot of the view, and the caret is the click's to move.
    const down = step(typed, 25)
    expect(down).toMatchObject({ line: 34, moved: true })
    expect(down?.panel).toMatchObject({ scroll: 25, edit: { row: 0, column: 0 } })
    const end = step(down?.panel ?? typed, 25)
    expect(end).toMatchObject({ line: 39, moved: true, panel: { scroll: 30 } })
    // Nowhere further: the clock is let go of, the selection still at the last line.
    const still = step(end?.panel ?? typed, 3)
    expect(still).toMatchObject({ line: 39, moved: false, panel: { scroll: 30 } })
    // So the way back up moves the view at once, the selection at its top.
    expect(step(still?.panel ?? typed, -1)).toMatchObject({ line: 29, moved: true })
  })

  it('keeps the caret in view as it moves', () => {
    const many = Array.from({ length: 40 }, (_, i) => `line ${i}`)
    const wide = { text: many, body: 5, columns: 60 }
    let panel = panelClick(filePanel('/r/a.ts'), 'caret:0:0', wide).panel as FilePanel
    for (let i = 0; i < 6; i++) panel = panelKey(panel, 'down', '', wide).panel as FilePanel
    expect(panel.edit?.row).toBe(6)
    expect(panel.scroll).toBe(4)
  })

  it('is copied only where there is something to copy', () => {
    const put = clicked(filePanel('/r/a.ts'), 0, 0)
    expect(panelKey(put, 'ctrl+shift+c', '', inputs)).toMatchObject({ submit: false })
    const some = panelKey(put, 'shift+right', '', inputs).panel as FilePanel
    // However the terminal ordered the modifiers: the ones that speak the
    // Kitty protocol report this one as `shift+ctrl+c`.
    for (const key of ['ctrl+shift+c', 'shift+ctrl+c', 'super+c']) {
      expect(panelKey(some, key, '', inputs)).toMatchObject({
        submit: true,
        choice: 'copy-selection',
      })
    }
  })

  it('saved, comes from the file again', () => {
    const typed = panelKey(clicked(filePanel('/r/a.ts'), 0, 5), undefined, '!', inputs)
      .panel as FilePanel
    const saved = savedFile(typed, ['const!a = 1', 'const b = 2', 'done()'], 'Saved a.ts.')
    expect(saved.edit).toMatchObject({ dirty: false, row: 0, column: 6 })
    expect(saved.edit?.from).toEqual([0, 1, 2])
    expect(saved.said).toBe('Saved a.ts.')
  })
})

describe('selecting in a file', () => {
  const text = ['const a = 1', 'const b = 2', '', 'done()']
  const inputs = { text, body: 4, columns: 60 }
  const at = (panel: Panel, line: number, cell: number, how = 'put') =>
    panelClick(panel, `caret:${line}:${cell}:${how}`, inputs).panel as FilePanel
  const press = (panel: Panel, key: string) => panelKey(panel, key, '', inputs).panel as FilePanel
  const chosen = (panel: FilePanel) => {
    const span = fileSelection(panel)
    return span ? textOf(panel.edit?.lines ?? [], span) : null
  }

  it('reaches further with shift and an arrow, over as many lines as it is held for', () => {
    let panel = at(filePanel('/r/a.ts'), 0, 6)
    expect(chosen(panel)).toBeNull()
    panel = press(panel, 'shift+down')
    expect(chosen(panel)).toBe('a = 1\nconst ')
    panel = press(panel, 'shift+down')
    expect(chosen(panel)).toBe('a = 1\nconst b = 2\n')
    panel = press(panel, 'shift+end')
    expect(chosen(panel)).toBe('a = 1\nconst b = 2\n')
    expect(panel.edit).toMatchObject({ row: 2, column: 0 })
  })

  it('reads the same when it ends above where it began', () => {
    const down = press(at(filePanel('/r/a.ts'), 0, 6), 'shift+down')
    const up = press(at(filePanel('/r/a.ts'), 1, 6), 'shift+up')
    expect(chosen(up)).toBe('a = 1\nconst ')
    expect(chosen(up)).toBe(chosen(down))
    // The caret is at the end it was sent towards, either way.
    expect(up.edit).toMatchObject({ row: 0, column: 6 })
    expect(down.edit).toMatchObject({ row: 1, column: 6 })
  })

  it('crosses a word with shift and ctrl, and a page with shift and a page key', () => {
    const word = press(at(filePanel('/r/a.ts'), 0, 0), 'shift+ctrl+right')
    expect(chosen(word)).toBe('const')
    const page = press(at(filePanel('/r/a.ts'), 0, 0), 'shift+pageDown')
    expect(page.edit?.row).toBe(3)
    expect(chosen(page)).toBe('const a = 1\nconst b = 2\n\n')
  })

  it('takes everything on ctrl+a, and lets go on a move without shift', () => {
    const all = press(at(filePanel('/r/a.ts'), 0, 0), 'ctrl+a')
    expect(chosen(all)).toBe(text.join('\n'))
    // Plain left collapses to the near end of it rather than stepping on.
    const near = press(all, 'left')
    expect(chosen(near)).toBeNull()
    expect(near.edit).toMatchObject({ row: 0, column: 0 })
    expect(chosen(press(press(all, 'shift+left'), 'down'))).toBeNull()
  })

  it('is what a second and a third press take, and shift reaches on from it', () => {
    const word = at(filePanel('/r/a.ts'), 0, 6, 'word')
    expect(chosen(word)).toBe('a')
    const line = at(filePanel('/r/a.ts'), 1, 3, 'line')
    expect(chosen(line)).toBe('const b = 2')
    // Shift after a double click reaches on from where the word started.
    const on = press(press(word, 'shift+down'), 'shift+end')
    expect(chosen(on)).toBe('a = 1\nconst b = 2')
  })

  it('is dragged over the lines the pointer crossed, and shift+click reaches there', () => {
    let panel = at(filePanel('/r/a.ts'), 0, 6)
    panel = at(panel, 1, 5, 'drag')
    expect(chosen(panel)).toBe('a = 1\nconst')
    panel = at(panel, 3, 4, 'drag')
    expect(chosen(panel)).toBe('a = 1\nconst b = 2\n\ndone')
    // Back above where it started: the same two ends, the other way round.
    panel = at(panel, 0, 0, 'drag')
    expect(chosen(panel)).toBe('const ')
    expect(chosen(at(at(filePanel('/r/a.ts'), 0, 6), 3, 4, 'extend'))).toBe(
      'a = 1\nconst b = 2\n\ndone',
    )
  })

  it('is what typing replaces, and what backspace and delete take', () => {
    const start = at(at(filePanel('/r/a.ts'), 0, 6), 1, 5, 'drag')
    const typed = panelKey(start, undefined, 'X', inputs).panel as FilePanel
    expect(typed.edit?.lines).toEqual(['const X b = 2', '', 'done()'])
    expect(typed.anchor).toBeNull()
    for (const key of ['backspace', 'delete']) {
      const gone = press(start, key)
      expect(gone.edit?.lines).toEqual(['const  b = 2', '', 'done()'])
      expect(gone.edit).toMatchObject({ row: 0, column: 6 })
      expect(gone.anchor).toBeNull()
    }
    // A paste replaces it the same way, lines and all.
    const pasted = panelKey(start, undefined, '\x1b[200~one\ntwo\x1b[201~', inputs)
      .panel as FilePanel
    expect(pasted.edit?.lines).toEqual(['const one', 'two b = 2', '', 'done()'])
  })

  it('is let go of when the caret is sent somewhere else', () => {
    const some = press(at(filePanel('/r/a.ts'), 0, 6), 'shift+down')
    expect(chosen(some)).not.toBeNull()
    let bar = panelKey(some, 'ctrl+g', '\x07', inputs).panel as Panel
    bar = panelKey(bar, '4', '4', inputs).panel as Panel
    const went = panelKey(bar, 'enter', '\r', inputs).panel as FilePanel
    expect(went.edit).toMatchObject({ row: 3, column: 0 })
    expect(chosen(went)).toBeNull()
  })

  it('counts tabs and wide characters as the cells they are drawn in', () => {
    const wide = ['\tこんにちは x', 'done()']
    const cells = { text: wide, body: 4, columns: 60 }
    // The tab is two cells, then five wide characters at two each.
    const put = panelClick(filePanel('/r/a.ts'), 'caret:0:2:put', cells).panel as FilePanel
    const to = panelClick(put, 'caret:0:12:drag', cells).panel as FilePanel
    const span = fileSelection(to)
    expect(span && textOf(to.edit?.lines ?? [], span)).toBe('こんにちは')
  })
})

describe('menus beside the agents', () => {
  it('offer a file what can be done with it, and say why not', () => {
    const items = fileMenuItems({
      folder: false,
      open: false,
      changed: false,
      agent: false,
      platform: 'darwin',
    })
    expect(items.map((item) => item.id)).toEqual([
      'open',
      'editor',
      'changes',
      'ask',
      'copy-path',
      'copy-relative',
      'reveal',
    ])
    expect(items.find((item) => item.id === 'changes')?.off).toBe('unchanged')
    expect(items.find((item) => item.id === 'reveal')?.label).toBe('Reveal in Finder')
  })

  it('offer an HTML file as its page and as its source, each said', () => {
    const on = { folder: false, open: false, changed: false, agent: false, platform: 'darwin' }
    const items = fileMenuItems({ ...on, page: true })
    expect(items.slice(0, 2).map((item) => [item.id, item.label])).toEqual([
      ['page', 'Open the page'],
      ['open', 'View source'],
    ])
  })

  it('offer a folder a search inside it', () => {
    const items = fileMenuItems({
      folder: true,
      open: true,
      changed: false,
      agent: true,
      platform: 'linux',
    })
    expect(items[0]?.label).toBe('Collapse')
    expect(items.some((item) => item.id === 'search')).toBe(true)
  })

  it('only discard what is not committed', () => {
    expect(
      changeMenuItems({ uncommitted: false, agent: true }).find((i) => i.id === 'discard')?.off,
    ).toBe('committed')
  })

  it('says why a patch has nothing to step through rather than offering a dead item', () => {
    // Showing the changes never needs a task — they are measured from the
    // checkout, which is there agent or no agent — so that is what a click does
    // and it is never off. Reading one as a patch steps through a task's whole
    // set of changed files, and a row with no task behind it has no set.
    // Unsaid is on, so a caller that never knew about this keeps what it had.
    const off = (id: string, diffable?: boolean) =>
      changeMenuItems({ uncommitted: true, agent: false, ...{ diffable } }).find((i) => i.id === id)
        ?.off
    expect(off('patch', false)).toBe('no agent')
    expect(off('patch', true)).toBeUndefined()
    expect(off('patch')).toBeUndefined()
    expect(off('diff', false)).toBeUndefined()
  })

  it("renames an agent's branch, and only copies a project's", () => {
    expect(branchMenuItems({ agent: false, name: 'main' }).map((i) => i.id)).toEqual([
      'copy',
      'copy-path',
    ])
    const agent = branchMenuItems({ agent: true, name: '' })
    expect(agent.map((i) => i.id)).toEqual(['rename', 'copy', 'changes', 'copy-path'])
    expect(agent[0]?.label).toBe('Name the branch now…')
  })
})

describe('a note', () => {
  it('is typed word for word, turned to everything with tab, and saved on enter', () => {
    let panel = panelKey(
      promptPanel('note', 'New note', 'NOTE'),
      undefined,
      'Staging Key rotates',
    ).panel
    expect(panel).toMatchObject({ text: 'Staging Key rotates' })
    panel = panel ? panelKey(panel, 'tab', '\t').panel : null
    expect(panel).toMatchObject({ everywhere: true })
    const saved = panel ? panelKey(panel, 'enter', '\r') : null
    expect(saved).toMatchObject({ submit: true, choice: 'save', panel: { busy: true } })
  })

  it('refuses to save nothing', () => {
    const outcome = panelKey(promptPanel('note', 'New note', 'NOTE'), 'enter', '\r')
    expect(outcome.submit).toBe(false)
    expect(outcome.panel).toMatchObject({ error: 'Write the note first.' })
  })

  it('opens on its own page: its words, what it is about, and who said it when', () => {
    const panel = notePanel(
      {
        at: '2026-09-03T09:00:00.000Z',
        summary: 'Refunds via the ledger',
        scope: 'checkout/refunds',
        by: 'orchestrator',
      },
      'refunds go through the ledger service',
    )
    // The words are the field, so reading it and changing it are one page.
    expect(panel).toMatchObject({
      purpose: 'edit-note',
      title: 'Note',
      text: 'refunds go through the ledger service',
    })
    expect(noteFacts(panel.note!, 'Thu 3 Sep 09:00')).toEqual({
      about: 'About checkout/refunds',
      said: 'Said by the orchestrator · Thu 3 Sep 09:00',
    })
  })

  it('says a note is about everything where it is, and that you said it yourself', () => {
    const facts = noteFacts(
      { at: '2026-09-04T09:00:00.000Z', summary: null, scope: null, by: 'voice' },
      'Fri 4 Sep 09:00',
    )
    expect(facts.about).toBe('About everything')
    expect(facts.said).toBe('Said by you · Fri 4 Sep 09:00')
    // A note from before anybody recorded where one came from claims nothing.
    expect(noteFacts({ at: 'x', summary: null, scope: null, by: 'unknown' }, 'then').said).toBe(
      'Said by somebody · then',
    )
    // One taken on another of their machines says which, here where it is asked about.
    const far = { at: 'x', summary: null, scope: null, by: 'cli', from: 'vps' }
    expect(noteFacts(far, 'then').said).toBe('Said by you on vps · then')
  })

  it('is given the headline it is read by from its own page, and nowhere else', () => {
    const known = {
      at: '2026-09-01T09:00:00.000Z',
      summary: null,
      scope: 'checkout',
      by: 'window',
    }
    const page = notePanel(known, 'the staging key rotates on the 1st')
    expect(panelClick(page, 'headline')).toMatchObject({ submit: true, choice: 'headline' })

    const asking = noteHeadlinePanel(known, 'the staging key rotates on the 1st')
    expect(asking).toMatchObject({ purpose: 'note-headline', text: '' })
    // It names the note it is about, so saving it changes that one and no other.
    expect(asking.target).toBe('2026-09-01T09:00:00.000Z\u0000the staging key rotates on the 1st')
    // A headline that says nothing is not a headline.
    expect(panelKey(asking, 'enter', '\r')).toMatchObject({
      submit: false,
      panel: { error: 'Write the headline first.' },
    })
  })

  it('copies and forgets from its own page, as its menu does', () => {
    const panel = notePanel(
      { at: '2026-09-03T09:00:00.000Z', summary: null, scope: 'checkout', by: 'window' },
      'we pin major versions',
    )
    expect(panelClick(panel, 'copy')).toMatchObject({ submit: true, choice: 'copy' })
    expect(panelClick(panel, 'forget')).toMatchObject({ submit: true, choice: 'forget' })
    // Nothing else grows those buttons: a branch name is not a note.
    expect(
      panelClick(promptPanel('rename-branch', 'Rename branch', 'NAME'), 'forget'),
    ).toMatchObject({
      submit: false,
    })
  })

  it('turns a space in a branch name into a dash', () => {
    const panel = panelKey(
      promptPanel('rename-branch', 'Rename branch', 'NAME'),
      undefined,
      'fix refunds',
    ).panel
    expect(panel).toMatchObject({ text: 'fix-refunds' })
  })
})

describe('finding in a terminal', () => {
  it('narrows as you type, goes older with enter or up and newer with down, wrapping', () => {
    let panel = panelKey(findPanel('app/terminals/1'), undefined, 'Error', { found: 3 }).panel
    expect(panel).toMatchObject({ query: 'Error', index: 0 })
    panel = panel ? panelKey(panel, 'enter', '\r', { found: 3 }).panel : null
    panel = panel ? panelKey(panel, 'up', '', { found: 3 }).panel : null
    expect(panel).toMatchObject({ index: 2 })
    panel = panel ? panelKey(panel, 'up', '', { found: 3 }).panel : null
    expect(panel).toMatchObject({ index: 0 })
    panel = panel ? panelKey(panel, 'down', '', { found: 3 }).panel : null
    expect(panel).toMatchObject({ index: 2 })
    expect(panel ? panelKey(panel, 'escape', '\x1b').panel : 'open').toBeNull()
  })

  it('offers a terminal what can be done with it, closing last', () => {
    expect(terminalMenuItems().map((item) => item.id)).toEqual([
      'run',
      'find',
      'rename',
      'clear',
      'split-beside',
      'split-below',
      'close',
    ])
    // Split, it offers to go back to one instead.
    expect(terminalMenuItems(true).map((item) => item.id)).toEqual([
      'run',
      'find',
      'rename',
      'clear',
      'unsplit',
      'close',
    ])
    // Every level, least to most, the one it is at marked.
    expect(thinkingMenuItems('high').map((item) => item.label.trim())).toEqual([
      'off',
      'minimal',
      'low',
      'medium',
      '● high',
      'xhigh',
      'max',
    ])
    // Only the levels its harness can be told, least to most.
    expect(
      thinkingMenuItems('high', ['low', 'high', 'max']).map((item) => item.label.trim()),
    ).toEqual(['low', '● high', 'max'])
    expect(laneMenuItems(false).map((item) => item.id)).toEqual([
      'rename',
      'split-beside',
      'split-below',
      'close',
    ])
  })
})

describe('the Extensions panel', () => {
  const views: ExtensionView[] = [
    {
      name: 'deps',
      title: 'Dependencies',
      description: 'Finds what a project depends on that is out of date.',
      workflow: ['Looking before you touch anything.'],
      source: 'built-in',
      state: 'ready',
      problem: null,
      tools: [
        { name: 'deps_check', summary: "Check a project's dependencies", for: ['orchestrator'] },
      ],
      actions: [{ id: 'check', title: 'Check dependencies' }],
      options: [],
      unknownSettings: [],
      configurable: true,
      folder: null,
      watches: [],
    },
    {
      name: 'sentry',
      title: 'Sentry',
      description: 'Reads the errors your projects send to Sentry.',
      workflow: ['Turning an error into work.'],
      source: 'built-in',
      state: 'needs setup',
      problem: 'which organization?',
      tools: [],
      actions: [{ id: 'new', title: 'New issues' }],
      options: [
        { key: 'token', label: 'API key', value: '', have: '$SENTRY_AUTH_TOKEN', secret: true },
      ],
      unknownSettings: [],
      configurable: true,
      folder: null,
      // Offered while it still needs setting up: turned on, it waits, and says why.
      watches: [
        {
          id: 'new-errors',
          title: 'New Sentry errors',
          means: 'Starts an agent on each new issue.',
          every: '1h',
          project: 'shop',
          on: null,
          paused: false,
        },
        {
          id: 'regressions',
          title: 'Regressions',
          means: 'Starts an agent on each issue that came back.',
          every: '1h',
          project: 'shop',
          on: 'regressions',
          paused: false,
        },
      ],
    },
  ]
  const written = [{ name: 'notes', why: 'x', path: '/p/notes.ts', on: false }]
  const harness = [{ name: 'plan-mode', where: '~/.pi/agent/extensions' }]
  const inputs = { extensions: views, written, harnessExtensions: harness }

  it('lists every extension, then what Tade wrote and what the harness loads itself', () => {
    expect(extensionEntries(views, written, harness).map((entry) => entry.id)).toEqual([
      'deps',
      'sentry',
      WRITTEN,
      HARNESS,
    ])
    // What wants somebody is marked, so a list of twelve says where to look.
    expect(extensionEntries(views, written, harness).map((entry) => entry.wants)).toEqual([
      false,
      true,
      false,
      false,
    ])
  })

  it('narrows the list by anything the page would say, not only the name', () => {
    const matching = (search: string) =>
      extensionEntries(views, written, harness, search).map((entry) => entry.id)
    expect(matching('sentry')).toEqual(['sentry'])
    // The word is in a tool's name, and in nothing else.
    expect(matching('deps_check')).toEqual(['deps'])
    // And in what it is for, which is how somebody who forgot the name finds it.
    expect(matching('error into work')).toEqual(['sentry'])
    expect(matching('every word must match sentry')).toEqual([])
  })

  it('has only the controls of the one you are on, in the order the keyboard walks them', () => {
    expect(extensionControls('sentry', views, written)).toEqual([
      'setup:sentry',
      'toggle:sentry',
      'watch:sentry:new-errors',
      // One that is on has two: the schedule it made, and the button that
      // turns it off again — which is the half `Watch tade` never offered.
      'watching:regressions',
      'watch:sentry:regressions',
    ])
    // Turning it off is last: enter into the right-hand side lands on the
    // first control, and that must never be the switch.
    expect(extensionControls('deps', views, written)).toEqual([
      'setup:deps',
      'action:deps:check',
      'toggle:deps',
    ])
    expect(extensionControls(WRITTEN, views, written)).toEqual(['read:notes', 'toggle:notes'])
    // Tade only lists what pi loads: there is nothing here to press.
    expect(extensionControls(HARNESS, views, written)).toEqual([])
  })

  it('walks the list with the arrows and the right-hand side with tab, and presses with enter', () => {
    let panel = extensionsPanel('deps')
    panel = panelKey(panel, 'down', '', inputs).panel as typeof panel
    expect(panel.chosen).toBe('sentry')
    panel = panelKey(panel, 'tab', '\t', inputs).panel as typeof panel
    expect(panel.focus).toBe('body')
    expect(panelKey(panel, 'enter', '\r', inputs)).toMatchObject({
      submit: true,
      choice: 'setup:sentry',
    })
    // And back out of it to the list, which is where the arrows work again.
    expect((panelKey(panel, 'left', '', inputs).panel as typeof panel).focus).toBe('list')
  })

  it('types into the search, and shows the first thing that matches', () => {
    let panel = extensionsPanel('deps')
    panel = panelClick(panel, 'search', inputs).panel as typeof panel
    expect(panel.focus).toBe('search')
    for (const letter of 'sent')
      panel = panelKey(panel, undefined, letter, inputs).panel as typeof panel
    expect(panel.search).toBe('sent')
    // What was chosen is not in the list any more, so the first match is.
    expect(panel.chosen).toBeNull()
    expect(chosenEntry(panel, extensionEntries(views, written, harness, panel.search))?.id).toBe(
      'sentry',
    )
    // Escape in the field clears it rather than closing the panel.
    panel = panelKey(panel, 'escape', '', inputs).panel as typeof panel
    expect(panel).toMatchObject({ search: '', focus: 'list' })
    expect(panelKey(panel, 'escape', '', inputs).panel).toBeNull()
  })

  it('brings the list back to what the keyboard chose, and leaves where you scrolled it alone', () => {
    // Somebody scrolled the list away from what is chosen: it stays where they
    // put it, because they are reading it. What the clamp itself does is
    // `startOf`, in `panel-frame.test.ts`; this is the panel asking it.
    //
    // Walking down past the last row in view brings the list with it, to the
    // *first* line of the row it is on: a row of the list is two lines, and
    // half a row in view is half a name.
    let panel = { ...extensionsPanel('deps'), listScroll: 0 }
    panel = panelKey(panel, 'down', '', { ...inputs, listRoom: 1 }).panel as typeof panel
    expect(panel).toMatchObject({ chosen: 'sentry', listScroll: 2 })
    panel = panelKey(panel, 'up', '', { ...inputs, listRoom: 1 }).panel as typeof panel
    expect(panel).toMatchObject({ chosen: 'deps', listScroll: 0 })
  })

  it('scrolls the right-hand side as far as it has, and stops following the buttons', () => {
    let panel = { ...extensionsPanel('sentry'), focus: 'body' as const }
    panel = panelKey(panel, 'down', '', { ...inputs, scrollable: 4 }).panel as typeof panel
    expect(panel).toMatchObject({ scroll: 1, following: false })
    panel = panelKey(panel, 'end', '', { ...inputs, scrollable: 4 }).panel as typeof panel
    expect(panel.scroll).toBe(4)
    // Never past what there is to read.
    panel = panelKey(panel, 'pageDown', '', { ...inputs, scrollable: 4 }).panel as typeof panel
    expect(panel.scroll).toBe(4)
    // Tab is for the buttons, and puts the page back to wherever they are.
    panel = panelKey(panel, 'tab', '\t', { ...inputs, scrollable: 4 }).panel as typeof panel
    expect(panel.following).toBe(true)
  })

  it('clicks a name in the list, and a control on the right', () => {
    const picked = panelClick(extensionsPanel('deps'), 'pick:sentry', inputs).panel as {
      chosen: string
    }
    expect(picked.chosen).toBe('sentry')
    expect(panelClick(extensionsPanel(WRITTEN), 'toggle:notes', inputs)).toMatchObject({
      submit: true,
      choice: 'toggle:notes',
    })
    // A control of an extension you are not on is not there to be pressed.
    expect(panelClick(extensionsPanel('deps'), 'toggle:notes', inputs)).toMatchObject({
      submit: false,
    })
  })

  it('says what a tool does in a line, from what its model is told', () => {
    expect(
      toolSummary(
        'Grep that reads: give it a question in plain words and it says which lines answer it. Use it over text.',
      ),
    ).toBe('Grep that reads')
    expect(toolSummary('Judge anything against questions you write')).toBe(
      'Judge anything against questions you write',
    )
  })

  it('offers a watch only where there is a project to watch, and says which way it goes', () => {
    const watch = views[1]!.watches[0]!
    expect(watchControls('sentry', watch)).toEqual(['watch:sentry:new-errors'])
    expect(watchControls('sentry', { ...watch, project: null })).toEqual([])
    // On, there are two: the schedule it made, and the button that turns it off.
    expect(watchControls('sentry', { ...watch, on: 'new-sentry-errors' })).toEqual([
      'watching:new-sentry-errors',
      'watch:sentry:new-errors',
    ])
  })
})

describe("an extension's view", () => {
  it('scrolls as far as its last screen, and closes', () => {
    // Three of fourteen lines drawn: the last screen starts at the eleventh.
    const reach = { total: 14, shown: 3 }
    let panel = extensionViewPanel('resources')
    panel = moved(panel, 'pageDown', reach) as typeof panel
    expect(panel.scroll).toBe(10)
    panel = moved(panel, 'pageDown', reach) as typeof panel
    expect(panel.scroll).toBe(11)
    panel = moved(panel, 'home', reach) as typeof panel
    expect(panel.scroll).toBe(0)
    expect((moved(panel, 'end', reach) as typeof panel).scroll).toBe(11)
    expect(panelKey(panel, 'escape', '', {}).panel).toBeNull()
    expect(panelClick(panel, 'close', {}).panel).toBeNull()
  })

  // What a page offers is the extension's own declaration, so the keys that move
  // between tabs and windows do nothing at all on a page that offers neither —
  // rather than something invisible, which is how a key comes to feel broken.
  const tabs = [
    { id: 'overview', title: 'Overview' },
    { id: 'findings', title: 'Findings' },
    { id: 'looks', title: 'Looks' },
  ]
  const offering = { viewTabs: tabs, viewWindowed: true }

  it('opens on today, on the tab it is given, and starts at the top', () => {
    const panel = extensionViewPanel('jev', 'findings')
    expect(panel).toMatchObject({ tab: 'findings', window: 'today', scroll: 0 })
    expect(extensionViewPanel('resources')).toMatchObject({ tab: '', window: 'today' })
  })

  it('moves through the tabs with tab, and through the windows with the arrows', () => {
    let panel = extensionViewPanel('jev', 'overview')
    panel = panelKey(panel, 'tab', '', offering).panel as typeof panel
    expect(panel.tab).toBe('findings')
    panel = panelKey(panel, 'shift+tab', '', offering).panel as typeof panel
    expect(panel.tab).toBe('overview')
    // Wrapping, like the Spend panel's, so neither end is a dead key.
    panel = panelKey(panel, 'shift+tab', '', offering).panel as typeof panel
    expect(panel.tab).toBe('looks')
    panel = panelKey(panel, 'right', '', offering).panel as typeof panel
    expect(panel.window).toBe('window')
    panel = panelKey(panel, 'left', '', offering).panel as typeof panel
    expect(panel.window).toBe('today')
  })

  it('goes back to the top on a different tab or a different window', () => {
    let panel = extensionViewPanel('jev', 'overview')
    panel = moved(panel, 'pageDown', { total: 40, shown: 10 }, offering) as typeof panel
    expect(panel.scroll).toBe(10)
    expect((panelKey(panel, 'tab', '', offering).panel as typeof panel).scroll).toBe(0)
    expect((panelKey(panel, 'right', '', offering).panel as typeof panel).scroll).toBe(0)
    expect((panelClick(panel, 'tab:looks', offering).panel as typeof panel).tab).toBe('looks')
    expect((panelClick(panel, 'window:week', offering).panel as typeof panel).window).toBe('week')
  })

  it('leaves a page that offers neither exactly as it was', () => {
    const panel = extensionViewPanel('resources')
    expect(panelKey(panel, 'tab', '', {}).panel).toEqual(panel)
    expect(panelKey(panel, 'right', '', {}).panel).toEqual(panel)
    expect(panelClick(panel, 'window:week', {}).panel).toEqual(panel)
  })
})

describe('setting an extension up', () => {
  const fields: SetupFieldView[] = [
    {
      key: 'org',
      label: 'Organization',
      help: '',
      placeholder: '',
      kind: 'text',
      choices: ['acme', 'globex'],
    },
    { key: 'brief', label: 'In the brief', help: '', placeholder: '', kind: 'flag', choices: [] },
  ]

  it('types into a field, picks what it offers, turns a flag round, and saves', () => {
    let panel = extensionSetupPanel('sentry', [
      { key: 'org', value: '' },
      { key: 'brief', value: '' },
    ])
    expect(setupControls(fields)).toEqual([
      'field:org',
      'pick:org:acme',
      'pick:org:globex',
      'field:brief',
      'save',
      'cancel',
    ])
    for (const char of 'ac')
      panel = panelKey(panel, undefined, char, { setupFields: fields }).panel as typeof panel
    expect(panel.values.org).toBe('ac')
    panel = panelClick(panel, 'pick:org:globex', { setupFields: fields }).panel as typeof panel
    expect(panel.values.org).toBe('globex')
    panel = panelClick(panel, 'field:brief', { setupFields: fields }).panel as typeof panel
    expect(panel.values.brief).toBe('on')
    panel = panelKey(panel, 'space', ' ', { setupFields: fields }).panel as typeof panel
    expect(panel.values.brief).toBe('off')
    expect(panelClick(panel, 'save', { setupFields: fields })).toMatchObject({
      submit: true,
      choice: 'save',
    })
  })

  // A map is names each with values: which Sentry projects each Tade project
  // reports to. It was one line of `a=b+c, d=e` that nobody could guess the
  // shape of, so it is a row per name now, the open projects offered.
  it('fills a map in a row per project, adds the ones offered, and takes one out', () => {
    const map: SetupFieldView[] = [
      {
        key: 'projects',
        label: 'Projects',
        help: '',
        placeholder: 'its Sentry projects',
        kind: 'map',
        choices: ['vrolta-platform', 'vrolta-web'],
        several: true,
      },
    ]
    const at = { setupFields: map }
    let panel = extensionSetupPanel('sentry', [{ key: 'projects', value: '' }], { projects: [] })
    // Nothing filled in yet: a row to add for each open project, and one to type.
    expect(setupControls(map, panel.maps)).toEqual([
      'map:projects:add:vrolta-platform',
      'map:projects:add:vrolta-web',
      'map:projects:add',
      'save',
      'cancel',
    ])
    // Adding one puts the keyboard on what goes beside it, so typing fills it in.
    panel = panelClick(panel, 'map:projects:add:vrolta-platform', at).panel as typeof panel
    for (const char of 'vrolta-platform vrolta-staff')
      panel = panelKey(panel, char === ' ' ? 'space' : undefined, char, at).panel as typeof panel
    expect(panel.maps.projects).toEqual([
      { key: 'vrolta-platform', value: 'vrolta-platform vrolta-staff' },
    ])
    // The project that has its row is no longer offered; the other still is.
    expect(setupControls(map, panel.maps)).toEqual([
      'map:projects:0:key',
      'map:projects:0:value',
      'map:projects:0:remove',
      'map:projects:add:vrolta-web',
      'map:projects:add',
      'save',
      'cancel',
    ])
    // Space on a box types; on a button it presses.
    expect(setupControls(map, panel.maps)[panel.index]).toBe('map:projects:0:value')
    // A row by hand waits for its name.
    panel = panelClick(panel, 'map:projects:add', at).panel as typeof panel
    expect(setupControls(map, panel.maps)[panel.index]).toBe('map:projects:1:key')
    for (const char of 'tad') panel = panelKey(panel, undefined, char, at).panel as typeof panel
    panel = panelKey(panel, 'backspace', '\x7f', at).panel as typeof panel
    expect(panel.maps.projects?.[1]).toEqual({ key: 'ta', value: '' })
    // Taken out, and the keyboard on the `×` of the row now there, if any.
    panel = panelClick(panel, 'map:projects:1:remove', at).panel as typeof panel
    expect(panel.maps.projects).toEqual([
      { key: 'vrolta-platform', value: 'vrolta-platform vrolta-staff' },
    ])
    expect(setupControls(map, panel.maps)[panel.index]).toBe('map:projects:0:remove')
    panel = panelKey(panel, 'space', ' ', at).panel as typeof panel
    expect(panel.maps.projects).toEqual([])
    expect(setupControls(map, panel.maps)[panel.index]).toBe('map:projects:add')
  })
})

describe('closing every agent that has finished', () => {
  const panel = closeDonePanel(['app/shipped', 'app/reviewed'])

  it('starts on the answer that loses nothing, and asks before it closes any', () => {
    expect(panel.tasks).toEqual(['app/shipped', 'app/reviewed'])
    expect(panel.field).toBe('keep')
    // Enter where it starts keeps them; escape is the same answer.
    expect(panelKey(panel, 'enter', '')).toMatchObject({ submit: false, panel: null })
    expect(panelKey(panel, 'escape', '').panel).toBeNull()
  })

  it('closes them once you have said so, by key or by click', () => {
    const chosen = panelKey(panel, 'tab', '').panel as typeof panel
    expect(chosen.field).toBe('remove')
    expect(panelKey(chosen, 'enter', '')).toMatchObject({ submit: true })
    expect(panelClick(panel, 'keep', {})).toMatchObject({ submit: false, panel: null })
    const pressed = panelClick(panel, 'remove', {})
    expect(pressed.submit).toBe(true)
    // Busy while it runs, so the question cannot be answered twice.
    expect(pressed.panel).toMatchObject({ kind: 'close-done', busy: true })
    expect(panelKey(pressed.panel as typeof panel, 'enter', '')).toMatchObject({ submit: false })
  })
})

describe('the Reload panel', () => {
  it('toggles between cancel and reload with tab, and submits on enter', () => {
    const panel: { kind: 'reload'; field: 'cancel' | 'reload'; busy: false } = {
      kind: 'reload',
      field: 'cancel',
      busy: false,
    }
    const toggled = panelKey(panel, 'tab', '').panel as typeof panel
    expect(toggled.field).toBe('reload')
    expect(panelKey(toggled, 'tab', '').panel).toMatchObject({ field: 'cancel' })
    expect(panelKey(panel, 'escape', '').panel).toBeNull()
    expect(panelKey(toggled, 'enter', '')).toMatchObject({ submit: true, choice: 'reload' })
    expect(panelKey(panel, 'enter', '')).toMatchObject({ submit: false })
  })

  it('submits or closes by click', () => {
    const panel: { kind: 'reload'; field: 'cancel' | 'reload'; busy: false } = {
      kind: 'reload',
      field: 'cancel',
      busy: false,
    }
    expect(panelClick(panel, 'cancel', {})).toMatchObject({ submit: false, panel: null })
    expect(panelClick(panel, 'reload', {})).toMatchObject({ submit: true, choice: 'reload' })
  })
})

describe('what a model costs', () => {
  it('is said per million tokens the way a person reads a price', () => {
    expect([5, 0.95, 12.5, 0.016, 150, 0].map(perMillion)).toEqual([
      '$5',
      '$0.95',
      '$12.50',
      '$0.016',
      '$150',
      '$0',
    ])
  })

  it('is in, out and read back from the cache — or free, or whatever a router picks', () => {
    const model = (id: string, input: number, output: number, cacheRead: number) => ({
      id,
      provider: 'openrouter',
      name: id,
      price: { input, output, cacheRead, cacheWrite: 0 },
    })
    expect(priceCells(model('openrouter/moonshotai/kimi-k2.6', 0.95, 4, 0.16))).toEqual([
      '$0.95',
      '$4',
      '$0.16',
    ])
    expect(priceSaid(model('openrouter/moonshotai/kimi-k2.6', 0.95, 4, 0.16))).toBe(
      '$0.95 in · $4 out · $0.16 cached',
    )
    expect(priceCells(model('openrouter/google/gemma-4-31b-it:free', 0, 0, 0))[0]).toBe('free')
    expect(priceCells(model('openrouter/openrouter/free', 0, 0, 0))[0]).toBe('free')
    expect(priceCells(model('openrouter/auto', 0, 0, 0))[0]).toBe('varies')
    // Not in the catalog: nothing is said rather than a guess.
    expect(priceSaid({ id: 'x/y', provider: 'x', name: 'y' })).toBeNull()
  })
})

describe("an agent's menu, as its harness offers it", () => {
  const running = { lane: 'app/t/agent', state: 'working' }
  const caps = (model: 'live' | 'restart' | 'none') => ({
    model,
    thinking: 'live' as const,
    rename: 'live' as const,
    thinkingLevels: ['low' as const, 'high' as const],
    why: { model: 'Claude Code takes a model only when it starts' },
  })
  const modelItem = (offers: ReturnType<typeof agentOffers> | null) =>
    menuItems(running, 0, offers).find((item) => item.id === 'model')

  it('keeps an item its harness cannot do, off, saying where', () => {
    expect(modelItem(agentOffers('claude-code', caps('none') as never))).toMatchObject({
      off: 'not in claude-code',
    })
  })

  it('says in a word that changing it starts the agent again', () => {
    expect(modelItem(agentOffers('claude-code', caps('restart') as never))).toMatchObject({
      note: 'restarts it',
    })
    expect(modelItem(agentOffers('pi', caps('live') as never))?.off).toBeUndefined()
    expect(modelItem(null)?.off).toBeUndefined()
  })

  it('offers a fresh start always, and a raised call cap only where a cap holds it', () => {
    const item = (id: string, task: Parameters<typeof menuItems>[0]) =>
      menuItems(task, 0).find((one) => one.id === id)
    expect(item('fresh', running)).toEqual({ id: 'fresh', label: 'Start fresh' })
    expect(item('fresh', { lane: null, state: 'failed' })?.off).toBeUndefined()
    expect(item('calls', running)).toMatchObject({ label: 'Raise call cap', off: 'no cap here' })
    expect(item('calls', { ...running, capped: true })?.off).toBeUndefined()
  })

  it('offers to resume one that stopped before it finished, and to start any other', () => {
    const start = (task: Parameters<typeof menuItems>[0]) =>
      menuItems(task, 0).find((item) => item.id === 'start')
    expect(start({ lane: null, state: 'review' })).toMatchObject({ label: 'Resume agent' })
    expect(start({ lane: null, state: 'review', finished: { by: 'agent' } })?.label).toBe(
      'Start agent',
    )
    expect(start({ lane: null, state: 'queued' })?.label).toBe('Start agent')
    expect(start(running)).toMatchObject({ label: 'Start agent', off: 'running' })
  })
})

describe('the Accounts page', () => {
  const account = (over: Record<string, unknown>) => ({
    harness: 'durable',
    name: null,
    kind: 'subscription' as const,
    canAdd: true,
    why: null,
    status: { signedIn: true, who: 'you@example.com', plan: 'max', problem: null },
    limits: null,
    agents: 0,
    forNewAgents: true,
    canSignIn: true,
    ...over,
  })
  const accounts = [
    account({}),
    account({
      name: 'work',
      forNewAgents: false,
      status: { signedIn: false, who: null, plan: null, problem: 'not signed in yet' },
    }),
    account({ harness: 'solo', canAdd: false, why: 'keeps one set of sign-ins' }),
  ]

  it('offers what can be done to each account, then to its harness, in the order drawn', () => {
    expect(accountActions(accounts).map((action) => action.id)).toEqual([
      'account:sign-in:durable:',
      'account:sign-out:durable:',
      // Its own sign-in can be called something, beside an account of its own.
      'account:name:durable:',
      'account:move-own:durable:',
      'account:own-off:durable:',
      'account:sign-in:durable:work',
      // An added account can be given another name, everywhere it is named.
      'account:rename:durable:work',
      'account:folder:durable:work',
      'account:use:durable:work',
      'account:remove:durable:work',
      'account:add:durable:',
      'account:add-folder:durable:',
      'account:add-key:durable:',
      'account:add-endpoint:durable:',
      'account:models:durable:',
      // A harness with one account: signing in to it is all there is.
      'account:sign-in:solo:',
    ])
  })

  it('offers to name an own sign-in only where there is another to tell it from, or it has a name', () => {
    const named = (list: ReturnType<typeof account>[]) =>
      accountActions(list).find((action) => action.id.startsWith('account:name:'))
    expect(named(accounts)).toMatchObject({
      label: 'Name it…',
      harness: 'durable',
      account: null,
    })
    // One that keeps one set of sign-ins: there is nothing to tell it from.
    expect(named([accounts[2] as ReturnType<typeof account>])).toBeUndefined()
    // Unless somebody named it already, which is then a name to change.
    expect(named([account({ harness: 'solo', canAdd: false, ownName: 'home' })])).toMatchObject({
      id: 'account:name:solo:',
    })
  })

  it('asks twice before taking an account away', () => {
    const inputs = { accountActions: accountActions(accounts) }
    // The row Remove is on, by its id, wherever the actions before it put it.
    const at = inputs.accountActions.findIndex((one) => one.id === 'account:remove:durable:work')
    const panel = { ...settingsPanel('accounts'), row: at }
    const once = panelKey(panel, 'enter', '\r', inputs)
    expect(once.submit).toBeFalsy()
    expect(once.panel).toMatchObject({ confirm: 'account:remove:durable:work' })
    const twice = panelKey(once.panel as typeof panel, 'enter', '\r', inputs)
    expect(twice).toMatchObject({ submit: true, choice: 'account:remove:durable:work' })
    // Anything else is done at once.
    const use = panelClick(panel, 'account:use:durable:work', inputs)
    expect(use).toMatchObject({ submit: true, choice: 'account:use:durable:work' })
  })

  // Signing one harness in again by clicking it left the keyboard on the row it
  // was last on — the top, another harness's sign-in on a page where that one
  // comes first — so Enter on the window that came back opened its /login.
  it('puts the keyboard on the button that was clicked, so Enter after it presses that one', () => {
    const inputs = { accountActions: accountActions(accounts) }
    const panel = { ...settingsPanel('accounts'), focus: 'categories' as const, row: 0 }
    const clicked = panelClick(panel, 'account:sign-in:solo:', inputs)
    expect(clicked).toMatchObject({ submit: true, choice: 'account:sign-in:solo:' })
    const solo = inputs.accountActions.findIndex((one) => one.id === 'account:sign-in:solo:')
    expect(clicked.panel).toMatchObject({ row: solo, focus: 'form' })
    const again = panelKey(clicked.panel as typeof panel, 'enter', '\r', inputs)
    expect(again).toMatchObject({ submit: true, choice: 'account:sign-in:solo:' })
    // And the one asked twice is asked about the row the hand is on.
    const remove = panelClick(panel, 'account:remove:durable:work', inputs)
    const gone = inputs.accountActions.findIndex((one) => one.id === 'account:remove:durable:work')
    expect(remove.panel).toMatchObject({ row: gone, confirm: 'account:remove:durable:work' })
  })

  it('says before the second press that a folder of the person’s stays, signed in', () => {
    const theirs = account({ name: 'home', folder: '~/.claude-home', forNewAgents: false })
    const inputs = { accountActions: accountActions([theirs]) }
    const id = 'account:remove:durable:home'
    const once = panelClick(settingsPanel('accounts'), id, inputs)
    expect(once).toMatchObject({
      panel: { confirm: id, saved: '~/.claude-home and its sign-in are left as they are.' },
    })
    const twice = panelClick(once.panel as ReturnType<typeof settingsPanel>, id, inputs)
    expect(twice.panel).toMatchObject({
      saved: 'Removing home from Tade: ~/.claude-home is left as it is…',
    })
  })

  it('offers a custom endpoint its address, its key and its headers, and no sign-in', () => {
    const box = account({ name: 'box', kind: 'endpoint', canSignIn: false, forNewAgents: false })
    const ids = accountActions([box]).map((action) => action.id)
    expect(ids.slice(0, 3)).toEqual([
      'account:endpoint:durable:box',
      'account:key:durable:box',
      'account:header:durable:box',
    ])
    expect(ids).not.toContain('account:sign-in:durable:box')
  })

  it('takes one header at a time, and nothing typed only where that takes something away', () => {
    const header = promptPanel('account-header', "box's headers", 'HEADER')
    const pasted = '\x1b[200~X-Team: a\nX-Org: b\x1b[201~'
    expect(panelKey(header, undefined, pasted).panel).toMatchObject({
      text: '',
      error: 'One header at a time.',
    })
    const key = promptPanel('account-key', "box's API key", 'KEY')
    expect(panelKey(key, 'enter', '\r').submit).toBe(false)
    expect(panelKey({ ...key, empty: true }, 'enter', '\r').submit).toBe(true)
  })

  it('still offers what adds an account, and the own sign-in back, with that off and none added', () => {
    expect(accountActions([], true).map((action) => action.id)).toEqual([
      'account:add:durable:',
      'account:add-folder:durable:',
      'account:own-on:durable:',
      'account:add-endpoint:durable:',
    ])
    expect(accountActions([])).toEqual([])
  })

  it('moves an agent only to an account of its harness that is signed in', () => {
    const items = accountMenuItems(accounts, 'durable', '')
    expect(items.map((item) => [item.id, item.off ?? item.note ?? ''])).toEqual([
      ['', 'now'],
      ['work', 'not signed in'],
    ])
  })

  it('calls the own sign-in by the name somebody gave it in an agent’s Account menu', () => {
    const own = account({ ownName: 'sentry' })
    const items = accountMenuItems([own, accounts[1] as typeof own], 'durable', 'work')
    expect(items.map((item) => item.label)).toEqual(['  sentry', '● work'])
    // Still the own sign-in underneath: choosing it moves the agent there.
    expect(items[0]?.id).toBe('')
    // Unnamed, it is said for what it is.
    expect(accountMenuItems(accounts, 'durable', '')[0]?.label).toBe('● default')
  })

  it('offers a durable agent the accounts of its own sign-in, and none of another harness', () => {
    const items = accountMenuItems(accounts, 'durable', 'work')
    expect(items.map((item) => item.id)).toEqual(['', 'work'])
    expect(items[1]?.label).toBe('● work')
  })
})
