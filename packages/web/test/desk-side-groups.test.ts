import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { sheetFor } from '../scripts/still-css.ts'
import { StillDocument, type StillElement, StillEvent } from '../scripts/still-dom.ts'
import { agentsSideOf, agentsView } from '../src/assets/next/agents.js'
import { everyRow } from '../src/assets/next/folds.js'
import { HOME, placeOf } from '../src/assets/next/place.js'
import { foldsKept, keepFold } from '../src/assets/next/side-folds.js'
import { projectActs } from '../src/assets/next/side-menu.js'
import { changesSaid, docsSaid, filesSaid, sideSaid } from '../src/assets/next/side-said.js'
import { applySnapshot, emptyStore } from '../src/assets/store.js'
import { projector } from '../src/reading.ts'
import { deskInput } from './desk-world.ts'
import { NOW, note, reach } from './fixtures.ts'

// A project's side is one list in three groups (Amir, 2 Jan): its agents with the queue under them,
// To look at, and Project. A closed section says what is in it, nothing says 0, what is folded
// stays folded on the device, and a lone X closes the finished agents.

const store = emptyStore()
applySnapshot(store, projector(deskInput({ reach: reach() }), NOW).snapshot())
const rows = everyRow(store)
const PROJECT = 'parcel-api'
const viewOf = (place: object = HOME) => {
  const view = agentsView(store, rows, PROJECT, place as typeof HOME, NOW)
  if (view === null) throw new Error('no side')
  return view
}

const kept = new Map<string, string>()
beforeEach(() => {
  kept.clear()
  vi.stubGlobal('document', new StillDocument())
  vi.stubGlobal('requestAnimationFrame', () => 0)
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => kept.set(key, value),
    removeItem: (key: string) => kept.delete(key),
  })
})
afterEach(async () => {
  // What a side reads once it is drawn is made in this document.
  await vi.dynamicImportSettled()
  vi.unstubAllGlobals()
})

const part = (node: unknown, key: string) =>
  (node as StillElement).querySelector(`[data-section="${key}"]`) as StillElement
const said = (node: unknown, key: string) => part(node, key).querySelector('.sb-r')?.textContent
const press = (node: unknown, key: string) =>
  part(node, key).querySelector('.sb-h')?.dispatchEvent(new StillEvent('click'))

