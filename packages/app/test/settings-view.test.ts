import { sliceByColumn, stripTerminalSequences, visibleWidth } from '@earendil-works/pi-tui'
import { ConfigSchema, inGroups, settingsOf } from '@tade/core'
import { describe, expect, it } from 'vitest'
import { pressable, type Target } from '../src/hits.ts'
import { cap, sideWidth } from '../src/panels/cells.ts'
import { drawPanel, type PanelContext } from '../src/panels/context.ts'
import { ITEM } from '../src/panels/frame.ts'
import { pageOf, sideOf as sideOfPage } from '../src/panels/settings/page.ts'
import { visibleItems, visibleSettings } from '../src/panels/settings/state.ts'
import { formLayout } from '../src/panels/settings/view.ts'
import { promptPanel } from '../src/panels/small/state.ts'
import type { Drawn } from '../src/ui.ts'
import { context, drawnAt, GROUPS, panelFor, plainRows, WIDTHS } from './settings-panel.ts'

// What the Settings panel has to be true at every width.
//
// The goldens say what it looks like on the two terminals they were drawn on;
// these say what holds on all the others — that nothing ever runs into
// anything, and that everything you can click says so under the pointer.
// The two pages that are one of many are `settings-scopes.test.ts`.

const CATEGORIES = [...inGroups(GROUPS).map((group) => group.id), 'accounts', 'updates']

/** What the Updates page would have read off this machine and the registries. */
const LOOK = {
  at: 0,
  asked: true,
  tade: {
    version: '0.1.0',
    from: 'checkout' as const,
    where: '/Users/me/tade',
    branch: 'main',
    commit: 'f8d73e1',
    install: null,
    newer: 'origin/main is at 1a2b3c4 and this checkout is on f8d73e1',
    cannotTell: null,
    update: { command: 'git -C /Users/me/tade pull --ff-only && pnpm install' },
  },
  programs: [
    {
      need: {
        command: 'git',
        title: 'git',
        versionArgs: ['--version'],
        optional: false,
        needed: [{ what: 'Tade', why: 'every reading of a project', inUse: true }],
        inUse: true,
      },
      install: {
        manager: 'system' as const,
        name: 'git',
        where: '/usr/bin/git',
        said: 'the system’s own',
      },
      version: '2.39.5',
      latest: null,
      cannotTell: 'cannot ask what is current for the system’s own',
      update: { cannot: 'it came with the system, so the system updates it' },
      behind: false,
    },
    {
      need: {
        command: 'restic',
        title: 'restic',
        versionArgs: ['version'],
        optional: false,
        needed: [{ what: 'backups', why: 'backing up Tade’s home', inUse: false }],
        inUse: false,
      },
      install: null,
      version: null,
      latest: null,
      cannotTell: 'it is not on your PATH, so there is nothing here to read a version from',
      update: { cannot: 'nothing on your PATH answers to `restic`' },
      behind: false,
    },
    {
      need: {
        command: 'pi',
        title: 'pi',
        versionArgs: ['--version'],
        optional: false,
        needed: [{ what: 'pi', why: 'being the agent', inUse: true }],
        inUse: true,
      },
      install: {
        manager: 'pnpm' as const,
        name: '@pi/cli',
        where: '/Users/me/Library/pnpm/global/5/node_modules/@pi/cli/bin/pi.js',
        said: 'a global pnpm package',
      },
      version: '0.9.1',
      latest: '0.9.2',
      cannotTell: null,
      update: { command: 'pnpm add --global @pi/cli@latest' },
      behind: true,
    },
  ],
}

/**
 * What the drawing says of `value`, read across the rows it took: the longest
 * piece of what is left that each row holds, in order. A value wrapped under
 * its setting is in the picture in pieces, and this is how a test says the
 * whole of it arrived and in what order — the rows themselves hold the
 * sidebar and everything else beside the form.
 */
