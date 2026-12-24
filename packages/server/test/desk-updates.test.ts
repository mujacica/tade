import { describe, expect, it } from 'vitest'
import {
  interruptsSaid,
  pressesOf,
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
})