describe('the three groups', () => {
  it('has the agents and the queue, then To look at, then Project, each section where it belongs', () => {
    const side = agentsSideOf()
    side.update(viewOf())
    const node = side.node as StillElement
    const cards = node.querySelectorAll('.side-card')
    expect(node.querySelectorAll('.side-gh').map((one) => one.textContent)).toEqual([
      'To look at',
      'Project',
    ])
    expect(
      cards.map((one) => one.querySelectorAll('.sb-w').map((word) => word.textContent)),
    ).toEqual([
      ['Agents', 'Smart queue'],
      ['To-do', 'Documents', 'Changes'],
      ['Automations', 'Notes', 'Files', 'Git'],
    ])
    // The agents never fold; everything under them does, and starts folded.
    expect(cards[0]?.querySelector('.side-agents button.sb-h')).toBeNull()
    for (const head of node.querySelectorAll('button.sb-h'))
      expect(head.getAttribute('aria-expanded')).toBe('false')
  })

  it('says what is in a closed section, and only what still matters in an open one', () => {
    const side = agentsSideOf()
    const view = {
      ...viewOf(),
      queueSaid: 'Next: nightly-export',
      clocksSaid: 'Next: Nightly look, 02:00',
      paused: false,
    }
    side.update(view)
    expect(said(side.node, 'queue')).toBe('Next: nightly-export')
    press(side.node, 'queue')
    expect(said(side.node, 'queue')).toBe('')
    side.update({ ...view, paused: true })
    expect(said(side.node, 'queue')).toBe('paused')
    side.update({ ...view, queue: [], queued: 0, queueSaid: '' })
    press(side.node, 'queue')
    expect(said(side.node, 'queue')).toBe('Nothing waits')
  })

  it('never draws a 0, and says None where a section is known to be empty', () => {
    const side = agentsSideOf()
    const view = viewOf()
    side.update({
      ...view,
      clocks: [],
      clocksSaid: '',
      links: view.links.map((one) => ({ ...one, n: one.key === 'notes' ? 0 : one.n, said: '' })),
    })
    expect(said(side.node, 'automations')).toBe('None')
    expect(said(side.node, 'notes')).toBe('None')
    expect(part(side.node, 'notes').classList.contains('is-none')).toBe(true)
    for (const one of (side.node as StillElement).querySelectorAll('.sb-n'))
      expect(one.textContent).not.toBe('0')
  })

  it('says a document that waits on a decision first', () => {
    const side = agentsSideOf()
    const view = viewOf()
    side.update({
      ...view,
      links: view.links.map((one) =>
        one.key === 'docs' ? { ...one, said: '1 to decide: Sync plan', need: true } : one,
      ),
    })
    expect(said(side.node, 'docs')).toBe('1 to decide: Sync plan')
    expect(part(side.node, 'docs').classList.contains('is-need')).toBe(true)
  })

  it('keeps every fold on this device, and folds again what the address opened', () => {
    const first = agentsSideOf()
    first.update(viewOf())
    press(first.node, 'queue')
    expect(foldsKept()).toEqual({ queue: true })
    const again = agentsSideOf()
    again.update(viewOf())
    expect(part(again.node, 'queue').classList.contains('is-shut')).toBe(false)
    const asked = viewOf(placeOf('?v=agents&j=parcel-api&s=automations'))
    again.update(asked)
    expect(part(again.node, 'automations').classList.contains('is-shut')).toBe(false)
    press(again.node, 'automations')
    again.update(asked)
    expect(part(again.node, 'automations').classList.contains('is-shut')).toBe(true)
    // What the address opened was never this device's own choice.
    expect(foldsKept()).toEqual({ queue: true, automations: false })
  })

  it('reads what is not its own as nothing kept', () => {
    for (const words of ['not json', '[]', 'null'])
      expect(foldsKept({ getItem: () => words })).toEqual({})
    const blocked = () => {
      throw Object.assign(new Error('blocked'), { name: 'SecurityError' })
    }
    expect(foldsKept({ getItem: blocked })).toEqual({})
    expect(() => keepFold('git', true, { getItem: blocked, setItem: blocked })).not.toThrow()
  })
})

describe('To look at', () => {
  let now = NOW
  /** This machine's page, each of the three lists answered as the test has it. */
  const sideWith = (todos: object[]) => {
    const bodies: Record<string, object> = {
      '/api/todos': { todos, left: 0, leftOut: 0, why: null },
      '/api/documents': { documents: [], all: 0, why: null },
      '/api/tree/changes': { files: [], all: 0, why: null },
    }
    const ctx = {
      ...{ session: () => null, place: () => HOME, paint: () => {}, sentence: () => '' },
      // Each look is an hour after the last, so no test reads what another was answered.
      now: () => (now += 3_600_000),
      ask: async (_method: string, path: string) => {
        const body = bodies[path.split('?')[0] ?? '']
        return body ? { status: 200, body } : { status: 404, body: null }
      },
    }
    return agentsSideOf(ctx, {})
  }
  const group = (node: unknown) =>
    (node as StillElement)
      .querySelectorAll('.side-group')
      .find((one) => one.textContent.startsWith('To look at')) as StillElement
  const quiet = () => {
    const view = viewOf()
    const links = view.links.map((one) => ({ ...one, n: null, said: '', need: false }))
    return { ...view, links }
  }

  it('is not drawn where nothing is in any of its three, unless the address asks for one', async () => {
    const side = sideWith([])
    // Not known to be empty yet, so it is there.
    side.update(quiet())
    expect(group(side.node).hidden).toBe(false)
    await vi.waitFor(() => {
      side.update(quiet())
      expect(group(side.node).hidden).toBe(true)
    })
    side.update({ ...quiet(), section: 'docs' })
    expect(group(side.node).hidden).toBe(false)
  })

  it('says the oldest open to-do of its own project', async () => {
    const todo = (id: string, project: string, asked: string, at: string) => ({
      ...{ id, projects: [project], asked, at, open: true },
    })
    const side = sideWith([
      todo('a', PROJECT, 'Newer one', '2026-12-30T10:00:00Z'),
      todo('b', PROJECT, 'Older one\nand more', '2026-12-28T10:00:00Z'),
      todo('c', 'somewhere-else', 'Oldest of all', '2026-12-01T10:00:00Z'),
    ])
    await vi.waitFor(() => {
      side.update(quiet())
      expect(said(side.node, 'todos')).toBe('Oldest: Older one')
    })
    expect(group(side.node).hidden).toBe(false)
  })
})