const readAcross = (rows: readonly string[], value: string): string => {
  let got = ''
  for (const row of rows) {
    for (let len = value.length - got.length; len > 0; len--) {
      // A piece of one or two characters is only believable as the last of
      // them: `05` could be anywhere on a row, but the `05` that finishes the
      // value is what is left of it. A wrap that happens to leave two
      // characters on the last line is a wrap, not a value cut short.
      if (len <= 2 && got.length + len !== value.length) break
      const piece = value.slice(got.length, got.length + len)
      if (row.includes(piece)) {
        got += piece
        break
      }
    }
  }
  return got
}

describe('what the menu down the side is', () => {
  it('has no page of its own for approvals, and asks it where agents are', () => {
    // One setting about agents, on the page about agents: it had a top-level
    // item of its own holding one row.
    expect(GROUPS.map((group) => group.id)).not.toContain('approvals')
    const agents = GROUPS.find((group) => group.id === 'agents')
    expect(agents?.settings.map((one) => one.path)).toContain('approvals.mode')
    // And what search sends is a row of the Window page, which was its own
    // item over one switch.
    expect(GROUPS.map((group) => group.id)).not.toContain('search')
    expect(
      GROUPS.find((group) => group.id === 'window')?.settings.map((one) => one.path),
    ).toContain('surfaces.search.context')
    // Three of them were a list of every project each.
    expect(GROUPS.map((group) => group.id)).not.toContain('project-checks')
    expect(GROUPS.map((group) => group.id)).not.toContain('budgets')
  })

  it('draws every item as tall as it is clickable, the whole width of the list', () => {
    // What "the menu items are hard to click" was: a row of text, one row
    // tall. Every item is `ITEM` rows now, and all of them press the same
    // thing, so there is no half of one that does nothing.
    const drawn = drawnAt('telemetry')
    const width = visibleWidth(plainRows(drawn)[0] ?? '')
    const side = sideWidth(width - 2)
    for (const category of CATEGORIES) {
      // The side's own row of it: a page reached from another has a link there too.
      const mine = drawn.hits.filter(
        (hit) =>
          hit.target.kind === 'control' &&
          hit.target.id === `category:${category}` &&
          hit.from <= side,
      )
      if (mine.length === 0) continue
      // Its name, the line of what it says now, and the row under them.
      const where = [...new Set(mine.map((hit) => hit.row))]
      expect(where.length, category).toBe(ITEM + 1)
      // Each of those rows has the whole list under it, so there is no half of
      // an item that does nothing.
      for (const row of where) {
        const widest = mine
          .filter((hit) => hit.row === row)
          .reduce((most, hit) => Math.max(most, hit.to - hit.from + 1), 0)
        expect(widest, `${category} at ${row}`).toBe(side)
      }
    }
  })

  it('makes every setting at least two rows of its own, band and all', () => {
    const drawn = drawnAt('telemetry')
    const rows = new Map<string, number[]>()
    for (const hit of drawn.hits) {
      if (hit.target.kind !== 'control' || !hit.target.id.startsWith('row:')) continue
      rows.set(hit.target.id, [...(rows.get(hit.target.id) ?? []), hit.row])
    }
    expect(rows.size).toBeGreaterThan(3)
    for (const [id, where] of rows) {
      expect(new Set(where).size, id).toBeGreaterThanOrEqual(ITEM)
      // Each of them is a row of the form and nothing else: a run with no gap.
      const sorted = [...new Set(where)].sort((a, b) => a - b)
      expect(sorted.at(-1), id).toBe((sorted[0] ?? 0) + sorted.length - 1)
    }
  })
})

