import { fileURLToPath } from 'node:url'
import { declarationProblems, type LaneId } from '@tade/core'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { terminal, testAttaching } from './conformance-attaching.ts'
import { LaneClosedError, LaneNotFoundError, type LaneSpec, type WorkspaceDriver } from './port.ts'
import { isRunning, kill, until } from './waiting.ts'

export { isRunning, terminal, until }

// The shared suite every WorkspaceDriver must pass. It exists before the
// second driver does: writing a new driver means importing this, running it,
// and fixing what is red.

export const ECHO_CHILD = fileURLToPath(new URL('./echo-child.js', import.meta.url))

export interface ConformanceOptions {
  /** Lanes the driver reports may include ones other tests created. */
  laneIdPrefix?: string
}

const utf8 = new TextEncoder()
const line = (s: string) => utf8.encode(`${s}\n`)

/**
 * Make a driver attached to a named workspace.
 *
 * The name is the whole point: two calls with the same name must produce two
 * instances looking at the same lanes, because that is what closing Tade and
 * opening it again is. A factory that invents a fresh workspace every call
 * makes adoption untestable, and adoption is how anything survives a restart.
 */
export type DriverFactory = (workspace: string) => WorkspaceDriver | Promise<WorkspaceDriver>

export function testWorkspaceDriver(
  name: string,
  make: DriverFactory,
  opts: ConformanceOptions = {},
): void {
  describe(`WorkspaceDriver: ${name}`, () => {
    let driver: WorkspaceDriver
    let workspace: string
    let n = 0
    const prefix = opts.laneIdPrefix ?? 'conf/t'
    /** A second window onto the same lanes: Tade started again. */
    const reopen = () => make(workspace)

    const spec = (over: Partial<LaneSpec> = {}): LaneSpec => ({
      id: `${prefix}/l${++n}` as LaneId,
      cwd: process.cwd(),
      command: process.execPath,
      args: [ECHO_CHILD],
      cols: 80,
      rows: 24,
      ...over,
    })

    const capture = (id: LaneId, lines = 50) => driver.capture(id, { lines })
    const waitFor = (id: LaneId, text: string) =>
      until(async () => (await capture(id)).includes(text))

    beforeEach(async () => {
      // Fresh per test, so one test's lanes are never another's.
      workspace = `conf-${Math.random().toString(36).slice(2, 10)}`
      driver = await make(workspace)
    })
    afterEach(async () => {
      await driver.shutdown()
    })

    it('says whether this machine can provide it', async () => {
      // The suite is running, so it can: what matters is that the answer is
      // shaped like one you could show somebody, not that it is true here.
      const availability = await driver.available()
      expect(availability.ok).toBe(true)
    })

    it('declares an id and a full capability set', () => {
      expect(driver.id).toBeTruthy()
      for (const key of [
        'detach',
        'remoteAttach',
        'nativeTabs',
        'focus',
        'setTitle',
        'adopt',
        'pointer',
      ]) {
        expect(typeof driver.capabilities[key as 'focus']).toBe('boolean')
      }
    })

    it('declares the programs it needs in a way anything can look up and ask', () => {
      // Declaring none is an answer — a driver that needs nothing of the
      // machine. Declaring one nobody could find or ask is not.
      expect(declarationProblems(driver.programs)).toEqual([])
    })

    it('open → write → capture round-trip', async () => {
      const s = spec()
      const handle = await driver.open(s)
      expect(handle.id).toBe(s.id)
      expect(handle.alive).toBe(true)
      await waitFor(s.id, 'ready')
      await driver.write(s.id, line('hello'))
      await waitFor(s.id, 'got:hello')
    })

    it('capture returns rendered screen state, not escape sequences', async () => {
      const s = spec()
      await driver.open(s)
      await waitFor(s.id, 'ready')
      // Clear screen + reposition: a raw byte log would still contain 'first'.
      await driver.write(s.id, line('first'))
      await waitFor(s.id, 'got:first')
      const text = await capture(s.id)
      expect(text).not.toContain('\u001b[')
    })

    it('keeps colour when asked for a styled capture, and only then', async () => {
      const s = spec()
      await driver.open(s)
      await waitFor(s.id, 'ready')
      await driver.write(s.id, line('paint'))
      await waitFor(s.id, 'bold')
      // Built from a character code: an escape in a regex literal is usually a mistake.
      const ESC = String.fromCharCode(27)
      const plain = await driver.capture(s.id, { lines: 50 })
      const styled = await driver.capture(s.id, { lines: 50, styled: true })
      expect(plain).not.toContain('\u001b[')
      // The window draws a lane the way it looks; a capture that drops the
      // colour draws every agent grey.
      expect(styled).toMatch(new RegExp(`${ESC}\\[[0-9;]*38;5;196[0-9;]*m`))
      expect(styled).toContain('red')
      // Nothing but paint: a cursor move in here would scramble the window.
      expect(styled.replace(new RegExp(`${ESC}\\[[0-9;]*m`, 'g'), '')).not.toContain(ESC)
    })

    it('leaves the gap between two painted blocks unpainted', async () => {
      const s = spec()
      await driver.open(s)
      await waitFor(s.id, 'ready')
      await driver.write(s.id, line('gap'))
      await waitFor(s.id, 'got:gap')
      const styled = await driver.capture(s.id, { lines: 50, styled: true })
      const row = styled.split('\n').find((one) => one.includes('one')) ?? ''
      // The spaces between the blocks carry no ground of their own, so
      // whatever a capture says about them must not be the ground before
      // them: a row of buttons drawn from this would come back as one band of
      // colour with the labels in it.
      const between = /one(.*?)two/s.exec(row)?.[1] ?? ''
      expect(between).toContain('   ')
      // Built from a character code, as above: an escape in a regex literal is
      // usually a mistake, and the linter is right to say so.
      const ESC = String.fromCharCode(27)
      const paint = new RegExp(`${ESC}\\[[0-9;]*m`, 'g')
      expect(between.replace(paint, '')).toMatch(/^ +$/)
      const before = between.slice(0, between.lastIndexOf(' '))
      expect(new RegExp(`${ESC}\\[[0-9;]*48;5;238`).test(before)).toBe(false)
    })

    it('preserves output ordering under rapid writes', async () => {
      const s = spec()
      await driver.open(s)
      await waitFor(s.id, 'ready')
      const words = Array.from({ length: 30 }, (_, i) => `w${i}`)
      await Promise.all(words.map((w) => driver.write(s.id, line(w))))
      await waitFor(s.id, 'got:w29')
      const text = await capture(s.id, 100)
      const seen = text
        .split('\n')
        .flatMap((l) => /got:(w\d+)/.exec(l) ?? [])
        .filter((_, i) => i % 2 === 1)
      expect(seen).toEqual(words)
    })

    it('interleaves concurrent writes at line granularity, never mid-line', async () => {
      const s = spec()
      await driver.open(s)
      await waitFor(s.id, 'ready')
      const a = Array.from({ length: 15 }, (_, i) => `a${i}`)
      const b = Array.from({ length: 15 }, (_, i) => `b${i}`)
      await Promise.all([
        (async () => {
          for (const w of a) await driver.write(s.id, line(w))
        })(),
        (async () => {
          for (const w of b) await driver.write(s.id, line(w))
        })(),
      ])
      await until(async () => {
        const t = await capture(s.id, 200)
        return t.includes('got:a14') && t.includes('got:b14')
      })
      const text = await capture(s.id, 200)
      for (const l of text.split('\n')) {
        if (l.includes('got:')) expect(l.trim()).toMatch(/^got:[ab]\d+$/)
      }
      // Each stream keeps its own order.
      const order = (xs: string[]) => xs.map((w) => text.indexOf(`got:${w}\n`))
      for (const xs of [a, b]) {
        const idx = order(xs).filter((i) => i >= 0)
        expect(idx).toEqual([...idx].sort((x, y) => x - y))
      }
    })

    it('resize does not corrupt the buffer', async () => {
      const s = spec()
      await driver.open(s)
      await waitFor(s.id, 'ready')
      await driver.write(s.id, line('keepme'))
      await waitFor(s.id, 'got:keepme')
      await driver.resize(s.id, 120, 40)
      const handle = await driver.get(s.id)
      expect(handle).toMatchObject({ cols: 120, rows: 40 })
      await until(async () => (await driver.screen(s.id)).rows === 40)
      expect(await capture(s.id)).toContain('got:keepme')
      await driver.write(s.id, line('after'))
      await waitFor(s.id, 'got:after')
    })

    it('setTitle is reflected by list and get', async () => {
      const s = spec()
      await driver.open(s)
      await driver.setTitle(s.id, 'checkout · stripe-v15 · agent')
      expect((await driver.get(s.id))?.title).toBe('checkout · stripe-v15 · agent')
      const listed = (await driver.list()).find((l) => l.id === s.id)
      expect(listed?.title).toBe('checkout · stripe-v15 · agent')
    })

    it('list reports every open lane with relaunch details', async () => {
      const a = spec()
      const b = spec()
      await driver.open(a)
      await driver.open(b)
      const lanes = await driver.list()
      const mine = lanes.filter((l) => l.id === a.id || l.id === b.id)
      expect(mine).toHaveLength(2)
      for (const l of mine) {
        expect(l.spec.cwd).toBe(process.cwd())
        expect(l.spec.command).toBe(process.execPath)
        expect(l.startedAt).toBeGreaterThan(0)
      }
    })

    it('onOutput streams live output and unsubscribes cleanly', async () => {
      const s = spec()
      await driver.open(s)
      const chunks: string[] = []
      const stop = driver.onOutput(s.id, (c) => chunks.push(Buffer.from(c).toString()))
      await driver.write(s.id, line('streamed'))
      await until(() => chunks.join('').includes('got:streamed'))
      stop()
      const before = chunks.length
      await driver.write(s.id, line('afterstop'))
      await waitFor(s.id, 'got:afterstop')
      expect(chunks.length).toBe(before)
    })

    it('onOutput with replay delivers the buffered scrollback first', async () => {
      const s = spec()
      await driver.open(s)
      await driver.write(s.id, line('earlier'))
      await waitFor(s.id, 'got:earlier')
      const seen: string[] = []
      driver.onOutput(s.id, (c) => seen.push(Buffer.from(c).toString()), { replay: true })
      await until(() => seen.join('').includes('got:earlier'))
    })

    // A command that prints and is gone at once is the one whose output is
    // easiest to lose: a driver that starts listening only once the lane is
    // open has nothing to replay, because nothing was caught. tmux attached
    // its pipe that way, and every lane like this one handed over no bytes.
    // Eight at once, because it was load that lost them from slower programs,
    // into a workspace nothing has opened a lane in yet, as a machine starting
    // its agents does, and in before the exit, because whoever is listening
    // stops there.
    it('hands over what a command printed at once, before saying it exited', async () => {
      const quick = Array.from({ length: 8 }, (_, i) =>
        spec({ command: '/bin/sh', args: ['-c', `printf said-${i}-at-once`] }),
      )
      const heard = new Map<LaneId, string>()
      const atExit = new Map<LaneId, string>()
      await Promise.all(
        quick.map(async (s) => {
          await driver.open(s)
          heard.set(s.id, '')
          // Replayed, since it may have printed and gone before this line runs.
          const hear = (c: Uint8Array) =>
            heard.set(s.id, heard.get(s.id) + Buffer.from(c).toString())
          driver.onOutput(s.id, hear, { replay: true })
          driver.onExit(s.id, () => atExit.set(s.id, heard.get(s.id) ?? ''))
        }),
      )
      await until(() => atExit.size === quick.length, { timeout: 15_000 })
      const said = quick.map((s) => atExit.get(s.id))
      expect(said).toEqual(quick.map((_, i) => expect.stringContaining(`said-${i}-at-once`)))
    })

    it('onExit fires with the exit code', async () => {
      const s = spec()
      await driver.open(s)
      await waitFor(s.id, 'ready')
      const exits: Array<{ code: number | null }> = []
      driver.onExit(s.id, (e) => exits.push(e))
      await driver.write(s.id, line('exit'))
      await until(() => exits.length > 0)
      expect(exits[0]?.code).toBe(0)
      const handle = await driver.get(s.id)
      expect(handle).toMatchObject({ alive: false, exitCode: 0 })
    })

    // A command can outlive its own terminal: close the pty, ignore the
    // hangup that follows it, and exit a moment later. A pane is dead the
    // moment its pty closes and what the command exited with is only known
    // once the child has been waited on, which under Ubuntu's tmux is later
    // — so a driver reading the first as the second reports a clean exit as
    // no exit code at all. That is what `null` says here, and it is not what
    // happened: how it ended is a thing to be told, never a thing to assume
    // from a terminal going quiet.
    it('reports the code a command that outlived its terminal exited with', async () => {
      const s = spec({
        command: '/bin/sh',
        args: ['-c', 'trap "" HUP; exec >/dev/null 2>&1 </dev/null; sleep 0.3; exit 7'],
      })
      await driver.open(s)
      const exits: Array<{ code: number | null }> = []
      driver.onExit(s.id, (e) => exits.push(e))
      await until(() => exits.length > 0)
      expect(exits[0]?.code).toBe(7)
      expect(await driver.get(s.id)).toMatchObject({ alive: false, exitCode: 7 })
    })

    testAttaching({ driver: () => driver, spec: () => spec(), waitFor, reopen })

    // A lane closed is a lane that ended, and whoever waits on its exit — the
    // run of an agent stopped by closing its lane — is told, or the run stays
    // listed for ever. Under tmux a killed window leaves no code to read.
    it('close tells whoever waits on the exit, once', async () => {
      const s = spec()
      await driver.open(s)
      await waitFor(s.id, 'ready')
      const exits: Array<{ code: number | null }> = []
      driver.onExit(s.id, (e) => exits.push(e))
      await driver.close(s.id)
      await until(() => exits.length > 0)
      await driver.close(s.id)
      // Its end, not the one after it: opened again, the old listener hears nothing more.
      await driver.open(s)
      const again: unknown[] = []
      driver.onExit(s.id, (e) => again.push(e))
      await driver.close(s.id)
      await until(() => again.length > 0)
      expect(exits).toHaveLength(1)
    })

    it('close is idempotent', async () => {
      const s = spec()
      await driver.open(s)
      await driver.close(s.id)
      await expect(driver.close(s.id)).resolves.not.toThrow()
    })

    it('capture after close throws LaneClosedError', async () => {
      const s = spec()
      await driver.open(s)
      await driver.close(s.id)
      await expect(capture(s.id)).rejects.toBeInstanceOf(LaneClosedError)
    })

    it('write after close throws LaneClosedError', async () => {
      const s = spec()
      await driver.open(s)
      await driver.close(s.id)
      await expect(driver.write(s.id, line('x'))).rejects.toBeInstanceOf(LaneClosedError)
    })

    it('unknown lanes throw LaneNotFoundError, not undefined behaviour', async () => {
      const ghost = `${prefix}/ghost` as LaneId
      await expect(driver.write(ghost, line('x'))).rejects.toBeInstanceOf(LaneNotFoundError)
      await expect(capture(ghost)).rejects.toBeInstanceOf(LaneNotFoundError)
      await expect(driver.resize(ghost, 80, 24)).rejects.toBeInstanceOf(LaneNotFoundError)
      expect(await driver.get(ghost)).toBeNull()
    })

    it('rejects a duplicate lane id', async () => {
      const s = spec()
      await driver.open(s)
      await expect(driver.open(s)).rejects.toThrow()
    })

    // An agent stopped and started again, or one that crashed and is opened
    // where it left off, is the same lane under the same name. Refusing that
    // id for the life of the window made the second start fail.
    it('opens a lane again under the id of one that was closed', async () => {
      const s = spec()
      await driver.open(s)
      await driver.close(s.id)
      const again = await driver.open(s)
      expect(again.alive).toBe(true)
      await waitFor(s.id, 'ready')
      await driver.write(s.id, line('again'))
      await waitFor(s.id, 'got:again')
    })

    it('opens a lane again under the id of one whose process exited', async () => {
      const s = spec()
      await driver.open(s)
      await waitFor(s.id, 'ready')
      const exits: Array<{ code: number | null }> = []
      driver.onExit(s.id, (e) => exits.push(e))
      await driver.write(s.id, line('exit'))
      await until(() => exits.length > 0)
      const again = await driver.open(s)
      expect(again.alive).toBe(true)
      await driver.write(s.id, line('back'))
      await waitFor(s.id, 'got:back')
      // What listened to the old process does not hear the new one end.
      await driver.write(s.id, line('exit'))
      await until(async () => (await driver.get(s.id))?.alive === false)
      expect(exits).toHaveLength(1)
    })

    it('reports a failed launch instead of a phantom lane', async () => {
      const s = spec({ command: '/nonexistent/binary-xyz' })
      await expect(driver.open(s)).rejects.toThrow()
      expect(await driver.get(s.id)).toBeNull()
    })

    it('a lane runs in its own working directory', async () => {
      const s = spec({ cwd: '/tmp', args: [ECHO_CHILD] })
      const handle = await driver.open(s)
      expect(handle.spec.cwd).toBe('/tmp')
      await waitFor(s.id, 'ready')
    })

    it('capture honours the requested number of lines', async () => {
      const s = spec()
      await driver.open(s)
      await waitFor(s.id, 'ready')
      for (let i = 0; i < 12; i++) await driver.write(s.id, line(`n${i}`))
      await waitFor(s.id, 'got:n11')
      const few = await capture(s.id, 3)
      expect(few.split('\n').filter((l) => l.trim()).length).toBeLessThanOrEqual(3)
      expect(few).toContain('got:n11')
    })

    // A page further back reads a stretch of a lane's lines, and says which
    // they are by counting from the first one kept.
    it('reads a stretch of its lines, the newest or further back, and says which they are', async () => {
      const s = spec()
      await driver.open(s)
      await waitFor(s.id, 'ready')
      for (let i = 0; i < 60; i++) await driver.write(s.id, line(`n${i}`))
      await waitFor(s.id, 'got:n59')
      const whole = (await capture(s.id, 1_000)).split('\n')
      const newest = await driver.piece(s.id, { lines: 10 })
      expect(newest.rows).toEqual(whole.slice(-10))
      expect(newest.from).toBe(whole.length - 10)
      expect(newest.screen.lines).toBe(whole.length)
      expect(newest.screen).toEqual(await driver.screen(s.id))
      const back = await driver.piece(s.id, { lines: 10, before: newest.from })
      expect(back.from).toBe(newest.from - 10)
      expect(back.rows).toEqual(whole.slice(-20, -10))
      const first = await driver.piece(s.id, { lines: 10, before: 4 })
      expect(first.from).toBe(0)
      expect(first.rows).toEqual(whole.slice(0, 4))
      expect((await driver.piece(s.id, { lines: 10, before: 0 })).rows).toEqual([])
      const more = await driver.piece(s.id, { lines: 1_000 })
      expect(more.from).toBe(0)
      expect(more.rows).toEqual(whole)
    })

    it('reads a stretch with its colour where that is asked for', async () => {
      const s = spec()
      await driver.open(s)
      await waitFor(s.id, 'ready')
      await driver.write(s.id, line('paint'))
      await waitFor(s.id, 'bold')
      const at = async (styled: boolean) =>
        (await driver.piece(s.id, { lines: 50, styled })).rows.join('\n')
      await until(async () => (await at(true)).includes(String.fromCharCode(27)))
      expect(await at(false)).not.toContain(String.fromCharCode(27))
    })

    it('reads nothing of a lane that printed nothing, wherever it is asked to', async () => {
      const s = spec({ command: '/bin/sh', args: ['-c', 'exec sleep 60'] })
      await driver.open(s)
      const screen = await driver.screen(s.id)
      expect(screen.lines).toBe(0)
      for (const before of [undefined, 0, 5, 500]) {
        const piece = await driver.piece(s.id, { lines: 10, before })
        expect(piece, `before ${before}`).toEqual({ from: 0, rows: [], screen })
      }
    })

    // A page may ask with a number from before the lane was cleared, or from a
    // look that is old: it is never answered with lines that are not there.
    it('reads to the ends of its lines and never past them', async () => {
      const s = spec()
      await driver.open(s)
      await waitFor(s.id, 'ready')
      for (let i = 0; i < 40; i++) await driver.write(s.id, line(`n${i}`))
      await waitFor(s.id, 'got:n39')
      const whole = (await capture(s.id, 1_000)).split('\n')
      const screen = await driver.screen(s.id)
      const newest = { from: whole.length - 10, rows: whole.slice(-10), screen }
      for (const before of [whole.length, whole.length + 1, whole.length + 900]) {
        const piece = await driver.piece(s.id, { lines: 10, before })
        expect(piece, `before ${before}`).toEqual(newest)
      }
      const oldest = await driver.piece(s.id, { lines: 900, before: 5 })
      expect(oldest).toEqual({ from: 0, rows: whole.slice(0, 5), screen })
      const above = await driver.piece(s.id, { lines: 10, before: -3 })
      expect(above).toEqual({ from: 0, rows: [], screen })
      const none = await driver.piece(s.id, { lines: 0, before: 5 })
      expect(none).toEqual({ from: 5, rows: [], screen })
    })

    it('reads the same lines after it was resized, with the new size beside them', async () => {
      const s = spec()
      await driver.open(s)
      await waitFor(s.id, 'ready')
      for (let i = 0; i < 40; i++) await driver.write(s.id, line(`n${i}`))
      await waitFor(s.id, 'got:n39')
      const back = await driver.piece(s.id, { lines: 10, before: 20 })
      await driver.resize(s.id, 60, 10)
      await waitFor(s.id, 'size 60x10')
      const after = await driver.piece(s.id, { lines: 10, before: 20 })
      expect(after.rows).toEqual(back.rows)
      expect(after.from).toBe(back.from)
      expect(after.screen.rows).toBe(10)
      const newest = await driver.piece(s.id, { lines: 10 })
      expect(newest.rows.at(-1)).toBe('size 60x10')
      expect(newest.screen).toEqual(await driver.screen(s.id))
    })

    it('is still read after what ran in it ended, and not once it was closed', async () => {
      const s = spec()
      await driver.open(s)
      await waitFor(s.id, 'ready')
      for (let i = 0; i < 40; i++) await driver.write(s.id, line(`n${i}`))
      await waitFor(s.id, 'got:n39')
      const back = await driver.piece(s.id, { lines: 10, before: 20 })
      await driver.write(s.id, line('exit'))
      await until(async () => (await driver.get(s.id))?.alive === false)
      const after = await driver.piece(s.id, { lines: 10, before: 20 })
      expect(after.rows).toEqual(back.rows)
      const whole = (await capture(s.id, 1_000)).split('\n')
      expect((await driver.piece(s.id, { lines: 10 })).rows).toEqual(whole.slice(-10))
      await driver.close(s.id)
      await expect(driver.piece(s.id, { lines: 10 })).rejects.toBeInstanceOf(LaneClosedError)
      const ghost = `${prefix}/ghost` as LaneId
      await expect(driver.piece(ghost, { lines: 10 })).rejects.toBeInstanceOf(LaneNotFoundError)
    })

    // A window draws a scrollbar and a cursor from these two numbers, and
    // nothing in the captured text can tell it either: how far back the lane
    // goes, and where what you type lands in what it just drew.
    it('says how far back it can be read, and where typing appears', async () => {
      const s = spec()
      await driver.open(s)
      await waitFor(s.id, 'ready')
      const first = await driver.screen(s.id)
      expect(first.lines).toBeGreaterThan(0)
      for (let i = 0; i < 40; i++) await driver.write(s.id, line(`n${i}`))
      await waitFor(s.id, 'got:n39')
      const after = await driver.screen(s.id)
      // Forty lines printed is forty lines further back to read, whatever the
      // screen is tall: a depth that stops at the screen is a scrollbar that lies.
      expect(after.lines).toBeGreaterThan(first.lines + 30)
      // Asked for more lines than there are, a capture returns exactly that many.
      expect((await capture(s.id, 1_000)).split('\n').length).toBe(after.lines)
      // The child prints whole lines, so it leaves the cursor at the start of
      // the empty row under the last of them — the row a capture leaves out.
      expect(after.cursor.column).toBe(0)
      expect(after.cursor.back).toBe(-1)
      // A prompt drawn without a newline: typing lands on the last line captured.
      await driver.write(s.id, line('prompt'))
      await until(async () => (await driver.screen(s.id)).cursor.back === 0)
      const typing = await driver.screen(s.id)
      expect(typing.cursor).toEqual({ back: 0, column: 2 })
    })

    // A full-screen program draws a rectangle, and the window draws that
    // rectangle into a pane of the same height. What it left blank is part of
    // it — the space under a short menu, the gap above a status bar, the blank
    // last line every full-screen editor keeps — because on the alternate
    // screen there is no scrollback for anything else to be.
    //
    // Cropped to its last non-blank row instead, a capture comes back shorter
    // than the pane, and shorter by a different amount every frame as the
    // content changes: the picture slides up and down under itself, and the
    // cursor is reported *below* the last row returned. Both drivers did this,
    // and every fixture here was kinder than a real one — `screen` leaves
    // twenty-three rows blank and nothing asked how many came back.
    it('captures a program that took the screen as the whole rectangle it drew', async () => {
      const s = spec({ rows: 24 })
      await driver.open(s)
      await waitFor(s.id, 'ready')
      await driver.write(s.id, line('screen'))
      await waitFor(s.id, 'own screen')
      await until(async () => (await driver.screen(s.id)).scrolling === 'lane')

      // One line of content at the top; the rest of the rectangle is blank and
      // is still the rectangle.
      const drawn = await capture(s.id, 24)
      expect(drawn.split('\n')).toHaveLength(24)
      expect(drawn).toContain('own screen')

      const view = await driver.screen(s.id)
      expect(view.lines).toBe(24)
      // Where typing lands is somewhere in what was captured. Below it is not
      // a place: it is the arithmetic of a cropped screen showing through.
      expect(view.cursor.back).toBeGreaterThanOrEqual(0)
      expect(view.cursor.back).toBeLessThan(24)
    })

    // Who scrolls a lane is the program in it to decide, and the only way to
    // know is to ask the lane: a window that guessed from what it launched
    // would be wrong the moment somebody opened an editor in a shell.
    it('says whose the scrolling is, and it is the window until a program says otherwise', async () => {
      const s = spec()
      await driver.open(s)
      await waitFor(s.id, 'ready')
      // A program that prints keeps what it printed: those lines are the
      // window's to move.
      expect((await driver.screen(s.id)).scrolling).toBe('window')

      // One that takes the whole screen and asks for the mouse keeps nothing
      // above it, and answers the wheel itself.
      await driver.write(s.id, line('screen'))
      await waitFor(s.id, 'own screen')
      await until(async () => (await driver.screen(s.id)).scrolling === 'lane')
    })

    it('a program that took the screen and wants no mouse is nobody to scroll', async () => {
      const s = spec()
      await driver.open(s)
      await waitFor(s.id, 'ready')
      await driver.write(s.id, line('quiet'))
      await waitFor(s.id, 'own screen, no mouse')
      await until(async () => (await driver.screen(s.id)).scrolling === 'nobody')
      // And nothing the pointer does over it is its either.
      expect((await driver.screen(s.id)).pointing).toBe('nobody')
    })

    // The whole point of knowing whose the scrolling is: handing it over.
    it('turns the wheel in a lane that asked for the mouse, and in no other', async () => {
      const s = spec()
      await driver.open(s)
      await waitFor(s.id, 'ready')
      if (!driver.capabilities.pointer) {
        await expect(driver.wheel(s.id, { rows: -1, column: 4, row: 2 })).rejects.toThrow()
        return
      }
      // Nothing at all to a program that never asked: what it cannot read as
      // a pointer it reads as somebody typing at it.
      await driver.wheel(s.id, { rows: -1, column: 4, row: 2 })
      await driver.write(s.id, line('mark'))
      await waitFor(s.id, 'got:mark')
      expect(await capture(s.id)).not.toContain('saw:<')

      await driver.write(s.id, line('screen'))
      await waitFor(s.id, 'own screen')
      // Three rows is three reports: a report says the wheel moved, never how
      // far, so how far is said by how many.
      await driver.wheel(s.id, { rows: -3, column: 4, row: 2 })
      await until(async () => (await capture(s.id)).split('saw:<').length - 1 === 3)
      // Zero-based here, one-based on the wire, and up is the first button.
      expect(await capture(s.id)).toContain('saw:<64;5;3M')
    })

    // Whose the scrolling is and how much of the pointer a lane wants are two
    // questions, and one lane answers them differently: an agent that prints
    // its conversation keeps every line of it — the scrolling is the window's
    // — and still wants the click that opens one.
    it('says how much of the pointer the program asked for', async () => {
      const s = spec()
      await driver.open(s)
      await waitFor(s.id, 'ready')
      // A program that never asked. Nothing the pointer does is its.
      expect((await driver.screen(s.id)).pointing).toBe('nobody')

      // One that asked about movement as well as presses: it selects for
      // itself, so a drag over it is its own.
      //
      // Unless this driver cannot hand a lane the pointer at all, and then it
      // must say nobody wants it however loudly the program asks. A window
      // told otherwise hands over every click in that pane, `point` throws
      // where `capabilities.pointer` is false, and what a person sees is a
      // control that does nothing for ever with nothing anywhere saying why.
      await driver.write(s.id, line('screen'))
      await waitFor(s.id, 'own screen')
      const wanted = driver.capabilities.pointer ? 'drag' : 'nobody'
      await until(async () => (await driver.screen(s.id)).pointing === wanted)
    })

    // The whole point of knowing how much of the pointer a lane wants: a
    // control it drew that a person can press.
    it('tells a lane what the pointer did, and only as much as it asked for', async () => {
      const s = spec()
      await driver.open(s)
      await waitFor(s.id, 'ready')
      const press = { did: 'press', button: 'left', column: 4, row: 2 } as const
      if (!driver.capabilities.pointer) {
        await expect(driver.point(s.id, press)).rejects.toThrow()
        return
      }
      // Nothing at all to a program that never asked: what it cannot read as
      // a pointer it reads as somebody typing at it.
      await driver.point(s.id, press)
      await driver.write(s.id, line('mark'))
      await waitFor(s.id, 'got:mark')
      expect(await capture(s.id)).not.toContain('saw:<')

      await driver.write(s.id, line('screen'))
      await waitFor(s.id, 'own screen')
      await until(async () => (await driver.screen(s.id)).pointing === 'drag')
      // Pressed, dragged, let go. Zero-based here, one-based on the wire;
      // movement counts 32 above the button it is holding, and a release says
      // which button it was, which is the whole reason a program asks to be
      // told in this encoding rather than the old one.
      await driver.point(s.id, press)
      await until(async () => (await capture(s.id)).includes('saw:<0;5;3M'))
      await driver.point(s.id, { did: 'drag', button: 'left', column: 6, row: 3 })
      await until(async () => (await capture(s.id)).includes('saw:<32;7;4M'))
      await driver.point(s.id, { did: 'release', button: 'left', column: 6, row: 3 })
      await until(async () => (await capture(s.id)).includes('saw:<0;7;4m'))
    })

    it('says a program that asked only about presses wants no movement, and sends it none', async () => {
      const s = spec()
      await driver.open(s)
      await waitFor(s.id, 'ready')
      await driver.write(s.id, line('presses'))
      await waitFor(s.id, 'presses only')
      if (!driver.capabilities.pointer) {
        expect((await driver.screen(s.id)).pointing).toBe('nobody')
        return
      }
      await until(async () => (await driver.screen(s.id)).pointing === 'press')
      // The press and the release reach it; the drag between them does not,
      // because it never asked and would read the report as typing.
      await driver.point(s.id, { did: 'press', button: 'left', column: 1, row: 1 })
      await driver.point(s.id, { did: 'drag', button: 'left', column: 2, row: 1 })
      await driver.point(s.id, { did: 'release', button: 'left', column: 2, row: 1 })
      await until(async () => (await capture(s.id)).includes('saw:<0;3;2m'))
      const said = await capture(s.id)
      expect(said).toContain('saw:<0;2;2M')
      expect(said).not.toContain('saw:<32;')
    })

    // A program that never asked for bracketed paste reads the markers as
    // keys: nano printed `~text~`. So a paste is wrapped exactly while the
    // program has it on, as it says in its own output, and a line break in an
    // unwrapped one is Enter rather than ctrl+j.
    it('pastes wrapped only while the program has bracketed paste on', async () => {
      const s = spec()
      await driver.open(s)
      await waitFor(s.id, 'ready')
      await driver.paste(s.id, 'one\n')
      await waitFor(s.id, 'got:one')
      expect(await capture(s.id)).not.toContain('paste')

      await driver.write(s.id, line('bracketed'))
      await waitFor(s.id, 'got:bracketed')
      // The mode is written before the line that says so, so it is on by now.
      await driver.paste(s.id, 'two')
      await driver.write(s.id, line(''))
      await waitFor(s.id, 'got:[paste:two:paste]')

      await driver.write(s.id, line('unbracketed'))
      await waitFor(s.id, 'got:unbracketed')
      await driver.paste(s.id, 'three\r\nfour\n')
      await waitFor(s.id, 'got:four')
      const said = await capture(s.id)
      expect(said).toContain('got:three')
      expect(said.split('got:unbracketed')[1]).not.toContain('paste')
    })

    // A lane Tade draws itself lights its input box while it has the window's keyboard, and is
    // told by a focus report. To a program that never asked, the report is keys — a shell prints
    // `[I` — so it is sent only once the program turned mode 1004 on; and told before it asked,
    // it is told again the moment it does, as a terminal would.
    it('tells a lane it has the keyboard only once its program asked to be told', async () => {
      const s = spec()
      await driver.open(s)
      await waitFor(s.id, 'ready')
      await driver.keyboard(s.id, true)
      await driver.write(s.id, line('before'))
      await waitFor(s.id, 'got:before')
      expect(await capture(s.id)).not.toContain('focus:')

      await driver.write(s.id, line('focus'))
      await waitFor(s.id, 'focus:in')
      await driver.keyboard(s.id, false)
      await waitFor(s.id, 'focus:out')
      await driver.keyboard(s.id, true)
      await until(async () => (await capture(s.id)).split('focus:in').length === 3)
    })

    // ctrl+k is Search at a shell's prompt and nano's cut inside nano, and
    // what tells the two apart is the alternate screen: so a driver says
    // whether the program in a lane is on it, as it is now, both ways.
    it('says whether the program has taken the whole screen', async () => {
      const s = spec()
      await driver.open(s)
      await waitFor(s.id, 'ready')
      expect(await driver.fullScreen(s.id)).toBe(false)
      await driver.write(s.id, line('quiet'))
      await waitFor(s.id, 'got:quiet')
      // The mode is written before the line that says so, so it is on by now.
      expect(await driver.fullScreen(s.id)).toBe(true)
      await driver.write(s.id, line('normal'))
      await waitFor(s.id, 'got:normal')
      expect(await driver.fullScreen(s.id)).toBe(false)
    })

    // Closing Tade and opening it again is the ordinary case, not the
    // exceptional one, so a driver whose lanes outlive us has to be able to
    // walk back into them: finding a lane is worth nothing if the handle it
    // returns cannot then be written to.
    it('a new instance adopts lanes it did not open, and can drive them', async () => {
      if (!driver.capabilities.adopt) return
      const s = spec()
      await driver.open(s)
      await waitFor(s.id, 'ready')

      // Deliberately not `shutdown()`: this is Tade going away, not the
      // lanes being closed.
      const reopened = await reopen()
      try {
        const found = await reopened.adopt({})
        expect(found.map((h) => h.id)).toContain(s.id)
        // The spec survives the round trip, or a relaunch has nothing to use.
        const handle = found.find((h) => h.id === s.id)!
        expect(handle.spec.command).toBe(s.command)
        expect(handle.alive).toBe(true)

        await reopened.write(s.id, line('after'))
        await until(async () => (await reopened.capture(s.id, { lines: 50 })).includes('got:after'))
      } finally {
        await reopened.shutdown()
      }
    })

    // `detach: true` is a promise to the user that closing Tade does not stop
    // their agents. This is where that promise is kept or broken.
    it('detach lets go of lanes without ending them', async () => {
      const s = spec()
      await driver.open(s)
      await waitFor(s.id, 'ready')
      const pid = (await driver.get(s.id))?.pid ?? null

      await driver.detach()
      try {
        if (!driver.capabilities.detach) return
        // Still running, and not because we are still holding it: this is a
        // process that outlived the thing that started it. A driver whose
        // lanes are not this machine's processes (a box's) has no pid to give,
        // and is held to it below, by the lane still answering.
        if (pid !== null) expect(isRunning(pid)).toBe(true)

        const reopened = await reopen()
        try {
          const found = await reopened.adopt({})
          expect(found.find((h) => h.id === s.id)?.alive).toBe(true)
          await reopened.write(s.id, line('outlived'))
          await until(async () =>
            (await reopened.capture(s.id, { lines: 50 })).includes('got:outlived'),
          )
        } finally {
          await reopened.shutdown()
        }
      } finally {
        // Detaching means nothing owns this lane any more, so the test has to
        // clean up after itself rather than leaving a process behind.
        if (pid) kill(pid)
      }
    })

    it('shutdown ends lanes, unlike detach', async () => {
      const s = spec()
      await driver.open(s)
      await waitFor(s.id, 'ready')
      const pid = (await driver.get(s.id))?.pid
      await driver.shutdown()
      if (pid) await until(() => !isRunning(pid))
      // However its lanes are run, none is left for Tade opened again to find.
      if (!driver.capabilities.adopt) return
      const reopened = await reopen()
      try {
        expect((await reopened.adopt({})).map((h) => h.id)).not.toContain(s.id)
      } finally {
        await reopened.shutdown()
      }
    })

    it('adopting twice does not produce the same lane twice', async () => {
      if (!driver.capabilities.adopt) return
      const s = spec()
      await driver.open(s)
      await waitFor(s.id, 'ready')
      const reopened = await reopen()
      try {
        await reopened.adopt({})
        // The second pass has nothing new to report: the lane is already held.
        expect((await reopened.adopt({})).map((h) => h.id)).not.toContain(s.id)
        expect((await reopened.list()).filter((h) => h.id === s.id)).toHaveLength(1)
      } finally {
        await reopened.shutdown()
      }
    })

    it('unsupported capabilities fail loudly rather than silently', async () => {
      const s = spec()
      await driver.open(s)
      if (!driver.capabilities.focus) {
        await expect(driver.focus(s.id)).rejects.toThrow()
      } else {
        await expect(driver.focus(s.id)).resolves.not.toThrow()
      }
    })
  })
}