describe('a project’s notes, as the projection sends them', () => {
  const sideWith = (...notes: Parameters<typeof note>[0][]) => {
    const held = emptyStore()
    const made = notes.map((one) => note({ scope: PROJECT, ...one }))
    applySnapshot(held, projector(deskInput({ reach: reach(), notes: made }), NOW).snapshot())
    // The projection has every one of them, so none is missed for being left out.
    expect(held.rows?.notes?.size).toBe(notes.length)
    const side = agentsSideOf()
    side.update(agentsView(held, everyRow(held), PROJECT, HOME, NOW))
    return side.node
  }
  const count = (node: unknown) => part(node, 'notes').querySelector('.sb-n')?.textContent

  it('says its headline, else the first line of its own words', () => {
    const headed = sideWith({ summary: 'Ship on Fridays', text: 'We ship on Fridays.' })
    expect(said(headed, 'notes')).toBe('Newest: Ship on Fridays')
    const plain = sideWith({ summary: '', text: 'Keep the old key.\nIt is still used.' })
    expect(said(plain, 'notes')).toBe('Newest: Keep the old key.')
  })

  it('counts one with neither, and says nothing of it', () => {
    const node = sideWith({ summary: '', text: '' })
    expect(count(node)).toBe('1')
    expect(said(node, 'notes')).toBe('')
  })

  it('says the newest of them', () => {
    const node = sideWith(
      { summary: 'Newer', at: '2026-10-08T12:00:00.000Z' },
      { summary: 'Older', at: '2026-10-07T12:00:00.000Z' },
    )
    expect(count(node)).toBe('2')
    expect(said(node, 'notes')).toBe('Newest: Newer')
  })
})

describe('the X over the finished agents', () => {
  const session = { acts: { agents: true, steer: true } }
  // Another machine's page, whose to-dos are not read here.
  const place = () => ({ ...HOME, machine: 'build-box' })
  const ctx = { session: () => session, place, paint: () => {}, announce: () => {} }
  const finished = () => {
    const source = viewOf().agents[0]
    const row = rows.find((one) => one.key === source?.key)
    const task = { ...row?.task, mark: 'done', can: [{ verb: 'remove', how: 'now' }] }
    return [{ ...source, group: 'done', row: { ...row, task } }]
  }

  it('is the X alone, named for what it does, and asks before it closes them', () => {
    const cleanup = vi.fn()
    const side = agentsSideOf(ctx, { cleanup })
    const done = finished()
    side.update({ ...viewOf(), done })
    const x = (side.node as StillElement).querySelector(
      '[aria-label="Close finished agents"]',
    ) as StillElement
    expect(x.hidden).toBe(false)
    expect(x.textContent).toBe('')
    expect(x.parentElement?.textContent).not.toMatch(/finished/)
    x.click()
    expect(cleanup).toHaveBeenCalledWith(done)
  })

  it('is not drawn where nothing has finished', () => {
    const side = agentsSideOf(ctx, { cleanup: () => {} })
    side.update({ ...viewOf(), done: [] })
    const x = (side.node as StillElement).querySelector('[aria-label="Close finished agents"]')
    expect((x as StillElement).hidden).toBe(true)
  })
})