describe('the settings form at any width', () => {
  it('draws a box of one width, whatever the terminal is', () => {
    for (const width of WIDTHS) {
      const drawn = drawnAt('telemetry', { width, height: 26 })
      const widths = new Set(plainRows(drawn).map((row) => visibleWidth(row)))
      expect([...widths], `at ${width}`).toHaveLength(1)
      expect([...widths][0], `at ${width}`).toBeLessThanOrEqual(width)
    }
  })

  it('never puts a click where the panel is not', () => {
    for (const width of WIDTHS) {
      const drawn = drawnAt('telemetry', { width, height: 26 })
      const panelWidth = visibleWidth(plainRows(drawn)[0] ?? '')
      for (const hit of drawn.hits) {
        expect(hit.from, `at ${width}`).toBeGreaterThanOrEqual(0)
        expect(hit.to, `at ${width}`).toBeLessThan(panelWidth)
        expect(hit.row, `at ${width}`).toBeLessThan(drawn.rows.length)
      }
    }
  })

  it('keeps a gap between every name and its control, and cuts with an ellipsis', () => {
    for (const width of WIDTHS) {
      for (const group of GROUPS) {
        const drawn = drawnAt(group.id, { width, height: 30 })
        const rows = plainRows(drawn)
        const panelWidth = visibleWidth(rows[0] ?? '')
        const inner = panelWidth - 2
        const side = sideWidth(inner)
        const form = inner - side - 1
        const at = 1 + side + 1
        const layout = formLayout(form, group.settings)
        for (const setting of group.settings) {
          const name = cap(setting.title, layout.label)
          const line = rows.find(
            (row) => sliceByColumn(row, at + 1, layout.label).trimEnd() === name,
          )
          // Long groups do not all fit; what is drawn is what is checked.
          if (!line) continue
          // The name is whole, or it is cut and says so.
          expect(name === setting.title || name.endsWith('…'), `${setting.path} at ${width}`).toBe(
            true,
          )
          // And nothing is written in the columns that keep it apart from
          // whatever comes next — the control beside it, or the panel's own
          // edge where the control went under it instead.
          const gap = sliceByColumn(line, at + 1 + layout.label, layout.stacked ? 1 : 2)
          expect(gap.trim(), `${setting.path} at ${width}`).toBe('')
        }
      }
    }
  })

  it('leaves the control room to be drawn in, or puts it on its own line', () => {
    for (const width of WIDTHS) {
      for (const group of GROUPS) {
        const inner = Math.min(104, Math.max(32, width - 6)) - 2
        const form = inner - sideWidth(inner) - 1
        const layout = formLayout(form, group.settings)
        expect(layout.control, `${group.id} at ${width}`).toBeGreaterThanOrEqual(4)
        if (!layout.stacked) {
          const note = layout.restart ? visibleWidth(layout.restart) + 3 : 0
          expect(1 + layout.label + 2 + layout.control + note, `${group.id} at ${width}`).toBe(form)
        }
      }
    }
  })

  it('lines the switches up in one column, all the same size', () => {
    const drawn = drawnAt('telemetry')
    const switches = drawn.hits.filter(
      (hit) => hit.target.kind === 'control' && hit.target.id.startsWith('toggle:'),
    )
    expect(switches.length).toBeGreaterThan(3)
    expect(new Set(switches.map((hit) => hit.from)).size).toBe(1)
    expect(new Set(switches.map((hit) => hit.to - hit.from)).size).toBe(1)
  })

  it('puts the group heading over its settings, with no paragraph between', () => {
    const drawn = drawnAt('tade-itself', { width: 80, height: 26 })
    const rows = plainRows(drawn)
    const said = rows
      .slice(1, 10)
      .map((row) => row.trim())
      .join(' ')
    // The heading, its card, then the first setting. What the group is about
    // is still written down — it is half of what the search box matches on —
    // and is not three lines of prose over every page.
    expect(said).toContain('Tade itself')
    expect(said).not.toContain('Tade reporting its own trouble')
    expect(said).toContain('Send to')
    // Cut where it has to be, and never past the edge.
    for (const row of rows) expect(visibleWidth(row)).toBe(visibleWidth(rows[0] ?? ''))
  })

  it('keeps a pasted value inside its field, and writes the whole of it out under', () => {
    // A Sentry DSN is seventy characters and the field is forty at its widest,
    // so what is pasted is always wider than what draws it. The whole value is
    // what the panel holds; the field shows the end of it, which is where what
    // you are typing is — and the whole of it is written out under the setting
    // you are on, because a value you cannot read is a value you cannot check
    // for a typo, which is what pasting one into a masked field was.
    const dsn = `https://${'0123456789abcdef'.repeat(2)}@o447951.ingest.sentry.io/4505`
    for (const width of WIDTHS) {
      const drawn = drawnAt(
        'telemetry',
        { width, height: 30 },
        panelFor('telemetry', { row: 1, editing: { path: 'telemetry.dsn', text: dsn } }),
      )
      const rows = plainRows(drawn)
      const widths = new Set(rows.map((row) => visibleWidth(row)))
      expect([...widths], `at ${width}`).toHaveLength(1)
      // Nothing of it is lost: every character, in order, across the lines it
      // took to write it down.
      expect(readAcross(rows, dsn), `at ${width}`).toBe(dsn)
    }
  })

  it('writes out a long value for the setting you are on, and no other', () => {
    const dsn = `https://${'0123456789abcdef'.repeat(2)}@o447951.ingest.sentry.io/4505`
    const settings = settingsOf(ConfigSchema.parse({ telemetry: { dsn } }))
    const at = (row: number) =>
      plainRows(
        drawnAt('telemetry', { width: 96, height: 30, settings }, panelFor('telemetry', { row })),
      )
    // The setting you are on writes its value out; the page is not a wall of
    // everybody's values, so standing elsewhere leaves the field saying what a
    // field forty columns wide can say — the end of it, behind an ellipsis.
    // Row 0 is the Updates page it reaches; the DSN is the first setting.
    expect(readAcross(at(1), dsn)).toBe(dsn)
    expect(at(3).join('\n')).not.toContain(dsn.slice(0, 24))
    expect(at(2).join('\n')).toContain('sentry.io/4505')
  })

  it('draws what is pasted into a field that is not a credential', () => {
    const drawn = drawnAt(
      'telemetry',
      { width: 120, height: 30 },
      panelFor('telemetry', {
        editing: { path: 'extensions.sentry.org', text: 'a-very-long-environment-name' },
      }),
    )
    expect(plainRows(drawn).join('\n')).toContain('a-very-long-environment-name')
  })

  it('follows the row you are on through a group longer than the panel', () => {
    const panel = panelFor('models', { focus: 'form', advanced: true })
    const items = visibleItems(panel, GROUPS)
    const last = items.length - 1
    const item = items[last]
    if (item?.kind !== 'setting') throw new Error('the page ends on a setting')
    const drawn = drawnAt('models', { height: 18 }, { ...panel, row: last })
    const shown = plainRows(drawn).join('\n')
    expect(shown).toContain(cap(item.setting.title, 20))
  })

  it('has no Shortcuts page: the keys sheet changes them, and search still finds them', () => {
    const drawn = plainRows(drawnAt('agents', { height: 40 }, panelFor('agents'))).join('\n')
    expect(drawn).not.toMatch(/^\W*Shortcuts/m)
    const found = plainRows(
      drawnAt('agents', { height: 40 }, { ...panelFor('agents'), search: 'next waiting' }),
    ).join('\n')
    expect(found).toContain('Next waiting agent')
  })
})

