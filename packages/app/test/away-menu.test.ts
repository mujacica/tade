import { describe, expect, it } from 'vitest'
import { awayMenuOf, type MenuExtras } from '../src/away-menu.ts'
import { menuItems, queueMenuItems, thinkingMenuItems } from '../src/panels/menu/state.ts'

// One agent's menu as a phone draws it: the window's own `menuItems`, each item
// told what a press does from away. The list is the window's — what is
// offered, in its order, which are off and why — and these hold that the phone
// carries every item of it, through the verb that does it, and that an item
// it cannot carry out is drawn off with why rather than dropped.

const EXTRAS: MenuExtras = {
  running: true,
  title: 'the migration',
  offers: null,
  models: {
    list: [
      { id: 'anthropic/claude-opus-5', label: 'claude-opus-5' },
      { id: 'anthropic/claude-sonnet-5', label: 'claude-sonnet-5' },
    ],
    current: 'claude-opus-5',
    why: null,
  },
  thinking: 'high',
  levels: thinkingMenuItems('high', ['low', 'medium', 'high']),
  accounts: [
    { id: '', label: '● its own sign-in', note: 'now' },
    { id: 'work', label: '  work' },
  ],
  budgetUsd: null,
}

/** A running agent's window menu. */
function running() {
  return menuItems({ lane: 'app/one/agent', state: 'working' }, 3, null)
}