describe('the project’s own menu', () => {
  const ctx = (steer: boolean) => ({
    // One paired in the clear reads and never acts (`actsOf`).
    session: () => ({ device: 'dev_7f3a9c21', clear: !steer }),
    place: () => HOME,
    paint: () => {},
  })
  const labels = (view: object, steer = true) =>
    projectActs(ctx(steer), view, () => {}).map((group) => group.map((one) => one.label))

  it('makes an agent, a to-do, an automation or a note, and has the queue’s own presses', () => {
    const view = { ...viewOf(), plan: '/?v=plan&j=parcel-api', done: [{}], paused: false }
    expect(labels(view)).toEqual([
      ['New agent', 'New to-do', 'New automation', 'New note'],
      ['Open the plan', 'Pause the queue', 'Hide finished agents'],
    ])
    expect(
      labels({ ...view, planned: true, paused: true, hideFinished: true, done: [] })[1],
    ).toEqual(['Close the plan', 'Resume the queue', 'Show finished agents'])
    expect(labels({ ...view, plan: '', done: [] })[1]).toEqual(['Pause the queue'])
  })

  it('says why a press is off, rather than leaving it out', () => {
    const acts = projectActs(ctx(false), { ...viewOf(), host: null }, () => {}).flat()
    for (const label of ['New to-do', 'New automation', 'New note', 'Pause the queue'])
      expect(acts.find((one) => one.label === label)?.off).toBe('not from this device')
  })
})