describe('what the pointer says in settings', () => {
  const litBy = (category: string, target: Target, panel = panelFor(category)) =>
    drawPanel(panel, context({ pointer: { hover: target, pressed: null } })).panel.rows.join('\n')

  it('lights everything that can be clicked, in every group', () => {
    for (const category of CATEGORIES) {
      // Nothing in the form is focused, so what lights is the pointer's doing.
      const panel = panelFor(category, { focus: 'categories' })
      const rest = drawPanel(panel, context()).panel
      const targets: Target[] = []
      for (const hit of rest.hits) {
        if (!pressable(hit.target) || hit.target.kind !== 'control') continue
        // The group you are in is already lit, by being the one you are in.
        if (hit.target.id === `category:${sideOfPage(pageOf(category))}`) continue
        if (!targets.some((one) => JSON.stringify(one) === JSON.stringify(hit.target)))
          targets.push(hit.target)
      }
      expect(targets.length, category).toBeGreaterThan(2)
      for (const target of targets) {
        expect(litBy(category, target, panel), `${category} ${JSON.stringify(target)}`).not.toBe(
          rest.rows.join('\n'),
        )
      }
    }
  })

  it('lights the whole row a switch is on, and the switch with it', () => {
    const panel = panelFor('telemetry', { focus: 'categories' })
    const target: Target = { kind: 'control', id: 'toggle:telemetry.metrics' }
    const rest = drawPanel(panel, context()).panel
    const lit = drawPanel(panel, context({ pointer: { hover: target, pressed: null } })).panel
    const row = rest.rows.findIndex((line) => stripTerminalSequences(line).includes('Numbers'))
    expect(row).toBeGreaterThan(0)
    // The row is laid on the ground a row under the pointer is laid on.
    expect(lit.rows[row]).toContain('\u001b[48;5;236m')
    // And the switch takes the lighter amber every control takes when pointed at.
    expect(lit.rows[row]).toContain('\u001b[48;5;222m')
    expect(rest.rows[row]).not.toContain('\u001b[48;5;222m')
    // Nothing else moved.
    expect(stripTerminalSequences(lit.rows[row] ?? '')).toBe(
      stripTerminalSequences(rest.rows[row] ?? ''),
    )
  })

  it('makes the whole of a setting its row, so clicking beside it still lands on it', () => {
    const drawn = drawnAt('telemetry')
    const rows = plainRows(drawn)
    const row = rows.findIndex((line) => line.includes('Send to'))
    const width = visibleWidth(rows[0] ?? '')
    const wide = drawn.hits.filter(
      (hit) =>
        hit.row === row &&
        hit.target.kind === 'control' &&
        hit.target.id.startsWith('row:') &&
        hit.to - hit.from > width / 2,
    )
    expect(wide).toHaveLength(1)
    // Laid under the control, which still takes the click where it is drawn.
    const over = drawn.hits.filter(
      (hit) =>
        hit.row === row && hit.target.kind === 'control' && hit.target.id.startsWith('edit:'),
    )
    expect(over.length).toBeGreaterThan(0)
    expect(drawn.hits.indexOf(over[0] as never)).toBeGreaterThan(
      drawn.hits.indexOf(wide[0] as never),
    )
  })
})