describe('an agent’s menu, from away', () => {
  it('carries every item of the window’s menu, in its order, and how hard it thinks after its model', () => {
    const items = awayMenuOf(running(), EXTRAS)
    const window = running().map((one) => one.id)
    const model = window.indexOf('model') + 1
    expect(items.map((one) => one.id)).toEqual([
      ...window.slice(0, model),
      'thinking',
      ...window.slice(model),
    ])
  })

  it('carries each through the verb that does it, and the page’s own on the page', () => {
    const acts = Object.fromEntries(awayMenuOf(running(), EXTRAS).map((one) => [one.id, one.act]))
    expect(acts.open).toEqual({ kind: 'page', does: 'open' })
    expect(acts['copy-branch']).toEqual({ kind: 'page', does: 'copy-branch' })
    expect(acts.start).toEqual({ kind: 'verb', verb: 'start' })
    expect(acts.stop).toEqual({ kind: 'verb', verb: 'stop' })
    expect(acts['mark-done']).toEqual({ kind: 'verb', verb: 'done' })
    expect(acts.park).toEqual({ kind: 'verb', verb: 'park' })
    expect(acts.remove).toEqual({ kind: 'verb', verb: 'remove' })
    expect(acts.rename).toEqual({ kind: 'type', verb: 'rename', value: 'the migration' })
    expect(acts.model).toMatchObject({ kind: 'choose', verb: 'model' })
    expect(acts.thinking).toMatchObject({ kind: 'choose', verb: 'thinking' })
    expect(acts.account).toMatchObject({ kind: 'choose', verb: 'account' })
  })

  it('opens each dev server an agent listens on, on the page, and offers none where it serves nothing', () => {
    // The window's item a port, carried to the page as its own press: the
    // away view's preview of that port (`previews.ts`), never a verb.
    const serving = menuItems(
      { lane: 'app/one/agent', state: 'working', servers: [5173, 8080] },
      0,
      null,
    )
    const previews = awayMenuOf(serving, EXTRAS).filter((one) => one.id.startsWith('preview:'))
    expect(previews.map((one) => [one.label, one.note, one.act])).toEqual([
      ['Open preview', ':5173', { kind: 'page', does: 'preview', port: 5173 }],
      ['Open preview', ':8080', { kind: 'page', does: 'preview', port: 8080 }],
    ])
    expect(running().some((one) => one.id.startsWith('preview:'))).toBe(false)
  })

  it('marks the one each list is on as a field, and keeps the window’s word for one it cannot take', () => {
    const items = awayMenuOf(running(), EXTRAS)
    const choices = (id: string) => {
      const act = items.find((one) => one.id === id)?.act
      return act?.kind === 'choose' ? act.choices : []
    }
    expect(choices('model').find((one) => one.current)?.id).toBe('anthropic/claude-opus-5')
    expect(choices('thinking').find((one) => one.current)?.id).toBe('high')
    expect(choices('account')).toEqual([
      { id: '', label: 'its own sign-in', current: true, off: null, note: null },
      { id: 'work', label: 'work', current: false, off: null, note: null },
    ])
  })

  it('opens an agent’s files on the page, where each is edited, rather than an editor at the machine', () => {
    const editor = awayMenuOf(running(), EXTRAS).find((one) => one.id === 'editor')
    expect(editor?.act).toEqual({ kind: 'page', does: 'files' })
    expect(editor?.off).toBeNull()
  })

  it('draws an item it does not know off, with why, and as something Tade may be asked', () => {
    const items = awayMenuOf(
      [...running(), { id: 'somewhere-new', label: 'Somewhere new' }],
      EXTRAS,
    )
    const unknown = items.find((one) => one.id === 'somewhere-new')
    expect(unknown?.act).toEqual({ kind: 'here', asks: true })
    expect(unknown?.off).toContain('machine')
  })

  it('opens an agent’s changes as its own screen, off with the window’s word while it has none', () => {
    const changes = awayMenuOf(running(), EXTRAS).find((one) => one.id === 'changes')
    expect(changes?.act).toEqual({ kind: 'page', does: 'changes' })
    const some = menuItems({ lane: 'demo/fix/agent', state: 'working' }, 3, null)
    const three = awayMenuOf(some, EXTRAS).find((one) => one.id === 'changes')
    expect(three?.off).toBeNull()
    expect(three?.note).toBe('3 files')
    const none = menuItems({ lane: 'demo/fix/agent', state: 'working' }, 0, null)
    expect(awayMenuOf(none, EXTRAS).find((one) => one.id === 'changes')?.off).toBe('none yet')
  })

  it('shares its changes in one press, the page making and copying the link', () => {
    const share = awayMenuOf(running(), EXTRAS).find((one) => one.id === 'share')
    expect(share?.label).toBe('Share its changes')
    expect(share?.act).toEqual({ kind: 'page', does: 'share' })
  })

  it('keeps the window’s own reasons on a stopped agent: no stop, no model', () => {
    const stopped = menuItems({ lane: null, state: 'failed' }, 0, null)
    const items = awayMenuOf(stopped, { ...EXTRAS, running: false, models: null })
    const off = Object.fromEntries(items.map((one) => [one.id, one.off]))
    expect(off.start).toBeNull()
    expect(off.stop).toBe('not running')
    expect(off.model).toBe('not running')
    expect(off.thinking).toBe('not running')
  })

  it('starts it fresh and raises its call cap through `start` and `budget`, as `tade/1` has them', () => {
    const acts = Object.fromEntries(awayMenuOf(running(), EXTRAS).map((one) => [one.id, one.act]))
    expect(acts.fresh).toEqual({ kind: 'verb', verb: 'start', with: { fresh: 'true' } })
    expect(acts.calls).toEqual({ kind: 'verb', verb: 'budget', with: { calls: 'true' } })
  })

  it('offers the "+$10" only where a box holds it to a budget, saying what it may spend now', () => {
    expect(awayMenuOf(running(), EXTRAS).some((one) => one.id === 'budget')).toBe(false)
    const items = awayMenuOf(running(), { ...EXTRAS, budgetUsd: 11.5 })
    expect(items.at(-1)).toEqual({
      id: 'budget',
      label: 'Let it spend $10 more',
      off: null,
      note: 'It may spend $11.50 in all now',
      danger: false,
      divider: false,
      act: { kind: 'verb', verb: 'budget' },
    })
  })

  it('carries queued work’s own menu through the queue’s choices', () => {
    const items = awayMenuOf(queueMenuItems({ state: { kind: 'paused' } }), EXTRAS)
    const acts = Object.fromEntries(items.map((one) => [one.id, one.act]))
    expect(acts['queue-start']).toEqual({ kind: 'verb', verb: 'queue', with: { change: 'start' } })
    expect(acts['queue-resume']).toEqual({
      kind: 'verb',
      verb: 'queue',
      with: { change: 'resume' },
    })
    expect(acts['queue-remove']).toEqual({ kind: 'verb', verb: 'remove' })
  })

  it('carries Wait on… and Retell… through the retell verb, from what the work says now', () => {
    const queued = { was: 'w-1', prompt: 'do the thing', waits: ['app/one', 'app/two'] }
    const items = awayMenuOf(queueMenuItems({ state: { kind: 'paused' } }), { ...EXTRAS, queued })
    const of = (id: string) => items.find((one) => one.id === id)
    expect(of('queue-retell')).toMatchObject({
      off: null,
      act: {
        kind: 'type',
        verb: 'retell',
        value: 'do the thing',
        with: { change: 'told', was: 'w-1' },
        lines: true,
      },
    })
    expect(of('queue-after')).toMatchObject({
      off: null,
      act: {
        kind: 'type',
        verb: 'retell',
        value: 'app/one\napp/two',
        with: { change: 'waits', was: 'w-1' },
        lines: true,
        empty: true,
      },
    })
  })

  it('draws Wait on… and Retell… off, saying so, where the queued work could not be read', () => {
    const items = awayMenuOf(queueMenuItems({ state: { kind: 'paused' } }), EXTRAS)
    for (const id of ['queue-after', 'queue-retell']) {
      const item = items.find((one) => one.id === id)
      expect(item?.off, id).toBe('what it waits on and is told could not be read now')
      expect(item?.act).toMatchObject({ kind: 'type', verb: 'retell' })
    }
  })
})
