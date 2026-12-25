import { describe, expect, it } from 'vitest'
import {
  followed,
  following,
  interruptsSaid,
  pressedOf,
  pressesOf,
  readOf,
  restartAsk,
  runSaid,
  updateAsk,
  versionSaid,
} from '../src/desk/updates.js'
import type { UpdatesState } from '../src/self-update.ts'

// Settings › Updates' words, as the desk draws them (`desk/updates.js`): what
// runs and what is newer, which presses are on and why not, and the confirm
// sheets, which name every thing a restart would interrupt before it does.

const COMMAND = "npm install --global --prefix='/opt/tade-server/node' tade-sh@latest"

function stateWith(over: Partial<UpdatesState> = {}): UpdatesState {
  return {
    boot: 'b1',
    version: '0.9.0',
    from: 'install',
    install: 'a global npm package, at /opt/tade-server/node/lib/node_modules/tade-sh',
    newer: '0.9.1 is out',
    cannotTell: null,
    asked: '2026-12-24T10:00:00.000Z',
    command: COMMAND,
    cannot: null,
    running: null,
    last: null,
    restart: { can: true, why: null },
    interrupts: [],
    ...over,
  }
}

describe('Settings › Updates', () => {
  it('says what runs and what is newer, or why that is not known', () => {
    expect(versionSaid(stateWith())).toBe('Tade 0.9.0 · 0.9.1 is out')
    expect(versionSaid(stateWith({ newer: null }))).toBe('Tade 0.9.0 · the newest')
    expect(versionSaid(stateWith({ newer: null, asked: null, cannotTell: null }))).toBe(
      'Tade 0.9.0 · nobody has asked what is current',
    )
  })

  it('offers no Update while one runs or where nothing can be run, and says why', () => {
    expect(pressesOf(stateWith()).update).toEqual({ on: true, why: null })
    const running = pressesOf(
      stateWith({
        running: {
          by: 'owner',
          command: COMMAND,
          from: '0.9.0',
          at: '2026-12-24T10:00:00.000Z',
          ended: null,
          ok: null,
          code: null,
          to: null,
          output: '',
        },
      }),
    )
    expect(running.update.on).toBe(false)
    expect(running.restart.on).toBe(false)
    const npx = pressesOf(stateWith({ command: null, cannot: 'you ran it with npx' }))
    expect(npx.update).toEqual({
      on: false,
      why: 'Nothing can update this server from here: you ran it with npx.',
    })
    const unit = pressesOf(stateWith({ restart: { can: false, why: 'started by hand' } }))
    expect(unit.restart).toEqual({ on: false, why: 'started by hand' })
  })

  it('names every thing a restart interrupts in its confirm sheet, and says when nothing is', () => {
    expect(interruptsSaid([])).toContain('Nothing')
    const calm = restartAsk(stateWith())
    expect(calm).toMatchObject({ yes: 'Restart', tone: 'primary' })
    const busy = restartAsk(
      stateWith({
        interrupts: [
          { kind: 'turn', what: 'the owner’s Tade, mid-answer' },
          { kind: 'call', what: 'shop/fix’s tade_status, which its agent waits on' },
        ],
      }),
    )
    expect(busy.tone).toBe('danger')
    expect(busy.yes).toBe('Restart and interrupt 2')
    expect(busy.bullets).toContain('Interrupts the owner’s Tade, mid-answer.')
    const update = updateAsk(stateWith())
    expect(update.note).toBe(COMMAND)
    expect(update).toMatchObject({ from: 'Tade 0.9.0', to: '0.9.1 is out' })
  })

  it('says how a run went in one line', () => {
    const run = {
      by: 'owner',
      command: COMMAND,
      from: '0.9.0',
      at: '2026-12-24T10:00:00.000Z',
      ended: '2026-12-24T10:01:00.000Z',
      ok: true,
      code: 0,
      to: '0.9.1',
      output: '',
    }
    expect(runSaid(run)).toBe('2026-12-24 10:00 UTC · owner · updated from 0.9.0 to 0.9.1.')
    expect(runSaid({ ...run, ok: false, code: 243 })).toBe(
      '2026-12-24 10:00 UTC · owner · failed, exit 243.',
    )
  })

  it('reads a refusal as nothing to draw, another answer as trouble, and 200 as the state', () => {
    expect(readOf({ status: 403, json: { why: 'no' } })).toEqual({ hidden: true })
    expect(readOf({ status: 404, json: null })).toEqual({ hidden: true })
    expect(readOf({ status: 500, json: { why: 'it broke' } })).toEqual({ failed: 'it broke' })
    expect(readOf({ status: 502, json: null })).toEqual({ failed: 'The server answered 502.' })
    expect(readOf({ status: 200, json: stateWith() })).toEqual({ state: stateWith() })
  })

  it('takes a 202 for a restart as one to follow through, and a refusal with the list now', () => {
    expect(pressedOf('restart', { status: 202, json: { said: 'Starting again.' } })).toEqual({
      said: 'Starting again.',
      failed: false,
      follow: true,
      restarting: true,
      interrupts: null,
    })
    expect(pressedOf('update', { status: 202, json: { run: {} } })).toMatchObject({
      follow: true,
      restarting: false,
    })
    const list = [{ kind: 'turn' as const, what: 'the owner’s Tade, mid-answer' }]
    expect(
      pressedOf('restart', { status: 409, json: { why: 'counted 1', interrupts: list } }),
    ).toEqual({
      said: 'counted 1',
      failed: true,
      follow: false,
      restarting: false,
      interrupts: list,
    })
  })

  describe('following a restart', () => {
    const start = (restarting = true) =>
      following({ wasBoot: 'b1', since: 0, waitMs: 180_000, restarting })

    it('is over once the server answers as another start of itself', () => {
      const down = followed(start(), { error: new Error('fetch failed') }, 2_000)
      expect(down).toMatchObject({ end: false, said: null, state: null })
      const back = followed(
        down.track,
        { got: { status: 200, json: stateWith({ boot: 'b2', version: '0.9.1' }) } },
        4_000,
      )
      expect(back).toMatchObject({
        end: true,
        failed: false,
        said: 'The server is back, on Tade 0.9.1.',
      })
    })

    it('waits through the same start answering, and a proxy’s 502, while a restart was asked', () => {
      const same = followed(start(), { got: { status: 200, json: stateWith() } }, 2_000)
      expect(same.end).toBe(false)
      const proxy = followed(same.track, { got: { status: 502, json: null } }, 4_000)
      expect(proxy.end).toBe(false)
    })

    it('gives up once the deadline passes, saying what the last read failed with', () => {
      const down = followed(start(), { error: new Error('fetch failed') }, 2_000)
      const late = followed(down.track, { got: { status: 502, json: null } }, 180_000)
      expect(late).toMatchObject({
        end: true,
        failed: true,
        said: 'The server did not come back within 180 seconds: the server answered 502.',
      })
    })

    it('stops once a run ends with nothing to restart, and waits on one that moved Tade', () => {
      const run = {
        by: 'owner',
        command: COMMAND,
        from: '0.9.0',
        at: '2026-12-24T10:00:00.000Z',
        ended: '2026-12-24T10:01:00.000Z',
        ok: true,
        code: 0,
        to: '0.9.0',
        output: '',
      }
      const nothing = followed(
        start(false),
        { got: { status: 200, json: stateWith({ last: run }) } },
        2_000,
      )
      expect(nothing).toMatchObject({ end: true, said: null })
      const moved = followed(
        start(false),
        { got: { status: 200, json: stateWith({ last: { ...run, to: '0.9.1' } }) } },
        2_000,
      )
      expect(moved.end).toBe(false)
    })
  })
})