describe('the list a setting drops', () => {
  // Pi Durable's thinking levels, as its adapter declares them: a list of its
  // own, so a list of every level would show here as one too many.
  const DURABLE = ['low', 'medium', 'high', 'xhigh'] as const
  const groups = settingsOf(
    ConfigSchema.parse({
      orchestrator: { harness: 'durable' },
      workers: { routes: { default: { harness: 'durable' } } },
    }),
    [],
    { durable: DURABLE },
  )
  const models = [
    {
      value: 'anthropic/claude-opus-5',
      label: 'claude-opus-5',
      group: 'anthropic',
      harness: 'durable',
    },
    // What a harness Tade no longer has offered: never a choice for Pi Durable.
    { value: 'openai/gpt-5.5-codex', label: 'gpt-5.5-codex', group: 'openai', harness: 'codex' },
  ]
  /** What a list opened on `path` offers, with the keyboard on another row of the page. */
  const offered = (category: string, path: string, row: number): string[] => {
    const { popups } = drawPanel(
      panelFor(category, { row, advanced: true, dropdown: { path, query: '', index: 0 } }),
      // Tall enough for a row low on Agents, which holds the models since the regrouping.
      context({ settings: groups, choices: models, height: 160 }),
    )
    expect(popups, path).toHaveLength(1)
    return (popups[0]?.drawn.hits ?? []).flatMap(({ target }) =>
      target.kind === 'control' && target.id.startsWith('choose:')
        ? [target.id.slice('choose:'.length)]
        : [],
    )
  }

  it("offers the orchestrator's harness's models and levels, never the harnesses", () => {
    // There is no Harness row to choose from: one harness, and it is Tade's
    // business. Once there was, and its list was dropped into the model field.
    const rows = visibleSettings(panelFor('orchestrator'), groups).map((one) => one.path)
    // Under Talking to Tade: the one you talk to.
    expect(rows).toContain('orchestrator.model')
    expect(rows).not.toContain('orchestrator.harness')
    expect(offered('orchestrator', 'orchestrator.model', 0)).toEqual(['anthropic/claude-opus-5'])
    expect(offered('orchestrator', 'orchestrator.thinking', 0)).toEqual([...DURABLE])
  })

  it('offers the agents’ harness’s models and levels, whichever row the keyboard is on', () => {
    // Agent model and Agent thinking: the same questions for new agents, and
    // the same bug once there was a harness row beside them — thinking dropped the models, and the model
    // field dropped the harnesses once the keyboard had walked down to them.
    const page = { ...panelFor('models'), advanced: true }
    const rows = visibleSettings(page, groups)
      .map((one) => one.path)
      .filter((path) => path.startsWith('workers.routes') || path.startsWith('workers.s'))
    // One harness, so no other harness's defaults under it — the everyday rows,
    // then what the fold holds.
    expect(rows).toEqual([
      'workers.routes.default.model',
      'workers.routes.default.thinking',
      'workers.sizes.small.model',
      'workers.sizes.small.thinking',
      'workers.sizes.medium.model',
      'workers.sizes.medium.thinking',
      'workers.sizes.large.model',
      'workers.sizes.large.thinking',
      // No harness row: there is one, and nobody chooses it.
      // Moving work off a plan running low, drawn before there is a second account.
      'workers.swap.enabled',
      'workers.swap.to',
      'workers.routes.default.fallback',
      'workers.sizes.small.provider',
      'workers.sizes.small.account',
      'workers.sizes.medium.provider',
      'workers.sizes.medium.account',
      'workers.sizes.large.provider',
      'workers.sizes.large.account',
      'workers.swap.at',
      'workers.swap.back',
    ])
    // The keyboard on a row by its path, wherever the page puts it: the models are a section of Agents.
    const at = (path: string) => visibleSettings(page, groups).findIndex((one) => one.path === path)
    expect(offered('models', 'workers.routes.default.thinking', 0)).toEqual([...DURABLE])
    expect(
      offered('models', 'workers.routes.default.model', at('workers.routes.default.thinking')),
    ).toEqual(['anthropic/claude-opus-5'])
    // Each size's model, thinking and account rows drop the same pickers.
    expect(
      offered('models', 'workers.sizes.small.model', at('workers.sizes.small.thinking')),
    ).toEqual(['anthropic/claude-opus-5'])
    expect(
      offered('models', 'workers.sizes.small.thinking', at('workers.sizes.small.model')),
    ).toEqual(['', ...DURABLE])
    expect(
      offered('models', 'workers.sizes.small.account', at('workers.sizes.small.provider')),
    ).toEqual(['', 'default'])
  })
})