describe('what a closed section says from its own list', () => {
  it('is its newest document, its lines, and its folders', () => {
    const doc = { name: 'sync.md', title: { words: 'Sync plan' } }
    expect(docsSaid({ documents: [doc], all: 4, why: null })).toEqual({
      ...{ n: 4, said: 'Newest: Sync plan', none: false },
    })
    expect(
      changesSaid({ files: [{}], all: 3, added: 212, removed: 38, why: null }, 'vs main'),
    ).toEqual({ n: 3, said: '+212 −38 vs main', none: false })
    const entries = [{ what: 'folder' }, { what: 'folder' }, { what: 'file' }]
    expect(filesSaid({ entries, all: 3, why: null })?.said).toBe('2 folders')
    expect(filesSaid({ entries: [{ what: 'folder' }], all: 1, why: null })?.said).toBe('1 folder')
  })

  it('says none in words, never 0, and nothing at all of one that could not be read', () => {
    expect(docsSaid({ documents: [], all: 0, why: null })).toMatchObject({ none: true })
    expect(changesSaid({ files: [], all: 0, why: null }, '')).toMatchObject({ said: 'None' })
    expect(filesSaid({ entries: [], all: 0, why: null })).toMatchObject({ said: 'Empty' })
    for (const body of [null, {}, { documents: [], files: [], entries: [], all: 0, why: 'none' }]) {
      expect(docsSaid(body)).toBeNull()
      expect(changesSaid(body, '')).toBeNull()
      expect(filesSaid(body)).toBeNull()
    }
  })

  it('says one could not be read, never nothing, and keeps what was last said of it', async () => {
    let now = NOW
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => now)
    try {
      let fails = false
      const ctx = {
        ask: async (_method: string, path: string) => {
          if (path.startsWith('/api/tree/folder')) throw new Error('gone')
          if (fails || !path.startsWith('/api/documents')) return { status: 500, body: null }
          const documents = [{ name: 'new.md', title: null }]
          return { status: 200, body: { documents, all: 1, why: null } }
        },
      }
      const told = sideSaid(ctx, () => {})
      const view = { project: 'ledger', branch: null, tree: { project: 'ledger', of: '' } }
      told.update(view)
      await vi.waitFor(() => expect(told.of('files')?.said).toBe('Could not be read'))
      expect(told.of('changes')).toMatchObject({ said: 'Could not be read', none: false })
      fails = true
      now += 61_000
      told.update(view)
      await new Promise((done) => setTimeout(done, 0))
      expect(told.of('docs')?.said).toBe('Newest: new.md')
    } finally {
      clock.mockRestore()
    }
  })

  it('is read once as a project is shown, and never said of the next one', async () => {
    const asked: string[] = []
    const answers: ((body: object) => void)[] = []
    const ctx = {
      ask: (_method: string, path: string) => {
        asked.push(path)
        return new Promise((done) => answers.push((body) => done({ status: 200, body })))
      },
    }
    const drawn = vi.fn()
    const told = sideSaid(ctx, drawn)
    const at = (project: string) => ({ project, branch: null, tree: { project, of: '' } })
    told.update(at('ledger'))
    told.update(at('ledger'))
    expect(asked).toHaveLength(3)
    told.update(at('notebook'))
    expect(asked).toHaveLength(6)
    // The first project's documents, come late.
    answers[0]?.({ documents: [{ name: 'old.md', title: null }], all: 1, why: null })
    await new Promise((done) => setTimeout(done, 0))
    expect(told.of('docs')).toBeNull()
    expect(drawn).not.toHaveBeenCalled()
    answers[3]?.({ documents: [{ name: 'new.md', title: null }], all: 1, why: null })
    await vi.waitFor(() => expect(told.of('docs')?.said).toBe('Newest: new.md'))
  })

  it('is read again on another machine, and never says one’s as the other’s', async () => {
    let machine = 'here'
    const answers: ((body: object) => void)[] = []
    const ctx = {
      place: () => ({ ...HOME, machine }),
      ask: () => new Promise((done) => answers.push((body) => done({ status: 200, body }))),
    }
    const told = sideSaid(ctx, () => {})
    const view = { project: 'ledger', branch: null, tree: { project: 'ledger', of: '' } }
    told.update(view)
    machine = 'ipax'
    told.update(view)
    expect(answers).toHaveLength(6)
    answers[0]?.({ documents: [{ name: 'here.md', title: null }], all: 1, why: null })
    await new Promise((done) => setTimeout(done, 0))
    expect(told.of('docs')).toBeNull()
  })
})

describe('the layout', () => {
  const HAS = new Set([
    '.side-own',
    '.sb',
    '.sb-r',
    '.is-shut',
    '.sb-h',
    '.side-head-act',
    '.side-add',
    '.side-row-acts',
  ])
  const at = (width: number, height: number) =>
    sheetFor({ width, height, pointer: 'coarse', scope: 'f' }, HAS)
  const columns = (sheet: string) =>
    sheet.split('}').some((rule) => /\.side-own\s*\{[^}]*grid-template-columns/.test(`${rule}}`))

  it('stands Project in two columns on a phone wide enough, and in one everywhere else', () => {
    expect(columns(at(390, 844))).toBe(true)
    // The Duo closed, beside its strip.
    expect(columns(at(466, 678))).toBe(true)
    for (const [width, height] of [
      [320, 568],
      [669, 951],
      [768, 1024],
      [951, 669],
      [1440, 900],
    ] as const)
      expect(columns(at(width, height)), `${width}`).toBe(false)
  })

  it('keeps None, and what could not be read, in words in the two columns', () => {
    const quiet = at(390, 844)
      .split('}')
      .filter((rule) => /\.sb-r\s*\{clip-path:\s*inset\(50%\)/.test(rule))
    expect(quiet).toHaveLength(1)
    for (const kept of ['.is-none', '.is-unread', '.is-need']) expect(quiet[0]).toContain(kept)
  })
})