describe('the Updates page', () => {
  /**
   * The right-hand side, as one flowing string: a sentence that wrapped over
   * three lines is still the sentence somebody reads, and the categories down
   * the left are not part of it.
   */
  const flow = (drawn: Drawn): string => {
    const rows = plainRows(drawn)
    const panelWidth = visibleWidth(rows[0] ?? '')
    const inner = panelWidth - 2
    const side = sideWidth(inner)
    return rows
      .map((row) => sliceByColumn(row, 1 + side + 1, inner - side - 1))
      .join(' ')
      .replace(/\s+/g, ' ')
  }
  const shownAt = (over: Partial<PanelContext> = {}, panel = panelFor('updates')) =>
    flow(drawPanel(panel, context({ updates: LOOK, ...over })).panel)

  it('offers the check before it has asked anybody anything', () => {
    const shown = flow(drawPanel(panelFor('updates'), context()).panel)
    expect(shown).toContain('Check for updates')
    // Nothing has been read yet, and the page says that rather than an empty list.
    expect(shown).toContain('reading this machine')
  })

  it('says which Tade is running, what is newer, and the command that gets it', () => {
    const shown = shownAt()
    expect(shown).toContain('f8d73e1')
    expect(shown).toContain('origin/main is at 1a2b3c4')
    expect(shown).toContain('git -C /Users/me/tade pull --ff-only')
    expect(shown).toContain('Update Tade')
    expect(shown).toContain('Reload Tade')
  })

  it('offers Reload without explaining it: the panel that asks does that', () => {
    // What reloading costs is said at the moment of reloading, by the panel
    // that asks — and that panel opens exactly when reloading would stop
    // something. Said here too, under a button nobody has pressed, it was
    // four lines of prose for everybody who came to read a version number.
    const inside = shownAt({ lanesSurvive: false, running: 3 })
    expect(inside).toContain('Reload Tade')
    expect(inside).not.toContain('stop with it')
    expect(inside).not.toContain('queued work and schedules all survive')
  })

  it('says how a program got here, because that is what decides how it moves forward', () => {
    // The keyboard on pi's button, so the page has scrolled down to it.
    const shown = shownAt({}, panelFor('updates', { focus: 'form', row: 5 }))
    expect(shown).toContain('a global pnpm package')
    expect(shown).toContain('pnpm add --global @pi/cli@latest')
    expect(shown).toContain('0.9.2 is out')
  })

  it('says cannot tell rather than current, and offers no command it is unsure of', () => {
    const shown = shownAt()
    expect(shown).toContain('cannot tell')
    // git came with the system: nothing here pretends to know how to update it.
    expect(shown).not.toContain('brew upgrade git')
    expect(shown).toContain('the system’s own')
  })

  it('lists a program only unused things need, and says nothing in use needs it', () => {
    // restic has nothing to press, and is still a row the keyboard stops on:
    // otherwise the programs after the last button could not be reached.
    const shown = shownAt({}, panelFor('updates', { focus: 'form', row: 4 }))
    expect(shown).toContain('restic')
    expect(shown).toContain('nothing here needs it')
    expect(shown).toContain('not installed')
  })

  it('says a program older than its floor is too old, never current, with the line that brings it up to date', () => {
    // Found on a Debian box: a program below the floor something in use
    // declared was ticked here while the step that needed it could not use it.
    const apt = 'sudo apt-get update && sudo apt-get install -y restic'
    const [git, restic, pi] = LOOK.programs
    if (!git || !restic || !pi) throw new Error('the fixture has three programs')
    const old = {
      ...restic,
      need: { ...restic.need, oldest: '3.2', inUse: true },
      install: {
        manager: 'system' as const,
        name: 'restic',
        where: '/usr/bin/restic',
        said: 'the system’s own',
      },
      version: '3.1',
      latest: '3.1',
      cannotTell: null,
      update: { command: apt },
      tooOld: true,
    }
    const shown = shownAt(
      { updates: { ...LOOK, programs: [git, old, pi] } },
      panelFor('updates', { focus: 'form', row: 4 }),
    )
    expect(shown).toContain('too old · needs 3.2')
    expect(shown).toContain(apt)
    expect(shown).not.toContain('✓ current')
  })

  it('says a program built without something it must do is built without it, never current', () => {
    // Ubuntu's nodejs 22.22.1+dfsg: above every floor, newest of its kind,
    // and `process.features.typescript` false — ticked here once.
    const [git, restic, pi] = LOOK.programs
    if (!git || !restic || !pi) throw new Error('the fixture has three programs')
    const node = {
      ...git,
      need: { ...git.need, command: 'node', title: 'Node' },
      version: '22.22.1',
      latest: '22.22.1',
      cannotTell: null,
      tooOld: false,
      lacks: 'TypeScript',
    }
    const shown = shownAt({ updates: { ...LOOK, programs: [node, restic, pi] } })
    expect(shown).toContain('built without TypeScript')
    const { lacks: _, ...able } = node
    expect(shownAt({ updates: { ...LOOK, programs: [able, restic, pi] } })).toContain('✓ current')
  })

  it('says a caution above the command it is about, whichever row you are on', () => {
    const [git, restic, pi] = LOOK.programs
    if (!git || !restic || !pi) throw new Error('the fixture has three programs')
    const wary = { ...pi, caution: 'pi 0.9.2 may run bare.' }
    const shown = shownAt({ updates: { ...LOOK, programs: [wary, git, restic] } })
    expect(shown).toContain('▲ pi 0.9.2 may run bare.')
    expect(shown.indexOf('may run bare')).toBeLessThan(shown.indexOf('pnpm add --global'))
  })

  it('offers a button only where there is an exact command behind it', () => {
    const drawn = drawPanel(
      panelFor('updates', { focus: 'form', row: 5 }),
      context({ updates: LOOK }),
    ).panel
    const ids = drawn.hits
      .map((hit) => (hit.target.kind === 'control' ? hit.target.id : ''))
      .filter((id) => id.startsWith('updates:'))
    expect(ids).toContain('updates:update:pi')
    // Nothing to run for either of these, so nothing to press.
    expect(ids).not.toContain('updates:update:git')
    expect(ids).not.toContain('updates:update:restic')
  })

  it('counts what could move forward beside the category, and nothing before it is asked', () => {
    // Tall enough to hold the whole category list. Updates is the last of
    // them, and the list grows every time a feature earns a page of its own —
    // so at 34 rows it is below the fold, correctly (the list scrolls), and
    // this test would then be asserting about a row nobody drew.
    const room = { height: 44 }
    const asked = plainRows(
      drawPanel(panelFor('agents'), context({ ...room, updates: LOOK })).panel,
    ).join('\n')
    expect(asked).toContain('● 2')
    const unasked = plainRows(drawPanel(panelFor('agents'), context(room)).panel).join('\n')
    expect(unasked).not.toContain('● 2')
  })
})

describe('a harness that is not installed, on the Accounts page', () => {
  // It said "Claude Code is not installed" with nothing beside it, while
  // setup's own line for the same harness said what to run.
  const missing = (install: { command: string } | { cannot: string }) => ({
    harness: 'claude-code',
    name: null,
    kind: 'subscription' as const,
    canAdd: true,
    why: null,
    status: {
      signedIn: false,
      who: null,
      plan: null,
      method: null,
      problem: 'Claude Code is not installed',
    },
    limits: null,
    agents: 0,
    forNewAgents: true,
    canSignIn: true,
    provider: 'anthropic',
    install,
  })
  const shown = (install: { command: string } | { cannot: string }) =>
    plainRows(drawnAt('accounts', { accounts: [missing(install)] })).join('\n')

  it('says this machine’s line under it', () => {
    const page = shown({ command: 'npm install --global @anthropic-ai/claude-code' })
    expect(page).toContain('Claude Code is not installed')
    expect(page).toContain('npm install --global @anthropic-ai/claude-code')
  })

  it('says why there is nothing to run, where this machine has nothing that could', () => {
    // Wrapped under the status, so read a line at a time.
    const page = shown({ cannot: 'it installs with npm, and this machine has not got it' })
    expect(page).toContain('it installs with npm')
    expect(page).toContain('this machine has not got')
  })

  it('says nothing more where it is installed', () => {
    const page = plainRows(
      drawnAt('accounts', { accounts: [{ ...missing({ command: 'x' }), install: null }] }),
    ).join('\n')
    expect(page).not.toContain('npm install')
  })
  it('names a harness’s own sign-in by the name somebody gave it', () => {
    const own = { ...missing({ command: 'x' }), install: null }
    expect(plainRows(drawnAt('accounts', { accounts: [own] })).join('\n')).toContain(
      'its own sign-in',
    )
    const named = plainRows(
      drawnAt('accounts', { accounts: [{ ...own, ownName: 'sentry' }] }),
    ).join('\n')
    expect(named).toContain('▸ sentry')
    expect(named).not.toContain('its own sign-in')
  })
})

describe('asking for a credential', () => {
  const drawn = (panel: ReturnType<typeof promptPanel>, width: number) =>
    drawPanel(panel, context({ width }))
      .panel.rows.map((one) => stripTerminalSequences(one))
      .join('\n')

  it.each([48, 100])('never draws a key or a header’s value, at %i columns', (width) => {
    const key = promptPanel('account-key', "box's API key", 'KEY', 'made-up-key')
    expect(drawn(key, width)).not.toContain('made-up')
    expect(drawn(key, width)).toContain('•••')
    const header = {
      ...promptPanel('account-header', "box's headers", 'HEADER', 'X-Team: made-up'),
      headers: ['X-Org'],
    }
    expect(drawn(header, width)).toContain('X-Team:')
    expect(drawn(header, width)).not.toContain('made-up')
    expect(drawn(header, width)).toContain('It is sent: X-Org.')
  })

  it('draws an address and its model as they are typed', () => {
    const at = promptPanel(
      'account-endpoint-at',
      'Change box',
      'ADDRESS AND MODEL',
      'http://b/v1 q',
    )
    expect(drawn(at, 100)).toContain('http://b/v1 q')
  })
})
