import { EventEmitter } from 'node:events'
import { createRequire } from 'node:module'
import { resetCapabilitiesCache } from '@earendil-works/pi-tui/dist/terminal-image.js'
import { describe, expect, it } from 'vitest'
import {
  BANNER_MARK,
  BANNER_SAYS,
  BEHIND_CALL,
  bannerSettled,
  callOf,
  doing,
  doneAt,
  drawn,
  emptyScreen,
  entryLines,
  frame,
  NOTHING_TYPED,
  Painter,
  paintFor,
  plainOf,
  replayed,
  runSummary,
  type Screen,
  signalled,
  TICK_MS,
  toggled,
  took,
  withBanner,
  withStatus,
  wrapped,
} from '../src/draw.ts'
import { markdownLines } from '../src/markdown.ts'
import { LaneTerminal } from '../src/terminal.ts'

// What a durable agent's lane shows — held without a terminal: who said what, a run of calls
// folded to a line with its failures kept, what it is doing now and for how long, the figures under the box, and what a frame
// writes to the terminal, counted.

const plain = paintFor(false)

function play(steps: ((screen: Screen) => Screen)[], cwd = '/w'): Screen {
  return steps.reduce((screen, step) => step(screen), emptyScreen(cwd))
}

const call =
  (id: string, tool: string, input: unknown, at = 0) =>
  (s: Screen) =>
    signalled(s, { type: 'tool_call', callId: id, tool, input }, at)
const result =
  (id: string, ok: boolean, summary: string, at = 0) =>
  (s: Screen) =>
    signalled(s, { type: 'tool_result', callId: id, ok, summary }, at)

/** Everything on screen, as text: what was printed for good, then what is drawn in place. */
function shown(screen: Screen, now = 0, width = 70): string[] {
  const { print, live } = frame(screen, width, 200, plain, now)
  return plainOf([...print, ...live])
}

describe('a lane’s conversation', () => {
  it('sets what was asked apart from what was answered, and says whose the words were', () => {
    const screen = play([
      (s) => drawn(s, { kind: 'you', text: 'fix the login test' }),
      (s) => drawn(s, { kind: 'typed', text: 'and the signup one' }),
      (s) => signalled(s, { type: 'message', text: 'Both, then.' }, 0),
    ])
    const lines = shown(screen)
    expect(lines.slice(0, 7)).toEqual([
      ' ◆ from Tade',
      ' ❯ fix the login test',
      '',
      ' ❯ and the signup one · not read yet',
      '',
      '● Both, then.',
      '',
    ])
    // Painted on the raised band, edge to edge, so the eye finds them.
    const colour = entryLines(screen.entries[0] as never, 40, paintFor(true), 0)
    expect(colour.every((line) => line.startsWith('\x1b[48;5;236m'))).toBe(true)
  })

  it('draws what was typed at once, and once: the agent having it only takes the mark off', () => {
    let screen = play([(s) => drawn(s, { kind: 'typed', text: 'still going?' })])
    screen = drawn(screen, { kind: 'you', text: 'still going?' })
    const lines = shown(screen)
    expect(lines.filter((line) => line.includes('still going?'))).toEqual([' ❯ still going?'])
  })

  it('draws a steer the moment the lane has it, mid-call, and confirms it in place once read', () => {
    let screen = play([
      (s) => signalled(s, { type: 'turn_started' }, 0),
      call('c1', 'bash', { command: 'sleep 600' }),
      (s) => drawn(s, { kind: 'sending', text: 'your fix is live' }),
    ])
    // Drawn at once, under Tade's band, while the call is still running — and said to wait for
    // that call, with the key that does not wait: "not read yet" alone looked like being ignored.
    let lines = shown(screen, 1_000, 100)
    expect(lines).toContain(' ◆ from Tade')
    expect(lines).toContain(` ❯ your fix is live · ${BEHIND_CALL}`)
    // The call ends and the agent reads it: the same words, confirmed, and never twice.
    screen = result('c1', true, '', 2_000)(screen)
    screen = drawn(screen, { kind: 'you', text: 'your fix is live' }, 2_000)
    lines = shown(screen, 2_000)
    expect(lines.filter((line) => line.includes('your fix is live'))).toEqual([
      ' ❯ your fix is live',
    ])
    expect(lines.filter((line) => line.includes('from Tade'))).toHaveLength(1)
  })

  it('says what the call it is writing is about to do, and the words before it are whole', () => {
    const words = play([
      (s) => signalled(s, { type: 'turn_started' }, 0),
      (s) => signalled(s, { type: 'message_delta', text: 'Adding to it.' }, 0),
    ])
    expect(shown(words, 4_000).join('\n')).toContain('Answering')
    const lines = shown(doing(words, { next: 'bash' }), 4_000).join('\n')
    expect(lines).toContain('Adding to it.')
    expect(lines).toContain('About to run a command · 4s')
    expect(lines).not.toContain('Answering')
  })

  it('keeps what the agent was saying whole round a steer it has not read yet', () => {
    const screen = play([
      (s) => signalled(s, { type: 'turn_started' }, 0),
      (s) => signalled(s, { type: 'message_delta', text: 'Looking at ' }, 0),
      (s) => drawn(s, { kind: 'sending', text: 'stop there' }),
      (s) => signalled(s, { type: 'message_delta', text: 'the deploy.' }, 0),
      (s) => signalled(s, { type: 'message', text: 'Looking at the deploy.' }, 0),
    ])
    const lines = shown(screen)
    expect(lines.filter((line) => line.includes('Looking at'))).toEqual([
      '● Looking at the deploy.',
    ])
  })

  it('says so, in words, when a steer will never reach the agent', () => {
    const screen = play([
      (s) => drawn(s, { kind: 'sending', text: 'go on' }),
      (s) => drawn(s, { kind: 'unsent', text: 'go on' }),
    ])
    expect(shown(screen)).toContain(' ❯ go on · never reached the agent')
    expect(shown(screen).join('\n')).not.toContain('not read yet')
  })

  it('wraps a long steer like any long message, the mark on its last line', () => {
    const words = 'the deploy is live now, so count the untagged writes again '.repeat(3).trim()
    const screen = play([(s) => drawn(s, { kind: 'sending', text: words })])
    const lines = plainOf(entryLines(screen.entries[0] as never, 40, plain, 0)).map((line) =>
      line.trimEnd(),
    )
    expect(lines[0]).toBe(' ◆ from Tade')
    expect(lines.length).toBeGreaterThan(3)
    expect(lines.every((line) => line.length <= 40)).toBe(true)
    expect(lines.at(-1)).toMatch(/not read yet$/)
    expect(lines.join(' ').replace(/\s+/g, ' ')).toContain('untagged writes again the deploy')
  })

  it('renders an answer’s markdown rather than printing its marks', () => {
    const screen = play([
      (s) =>
        signalled(
          s,
          {
            type: 'message',
            text: '**What happened:** `3d0d8169d` moved.\n\n- one\n- two\n\n```ts\nconst x = 1\n```',
          },
          0,
        ),
    ])
    const lines = shown(screen)
    expect(lines[0]).toBe('● What happened: 3d0d8169d moved.')
    expect(lines).toContain('  - one')
    expect(lines).toContain('    const x = 1')
    expect(lines.join('\n')).not.toMatch(/\*\*|```/)
  })

  it('wraps a list item under its own text, and never breaks a code span that fits', () => {
    const lines = plainOf(
      markdownLines(
        '- an item long enough to wrap onto a second line\n\nrun `pnpm exec biome check` now',
        30,
        false,
      ),
    )
    expect(lines[0]).toMatch(/^- an item/)
    expect(lines[1]).toMatch(/^ {2}\S/)
    expect(lines.some((line) => line.includes('pnpm exec biome check'))).toBe(true)
  })

  it("prints a link's address for the window to find, even in a terminal that takes OSC 8", () => {
    // The window reads the lane back as cells, which keep no link: an OSC 8 hyperlink would
    // arrive as coloured words with nowhere to go. Ghostty says it takes them.
    const was = process.env.TERM_PROGRAM
    process.env.TERM_PROGRAM = 'ghostty'
    resetCapabilitiesCache()
    try {
      const [line] = markdownLines('see [the docs](https://example.com/docs) now', 80, true)
      expect(line).not.toContain('\x1b]8;')
      expect(plainOf([line ?? ''])).toEqual(['see the docs (https://example.com/docs) now'])
    } finally {
      if (was === undefined) delete process.env.TERM_PROGRAM
      else process.env.TERM_PROGRAM = was
      resetCapabilitiesCache()
    }
  })

  it('folds a run of calls to one line, and never folds a failure away', () => {
    const screen = play([
      (s) => signalled(s, { type: 'turn_started' }, 0),
      call('a', 'read', { path: '/w/src/login.ts' }, 0),
      result('a', true, 'export function login() {}', 100),
      call('b', 'bash', { command: 'pnpm test' }, 1_000),
      result('b', false, 'FAIL test/login.test.ts\n  expected 1 to be 2\n  at line 4', 8_000),
      call(
        'c',
        'edit',
        { path: '/w/src/login.ts', edits: [{ oldText: 'a\nb', newText: 'c' }] },
        9_000,
      ),
      result('c', true, 'ok', 9_500),
      (s) => signalled(s, { type: 'message', text: 'Fixed.' }, 10_000),
    ])
    const lines = shown(screen, 10_000, 90)
    expect(lines.slice(0, 5)).toEqual([
      '  Read login.ts, ran 1 command, edited login.ts · +1 −2 · 1 failed · 9s',
      '    ✗ Ran the tests',
      '      FAIL test/login.test.ts',
      '        expected 1 to be 2',
      '',
    ])
    expect(lines[5]).toBe('● Fixed.')
  })

  it('lays every call out with what it said and changed, folded again with the same key', () => {
    const folded = play([
      call('a', 'read', { path: '/w/src/a.ts' }),
      result('a', true, 'one\ntwo'),
      call('b', 'edit', { path: '/w/src/a.ts', edits: [{ oldText: 'old', newText: 'new' }] }),
      result('b', true, 'ok'),
    ])
    const open = toggled(folded)
    expect(open.printed).toBe(0)
    expect(shown(open).slice(0, 6)).toEqual([
      '  ✓ Read src/a.ts',
      '    │ one',
      '    │ two',
      '  ✓ Edited src/a.ts  +1 −1',
      '    │ - old',
      '    │ + new',
    ])
    expect(shown(toggled(open))[0]).toBe('  Read a.ts, edited a.ts · +1 −1')
  })

  it('says one call by what it was for, never its raw command or its arguments as JSON', () => {
    const one = callOf('x', 'bash', { command: 'cat > a <<EOF\nline\nEOF' }, 0, '/w')
    expect(runSummary([{ ...one, state: 'ok' }])).toBe('Wrote a')
    expect(runSummary([callOf('y', 'tade_done', { summary: 'did it' }, 0, '/w')])).toBe(
      'Saying it is finished: did it',
    )
  })
})

describe('what it is doing now', () => {
  it('says what is running and for how long, never the whole turn as thinking', () => {
    const screen = play([
      (s) => signalled(s, { type: 'turn_started' }, 0),
      call('a', 'bash', { command: 'pnpm test' }, 3_000_000),
      (s) => ({ ...s, doing: { output: { a: ' ✓ 12 passed' } } }),
    ])
    const lines = shown(screen, 3_017_000, 90)
    const at = lines.findIndex((line) => line.includes('Running the tests'))
    expect(lines[at]).toMatch(/Running the tests · 17s +turn 50m 17s · esc stops$/)
    expect(lines[at + 1]).toBe('    ✓ 12 passed')
    // With something typed, escape clears it first: the turn's line no longer says it stops.
    const typed = { rows: ['half a steer'], cursor: { row: 0, col: 12 }, above: 0, below: 0 }
    const busy = shown({ ...screen, typed }, 3_017_000, 90)
    expect(busy.find((line) => line.includes('Running the tests'))).toMatch(/turn 50m 17s$/)
  })

  it('says it is thinking, with its newest thought, since the last thing it did', () => {
    const screen = play([
      (s) => signalled(s, { type: 'turn_started' }, 0),
      call('a', 'read', { path: '/w/a.ts' }, 1_000),
      result('a', true, '', 2_000),
      (s) => drawn(s, { kind: 'thought', text: 'First the test.\nThen the fix.' }),
    ])
    const lines = shown(screen, 47_000)
    expect(lines.some((line) => /Thinking · 45s +turn 47s/.test(line))).toBe(true)
    expect(lines).toContain('    Then the fix.')
  })

  it('says what it is waiting on Tade to allow, word for word', () => {
    const screen = play([
      (s) => signalled(s, { type: 'turn_started' }, 0),
      (s) =>
        signalled(
          s,
          {
            type: 'permission_request',
            requestId: 'r',
            tool: 'execute',
            input: {},
            summary: 'git push --force',
          },
          0,
        ),
    ])
    expect(shown(screen)).toContain('  ◇ waiting for Tade to allow: git push --force')
    expect(
      signalled(screen, { type: 'permission_resolved', requestId: 'r', allowed: true }, 0).held,
    ).toBeNull()
  })

  it('ends each turn with how long it took and what it used, and keeps the session’s figures', () => {
    const screen = play([
      (s) =>
        withStatus(s, {
          model: 'claude-code/claude-opus-5-5',
          thinking: 'high',
          account: 'Claude max · a@b.c',
        }),
      (s) => signalled(s, { type: 'turn_started' }, 0),
      (s) => signalled(s, { type: 'usage', input: 900, cacheRead: 40_000, output: 1_200 }, 0),
      (s) => signalled(s, { type: 'context', tokens: 41_000, percent: 21 }, 0),
      (s) => signalled(s, { type: 'turn_done', status: 'ok' }, 192_000),
      (s) => signalled(s, { type: 'idle' }, 192_000),
    ])
    const lines = shown(screen, 200_000, 90)
    expect(lines.find((line) => line.startsWith('✻'))).toMatch(
      /^✻ Worked for 3m 12s · ↑ 41k ↓ 1\.2k tokens · done \S/,
    )
    expect(lines.at(-2)).toBe('  opus-5-5 · high · Claude max · a@b.c')
    expect(lines.at(-1)).toMatch(
      /^ {2}context 41k · 21% · worked 3m 12s · ↑ 41k ↓ 1\.2k tokens +ctrl\+e unfolds$/,
    )
  })

  it('says durations the way people do', () => {
    expect([45_000, 192_000, 3_017_000, 3_840_000].map(took)).toEqual([
      '45s',
      '3m 12s',
      '50m 17s',
      '1h 4m',
    ])
  })
})

describe('a turn that ended in error', () => {
  it('says why, under how long it took, and never ends in silence', () => {
    const screen = play([
      (s) => signalled(s, { type: 'turn_started' }, 0),
      (s) => signalled(s, { type: 'turn_done', status: 'error', reason: 'no_model: gone' }, 1_000),
    ])
    const lines = shown(screen)
    expect(lines[0]).toMatch(/^✻ Ended after 1s · done /)
    expect(lines[1]).toBe('    ended in error: no_model: gone')
  })
})

describe('a lane opened again', () => {
  it('reads as it did, from the record, and draws no turn as running', () => {
    const screen = replayed(emptyScreen('/w'), [
      { type: 'sent', at: 0, text: 'go' },
      { type: 'tool', at: 1, id: 'a', tool: 'bash', title: 'ls', input: { command: 'ls' } },
      { type: 'tool_result', at: 2, id: 'a', ok: true, result: 'a.ts' },
      { type: 'reply', at: 3, text: 'Done.' },
      { type: 'turn', at: 4_000, stop: 'end_turn' },
    ])
    expect(screen.thinking).toBeNull()
    const lines = shown(screen)
    expect(lines.slice(0, 6)).toEqual([' ❯ go', '', '  Listed the folder', '', '● Done.', ''])
    expect(lines[6]).toMatch(/^✻ Worked for 4s · 1 tool call · done /)
  })
})

/** Frames as a lane draws them: each one's printed entries carried to the next. */
function painted(screen: Screen, times: number[], width = 70): string[] {
  const painter = new Painter()
  let s = screen
  return times.map((now) => {
    const next = frame(s, width, 40, plain, now)
    s = { ...s, printed: next.printed }
    return painter.paint(next)
  })
}

describe('what a frame writes', () => {
  /** A turn with one call running, drawn at `now`. */
  const working = play([
    (s) => drawn(s, { kind: 'you', text: 'go' }),
    (s) => signalled(s, { type: 'turn_started' }, 0),
    call('a', 'bash', { command: 'pnpm test' }, 0),
  ])

  it('writes nothing for a frame that changed nothing', () => {
    const [first, again] = painted(working, [0, 0])
    expect(first?.length).toBeGreaterThan(0)
    expect(again).toBe('')
  })

  it('rewrites the spinner’s cell and no more when only it turned, in one synchronized update', () => {
    const tick = painted(working, [1_000 + TICK_MS, 1_000 + 2 * TICK_MS])[1] ?? ''
    expect(tick.startsWith('\x1b[?2026h')).toBe(true)
    expect(tick.endsWith('\x1b[?2026l')).toBe(true)
    // The spinner's cell and nothing else: no row cleared, a single glyph between the moves.
    expect(tick).not.toContain('\x1b[2K')
    // biome-ignore lint/suspicious/noControlCharactersInRegex: the moves are what is taken out.
    expect(tick.replace(/\x1b\[[0-9;?]*[A-Za-z]|\r/g, '')).toMatch(/^[⠋⠙⠸⢰⣠⣄⡆⠇]$/u)
    // Never cleared to the end of the screen: that is what blinked.
    expect(tick).not.toContain('\x1b[J')
  })

  it('keeps the live area one height while a turn runs, so nothing under it jumps', () => {
    const heights = [0, 2_000, 60_000].map(
      (now) =>
        frame(
          { ...working, doing: now > 1_000 ? { output: { a: 'line' } } : null },
          70,
          40,
          plain,
          now,
        ).live.length,
    )
    expect(new Set(heights).size).toBe(1)
  })

  it('writes a minute of a running call in a few kilobytes, a row per tick', () => {
    const times = Array.from({ length: 60_000 / TICK_MS }, (_, i) => i * TICK_MS)
    const bytes = painted(working, times, 100)
      .slice(1)
      .reduce((sum, one) => sum + one.length, 0)
    // A tick is the spinner's row, and once a second the clocks: a whole repaint was ~1 KB a tick.
    expect(bytes).toBeLessThan(60 * 4 * 200)
  })

  it('leaves on a terminal exactly the frame, however little of it each write changed', async () => {
    const { Terminal } = createRequire(import.meta.url)(
      '@xterm/headless',
    ) as typeof import('@xterm/headless')
    const term = new Terminal({ cols: 80, rows: 30, allowProposedApi: true })
    const write = (text: string) => new Promise<void>((done) => term.write(text, done))
    const painter = new Painter()
    let screen = play([
      (s) => drawn(s, { kind: 'you', text: 'go' }),
      (s) => signalled(s, { type: 'turn_started' }, 0),
      call('a', 'bash', { command: 'pnpm test' }, 0),
    ])
    const steps: ((s: Screen) => Screen)[] = [
      (s) => ({ ...s, doing: { output: { a: '3 passed' } } }),
      result('a', true, '12 passed', 5_000),
      (s) => signalled(s, { type: 'message_delta', text: 'All ' }, 5_000),
      (s) => signalled(s, { type: 'message_delta', text: 'green.' }, 5_000),
      (s) => drawn(s, { kind: 'typed', text: 'thanks' }),
      (s) => ({
        ...s,
        typed: { rows: ['and th'], cursor: { row: 0, col: 6 }, above: 0, below: 0 },
      }),
    ]
    let last = frame(screen, 79, 30, paintFor(true), 0)
    for (const [i, step] of steps.entries()) {
      for (const now of [i * 1_000, i * 1_000 + TICK_MS]) {
        last = frame(screen, 79, 30, paintFor(true), now)
        screen = { ...screen, printed: last.printed }
        await write(painter.paint(last))
      }
      screen = step(screen)
    }
    last = frame(screen, 79, 30, paintFor(true), 9_000)
    await write(painter.paint(last))
    const buffer = term.buffer.active
    // The whole conversation, as one frame drawn from nothing would put it.
    const whole = frame({ ...screen, printed: 0 }, 79, 1_000, plain, 9_000)
    const want = plainOf([...whole.print, ...whole.live])
    const on = Array.from({ length: buffer.baseY + term.rows }, (_, i) =>
      (buffer.getLine(i)?.translateToString(true) ?? '').trimEnd(),
    )
    while (on.length > 0 && on.at(-1) === '') on.pop()
    while (want.length > 0 && want.at(-1) === '') want.pop()
    expect(on).toEqual(want)
    expect(buffer.cursorX).toBe(last.cursor.col)
    term.dispose()
  })

  it('wraps by the cells a line takes, never losing any of it', () => {
    const text = 'the quick brown fox jumps over the lazy dog and keeps on running far away'
    const lines = wrapped(text, 24, '● ', 2)
    expect(lines.every((line) => [...line].length <= 24)).toBe(true)
    expect(lines.map((line) => line.slice(2)).join(' ')).toBe(text)
  })

  it('paints in the window’s tones, and not at all without colour', () => {
    const [line] = entryLines({ kind: 'problem', text: 'gone' }, 40, paintFor(true), 0)
    expect(line).toContain('\x1b[38;5;203m')
    expect(entryLines({ kind: 'problem', text: 'gone' }, 40, plain, 0)).toEqual(['✗ gone'])
  })

  it('takes out what would drive the terminal, from words it did not write', () => {
    const screen = play([
      (s) => signalled(s, { type: 'message', text: 'hi \x1b]0;owned\x07 there' }, 0),
    ])
    expect(shown(screen)[0]).not.toContain('\x1b')
  })
})

describe('the banner, the box and the line under it', () => {
  const banner = { harness: BANNER_SAYS, task: 'tade/banner', where: '~/tade' }
  const runs = (s: Screen) =>
    withStatus(s, {
      model: 'claude-code/claude-opus-5-5',
      thinking: 'high',
      account: 'Claude max · a@b.c',
      context: { tokens: 182_000, percent: 18 },
      plan: [{ minutes: 10080, used: 56 }],
      worked: 2_225_000,
      session: { input: 6_800_000, output: 215_000 },
    })

  it('opens the conversation with Tade’s mark, the task, what it runs on and where', () => {
    const screen = play([runs, (s) => withBanner(s, banner), bannerSettled])
    const lines = shown(screen)
    expect(lines.slice(0, 6)).toEqual([
      '',
      '      ████ Tade · agent',
      '      ████ tade/banner',
      '  ████     opus-5-5 · high · Claude max · a@b.c',
      '  ████     ~/tade',
      '',
    ])
    // Printed once, above everything else, and never again.
    const printed = frame(screen, 70, 40, plain, 0)
    expect(plainOf(printed.print)[1]).toBe('      ████ Tade · agent')
    expect(plainOf(printed.live).join('\n')).not.toContain('Tade · agent')
    // Never the harness's name: which it is is Tade's business.
    expect(plainOf(printed.print).join('\n')).not.toMatch(/durable/i)
  })

  it('draws the mark as the splash and the away view’s favicon do', async () => {
    const { restingMark } = await import('../../../cli/src/splash.ts')
    expect(BANNER_MARK).toEqual(restingMark(4))
  })

  it('keeps the banner in place until what it says has arrived, then prints it for good', () => {
    const open = play([(s) => withBanner(s, banner)])
    expect(frame(open, 70, 40, plain, 0).print).toEqual([])
    const later = bannerSettled(runs(open))
    expect(plainOf(frame(later, 70, 40, plain, 0).print).join('\n')).toContain('opus-5-5')
    // Once: a second banner is not drawn over a lane opened again.
    expect(withBanner(later, banner).entries.filter((e) => e.kind === 'banner')).toHaveLength(1)
  })

  it('drops the mark where the lane is too narrow for it, and never cuts its words short of room', () => {
    const lines = entryLines({ kind: 'banner', banner, open: false }, 20, plain, 0)
    expect(plainOf(lines).every((line) => line.length <= 20)).toBe(true)
    expect(lines.join('\n')).not.toContain('████')
  })

  it('draws the box with the keys on a rule over it, amber while the lane has the keyboard', () => {
    const typed = { rows: ['one', 'two'], cursor: { row: 1, col: 3 }, above: 0, below: 0 }
    const screen = { ...play([runs]), framed: true, typed }
    const lit = frame({ ...screen, focused: true }, 70, 40, paintFor(true), 0)
    const dark = frame({ ...screen, focused: false }, 70, 40, paintFor(true), 0)
    const rule = (live: string[]) => live.findIndex((line) => line.includes('─'))
    expect(lit.live[rule(lit.live)]).toContain('\x1b[38;5;214m─')
    expect(dark.live[rule(dark.live)]).not.toContain('\x1b[38;5;214m')
    const text = plainOf(lit.live)
    expect(text[0]).toMatch(/^─+ enter sends · shift\+enter new line · esc clears ─$/)
    expect(text.slice(1, 4)).toEqual(['❯ one', '  two', '─'.repeat(70)])
    // The cursor goes where you type: the second row, after what is on it.
    expect(lit.cursor).toEqual({ row: 2, col: 5 })
    // Nothing typed and nothing running, escape has nothing to clear or stop, and is not said.
    const empty = frame({ ...screen, typed: NOTHING_TYPED }, 80, 40, plain, 0)
    expect(plainOf(empty.live)[0]).toMatch(
      / enter sends · shift\+enter new line · ↑ ctrl\+r history ─$/,
    )
  })

  it('draws what is selected in the box in reverse video, and the rest as it was', () => {
    const typed = {
      rows: ['one', 'two'],
      cursor: { row: 1, col: 3 },
      above: 0,
      below: 0,
      selected: [{ from: 1, to: 4 }, null],
    }
    const screen = { ...play([runs]), framed: true, typed }
    const box = (paint: ReturnType<typeof paintFor>) => {
      const drawn = frame(screen, 70, 40, paint, 0)
      const at = drawn.live.findIndex((line) => line.includes('❯'))
      return drawn.live.slice(at, at + 2)
    }
    // Without colour as with it: reverse video is the terminal's own, and needs none.
    const [first, second] = box(plain)
    expect(first).toBe('❯ o\x1b[7mne \x1b[27m')
    expect(second).toBe('  two')
    expect(plainOf(box(paintFor(true)))).toEqual(['❯ one', '  two'])
    expect(box(paintFor(true))[0]).toContain('\x1b[7mne \x1b[27m')
  })

  it('says the key that sends now while a turn runs, as much of it as fits', () => {
    const working: Screen = { ...play([]), thinking: 0, typed: NOTHING_TYPED }
    const over = (width: number, screen = working) =>
      plainOf(frame(screen, width, 40, plain, 0).live).find((line) => line.startsWith('─')) ?? ''
    expect(over(120)).toMatch(
      / enter sends · ctrl\+enter or ctrl\+s now · shift\+enter new line · ↑ ctrl\+r history · esc stops ─$/,
    )
    expect(over(100)).toMatch(
      / enter sends · ctrl\+enter now · shift\+enter new line · ↑ ctrl\+r history · esc stops ─$/,
    )
    expect(over(75)).toMatch(/ enter sends · ctrl\+enter now · ↑ ctrl\+r history · esc stops ─$/)
    expect(over(50)).toMatch(/ enter sends · ctrl\+enter now · esc stops ─$/)
    // Something typed: escape clears it rather than stopping the turn, and what was said before
    // is not what you reach for.
    const typed = { rows: ['x'], cursor: { row: 0, col: 1 }, above: 0, below: 0 }
    expect(over(80, { ...working, typed })).toMatch(
      / enter sends · ctrl\+enter now · shift\+enter new line · esc clears ─$/,
    )
    expect(over(60, { ...working, typed })).toMatch(
      / enter sends · ctrl\+enter now · esc clears ─$/,
    )
    // Idle, there is no turn to stop: Enter is all there is.
    const idle = { ...working, thinking: null }
    expect(over(120, idle)).toMatch(/ enter sends · shift\+enter new line · ↑ ctrl\+r history ─$/)
    expect(over(120, idle)).not.toContain('now')
  })

  it('says ctrl+enter sends the words not read yet now, while the box is empty and they wait', () => {
    const working: Screen = { ...play([]), thinking: 0, typed: NOTHING_TYPED }
    const over = (width: number, screen: Screen) =>
      plainOf(frame(screen, width, 40, plain, 0).live).find((line) => line.startsWith('─')) ?? ''
    const one = drawn(working, { kind: 'typed', text: 'just push' })
    expect(over(120, one)).toMatch(/ ctrl\+enter sends the waiting message now · esc stops ─$/)
    const two = drawn(one, { kind: 'sending', text: 'and from Tade' })
    expect(over(120, two)).toMatch(/ ctrl\+enter sends the 2 waiting messages now · esc stops ─$/)
    expect(over(40, two)).toMatch(/ ctrl\+enter sends them now ─$/)
    // Something typed: the key sends that, as it always did.
    const typed = { rows: ['x'], cursor: { row: 0, col: 1 }, above: 0, below: 0 }
    expect(over(80, { ...one, typed })).toMatch(/ enter sends · ctrl\+enter now · /)
    // Read, nothing waits: the usual keys.
    const read = drawn(one, { kind: 'you', text: 'just push' })
    expect(over(120, read)).not.toContain('waiting')
  })

  it('says what was said before is a key away while the box is empty, as the orchestrator does', () => {
    const idle: Screen = { ...play([]), typed: NOTHING_TYPED }
    const over = (width: number) =>
      plainOf(frame(idle, width, 40, plain, 0).live).find((line) => line.startsWith('─')) ?? ''
    expect(over(80)).toMatch(/ enter sends · shift\+enter new line · ↑ ctrl\+r history ─$/)
    expect(over(50)).toMatch(/ enter sends · ↑ ctrl\+r history ─$/)
    expect(over(30)).toMatch(/ enter sends ─$/)
    // Every form fits the width it was chosen for, with a stretch of rule before it; narrower
    // than the shortest, it is drawn while it fits at all and the rule is bare past that.
    for (const width of [14, 24, 30, 35, 40, 55, 60, 70, 80, 100, 120]) {
      const line = over(width)
      expect(line.length).toBeLessThanOrEqual(width)
      if (width >= 35) expect(line).toMatch(/^─{8}/)
    }
    expect(over(14)).toBe('─'.repeat(14))
  })

  it('says how much of what is typed is out of view, on the rules', () => {
    const typed = { rows: ['c', 'd'], cursor: { row: 1, col: 1 }, above: 2, below: 1 }
    const text = plainOf(frame({ ...play([]), typed }, 70, 40, plain, 0).live)
    expect(text[0]).toMatch(/ ↑ 2 more ─$/)
    expect(text[3]).toMatch(/ ↓ 1 more ─$/)
  })

  it('says under the box only what Tade’s window does not, on one line, while it is round the lane', () => {
    const screen = { ...play([runs]), framed: true }
    const text = plainOf(frame(screen, 90, 40, plain, 0).live)
    expect(text.at(-1)).toMatch(/^ {2}worked 37m 5s · ↑ 6\.8M ↓ 215k tokens +ctrl\+e unfolds$/)
    expect(text.at(-2)).toBe('─'.repeat(90))
    // Attached on its own, nothing else says them: who it runs as, and its figures.
    const alone = plainOf(frame({ ...screen, framed: false }, 90, 40, plain, 0).live)
    expect(alone.at(-2)).toBe('  opus-5-5 · high · Claude max · a@b.c')
    expect(alone.at(-1)).toMatch(/^ {2}context 182k · 18% · week 56% · worked 37m 5s/)
  })

  it('still says a fallback inside the window, which its header cannot tell from the model', () => {
    const screen = { ...withStatus(play([]), { fallback: 'fell back from opus-5' }), framed: true }
    expect(plainOf(frame(screen, 90, 40, plain, 0).live).at(-1)).toContain('fell back from opus-5')
  })
})

describe('a long answer printed while it streamed', () => {
  it('says the rest of it once it comes whole, and never the printed part again', () => {
    // Longer than the rows a lane draws in place, so it is printed for good mid-stream; the turn
    // then ends with the last words only in the whole message, never in a delta.
    const head = `${Array.from({ length: 30 }, (_, i) => `Line ${i}.`).join('\n\n')}\n\nI've passed`
    let screen = play([
      (s) => drawn(s, { kind: 'you', text: 'go' }),
      (s) => signalled(s, { type: 'turn_started' }, 0),
      (s) => signalled(s, { type: 'message_delta', text: head }, 1),
    ])
    const first = frame(screen, 80, 20, plain, 2)
    expect(first.print.length).toBeGreaterThan(0)
    screen = { ...screen, printed: first.printed, part: first.part }
    screen = signalled(screen, { type: 'message', text: `${head} it on as a leftover.` }, 3)
    screen = signalled(screen, { type: 'turn_done', status: 'ok' }, 4)
    const after = frame(screen, 80, 20, plain, 5)
    const lines = plainOf([...first.print, ...after.print, ...after.live])
    expect(lines.join('\n')).toContain('it on as a leftover.')
    expect(lines.filter((line) => line.includes('Line 0.'))).toHaveLength(1)
  })

  it('goes on growing in place, as one reply with its cursor at the end, when a word is split', () => {
    // Amir's lane: the reply overflowed the live rows mid-stream, and the delta after it began
    // inside a word. Printing the streaming reply whole left `- s▍` behind for good and drew
    // `● essions-v2-cto-brief.html` as a reply of its own.
    const head = `${Array.from({ length: 30 }, (_, i) => `Line ${i}.`).join('\n\n')}\n\nFiles:\n- brief.md\n- s`
    let screen = play([
      (s) => drawn(s, { kind: 'you', text: 'go' }),
      (s) => signalled(s, { type: 'turn_started' }, 0),
    ])
    const out: string[] = []
    const draw = (now: number) => {
      const next = frame(screen, 80, 20, plain, now)
      screen = { ...screen, printed: next.printed, part: next.part }
      out.push(...plainOf(next.print))
      return next
    }
    screen = signalled(screen, { type: 'message_delta', text: head }, 1)
    draw(1)
    // Bookkeeping between the two halves of the word.
    screen = signalled(screen, { type: 'usage', input: 10, output: 2 }, 2)
    draw(2)
    screen = signalled(screen, { type: 'message_delta', text: 'essions-v2-cto-brief.html' }, 3)
    const growing = draw(3)
    expect(plainOf(growing.live).join('\n')).toContain('- sessions-v2-cto-brief.html▍')
    screen = signalled(screen, { type: 'message', text: `${head}essions-v2-cto-brief.html` }, 4)
    screen = signalled(screen, { type: 'turn_done', status: 'ok' }, 5)
    const last = draw(5)
    const lines = [...out, ...plainOf(last.live)]
    expect(screen.entries.filter((entry) => entry.kind === 'said')).toHaveLength(1)
    expect(lines.filter((line) => line.startsWith('●'))).toHaveLength(1)
    expect(lines.filter((line) => line.includes('Line 0.'))).toHaveLength(1)
    expect(lines).toContain('  - sessions-v2-cto-brief.html')
    expect(lines.join('\n')).not.toContain('▍')
    // And it reads the same as the reply drawn from nothing, as a reopened lane draws it.
    const whole = frame({ ...screen, printed: 0, part: 0 }, 80, 1_000, plain, 5)
    expect(lines.slice(0, out.length)).toEqual(plainOf(whole.print).slice(0, out.length))
  })
})

describe('a stretch of work, read like a person’s report', () => {
  /** A turn as Pi Durable says it: words streamed, then the message's calls, then its words whole. */
  const live = play([
    (s) => signalled(s, { type: 'turn_started' }, 0),
    (s) => signalled(s, { type: 'message_delta', text: 'Let me see how it ' }, 0),
    (s) => signalled(s, { type: 'message_delta', text: 'stores diagnostics.' }, 0),
    call('a', 'bash', { command: 'cd /w && grep -rn "harnessError" dist | head' }, 1_000),
    (s) => signalled(s, { type: 'message', text: 'Let me see how it stores diagnostics.' }, 1_000),
    result('a', true, 'dist/a.js:1', 2_000),
    (s) => signalled(s, { type: 'message_delta', text: 'It keeps a code on each entry.' }, 3_000),
    call('b', 'read', { path: '/w/dist/a.js' }, 3_000),
    (s) => signalled(s, { type: 'message', text: 'It keeps a code on each entry.' }, 3_000),
    result('b', true, 'code', 4_000),
    (s) => signalled(s, { type: 'message', text: 'Done: the codes are in `a.js`.' }, 5_000),
    (s) => signalled(s, { type: 'turn_done', status: 'ok' }, 5_000),
  ])
  const said = (screen: Screen) =>
    screen.entries
      .filter((entry) => entry.kind === 'said')
      .map((entry) => (entry as { text: string }).text)

  it('draws each thing said once, though it streamed before its call and came whole after', () => {
    expect(said(live)).toEqual(['It keeps a code on each entry.', 'Done: the codes are in `a.js`.'])
    const lines = shown(live, 5_000)
    expect(lines.filter((line) => line.includes('It keeps a code'))).toHaveLength(1)
  })

  it('draws a turn read back from the record exactly as it was drawn live', () => {
    // As the record keeps it: a message's calls written before its words, at the same instant.
    const back = replayed(emptyScreen('/w'), [
      { type: 'sent', at: 0, text: 'go' },
      {
        type: 'tool',
        at: 1,
        id: 'a',
        tool: 'bash',
        title: '',
        input: { command: 'grep -rn x dist' },
      },
      { type: 'reply', at: 1, text: 'Let me see how it stores diagnostics.' },
      { type: 'tool_result', at: 2, id: 'a', ok: true, result: 'x' },
      { type: 'tool', at: 3, id: 'b', tool: 'read', title: '', input: { path: '/w/dist/a.js' } },
      { type: 'reply', at: 3, text: 'It keeps a code on each entry.' },
      { type: 'tool_result', at: 4, id: 'b', ok: true, result: 'code' },
      { type: 'reply', at: 5, text: 'Done.' },
      { type: 'turn', at: 6, stop: 'end_turn' },
    ])
    expect(back.entries.map((entry) => entry.kind)).toEqual([
      'you',
      'tools',
      'said',
      'tools',
      'said',
      'turn',
    ])
    expect(said(back)).toEqual(['It keeps a code on each entry.', 'Done.'])
  })

  it('folds what only announces the next call into the stretch, and keeps it for ctrl+e', () => {
    const lines = shown(live, 5_000)
    expect(lines.some((line) => line.includes('Let me see'))).toBe(false)
    expect(lines[0]).toBe('  Searched for "harnessError" in dist · 1s')
    const open = shown(toggled(live), 5_000)
    expect(open).toContain('  · Let me see how it stores diagnostics.')
    // The raw command is still there, laid out.
    expect(
      open.some((line) => line.includes('$ cd /w && grep -rn "harnessError" dist | head')),
    ).toBe(true)
  })

  it('folds one stretch of work into one line until something is said that matters', () => {
    const screen = play([
      (s) => signalled(s, { type: 'turn_started' }, 0),
      call('a', 'bash', { command: 'ls' }),
      result('a', true, ''),
      (s) => signalled(s, { type: 'message', text: 'Now let me check the tests.' }, 0),
      call('b', 'bash', { command: 'sed -n 1,40p test/a.test.ts' }),
      result('b', true, ''),
      (s) => signalled(s, { type: 'message', text: "I'll look at the port next." }, 0),
      call('c', 'grep', { pattern: 'Trouble', path: '/w/src' }),
      result('c', true, ''),
    ])
    expect(screen.entries.map((entry) => entry.kind)).toEqual(['tools'])
    expect(shown(screen)[0]).toBe('  Listed 1 folder, read a.test.ts, searched 1 time')
  })

  it('never folds a finding, a decision, a question or a list away', () => {
    for (const text of [
      'The four domains have no DNS records, so they look free.',
      'Should I build it?',
      'Let me know which you prefer.',
      'Checking:\n\n- one\n- two',
    ]) {
      const screen = play([
        (s) => signalled(s, { type: 'turn_started' }, 0),
        (s) => signalled(s, { type: 'message', text }, 0),
        call('a', 'bash', { command: 'ls' }),
      ])
      expect(screen.entries.map((entry) => entry.kind)).toEqual(['said', 'tools'])
    }
  })

  it('draws a call that matters as a block of its own, with what it came to in words', () => {
    const screen = play([
      call('a', 'write', { path: '/w/PLAN.md', content: '# Plan\n\nOne.\nTwo.\nThree.\nFour.' }, 0),
      result('a', true, 'ok', 100),
      call(
        'b',
        'checks_run',
        { related: true, paths: ['packages/x/test/woken.test.ts'], wait: 600 },
        200,
      ),
      result('b', true, 'pre-commit passed, tests passed\nmore', 54_000),
    ])
    expect(shown(screen).slice(0, 10)).toEqual([
      '● Write(PLAN.md)',
      '  ⎿ Wrote 6 lines to PLAN.md',
      '    1 # Plan',
      '    2',
      '    3 One.',
      '    4 Two.',
      '    … 2 more lines',
      '',
      '● Checks(related · woken.test.ts)',
      '  ⎿ pre-commit passed, tests passed',
    ])
  })

  it('says Tade’s own tools in words while they run, never their arguments as JSON', () => {
    const screen = play([
      (s) => signalled(s, { type: 'turn_started' }, 0),
      call(
        'a',
        'checks_run',
        { related: true, paths: ['packages/x/test/woken.test.ts'], wait: 600 },
        0,
      ),
    ])
    const lines = shown(screen, 54_000, 100)
    expect(
      lines.some((line) => line.includes('Running the related checks on woken.test.ts · 54s')),
    ).toBe(true)
    expect(lines.some((line) => line.includes('{'))).toBe(false)
    const ask = callOf('q', 'tade_ask', { question: 'Which option?' }, 0, '/w')
    expect(ask.words.doing).toBe('Asking: Which option?')
    expect(callOf('s', 'sentry_issue', { issue: 'TADE-1D' }, 0, '/w').words.doing).toBe(
      'Reading Sentry issue TADE-1D',
    )
    expect(callOf('l', 'tade_leftovers', { items: [{}, {}] }, 0, '/w').words.did).toBe(
      'Left 2 things for the orchestrator',
    )
    expect(callOf('m', 'mcp__pi__steer', { task: 'refunds' }, 0, '/w').words.doing).toBe(
      'Steering refunds',
    )
    // An extension's tool nobody wrote words for: its name and its key argument.
    expect(
      callOf('x', 'linear_issue', { id: 'ENG-1', query: 'login bug' }, 0, '/w').words.did,
    ).toBe('Used linear issue · login bug')
  })

  it('says a command by what it does, and the model’s own description where it gave one', () => {
    const words = (command: string, description?: string) =>
      callOf('x', 'bash', { command, ...(description ? { description } : {}) }, 0, '/w').words.did
    expect(words('cd /x/dist && sed -n 1120,1240p harness/tools.js')).toBe(
      'Read tools.js (lines 1120–1240)',
    )
    expect(words('cd /w && grep -rn "image\\|picture" src/a.ts src/b.ts | head -20')).toBe(
      'Searched for "image|picture" in a.ts and 1 more',
    )
    expect(words('pnpm vitest run packages/x/test/a.test.ts 2>&1 | tail -30')).toBe(
      'Ran the tests in a.test.ts',
    )
    expect(words('git status --short')).toBe('Checked git status')
    expect(words('ls -la', 'Look at the harness folder')).toBe('Look at the harness folder')
  })

  it('ends a turn saying how long it worked and when it was done', () => {
    const friday = new Date(2026, 11, 11, 12, 30).getTime()
    expect(doneAt(friday, friday + 60_000)).toBe('12:30')
    expect(doneAt(friday, friday + 2 * 86_400_000)).toBe('Friday 12:30')
  })
})

describe('a lane resized', () => {
  it('holds one live line, one box with both rules and one status line, narrower and wider', async () => {
    const { Terminal } = createRequire(import.meta.url)(
      '@xterm/headless',
    ) as typeof import('@xterm/headless')
    const term = new Terminal({ cols: 120, rows: 25, allowProposedApi: true })
    const written = (text: string) => new Promise<void>((done) => term.write(text, done))
    let pending = Promise.resolve()
    const out = Object.assign(new EventEmitter(), {
      isTTY: true,
      columns: 120,
      rows: 25,
      write(text: string) {
        pending = pending.then(() => written(text))
        return true
      },
    })
    let screen = play([(s) => signalled(s, { type: 'turn_started' }, Date.now() - 60_000)])
    for (let i = 0; i < 30; i++)
      screen = signalled(screen, { type: 'message', text: `finding ${i} `.repeat(10) }, 0)
    const lane = new LaneTerminal(screen, out as never)
    lane.draw()
    for (const [cols, rows] of [
      [70, 25],
      [120, 18],
      [90, 30],
    ] as const) {
      term.resize(cols, rows)
      Object.assign(out, { columns: cols, rows })
      await pending
      lane.draw()
      await pending
      const buffer = term.buffer.active
      const on = Array.from(
        { length: buffer.baseY + term.rows },
        (_, i) => buffer.getLine(i)?.translateToString(true) ?? '',
      )
      expect(on.filter((line) => line.includes('Thinking ·'))).toHaveLength(1)
      expect(on.filter((line) => /^─{8}/.test(line))).toHaveLength(2)
      expect(on.filter((line) => line.startsWith('❯'))).toHaveLength(1)
      expect(on.filter((line) => line.includes('ctrl+e unfolds'))).toHaveLength(1)
      expect(on.findIndex((line) => line.includes('ctrl+e unfolds'))).toBeGreaterThan(
        on.findIndex((line) => line.startsWith('❯')) + 1,
      )
    }
    lane.close()
    term.dispose()
  })
})

// A server's tool, whichever server: these names are made up.
describe('a call to a tool an MCP server lent', () => {
  const sql = { sql: 'SELECT region, n FROM widgets' }
  const table = JSON.stringify({
    columns: ['region', 'n'],
    rows: [
      ['north', 18],
      ['south', 2530],
    ],
  })

  it('is named by its server and its name in words, or what its lender calls it', () => {
    const screen = play([call('a', 'mcp_tracker_rows_query', sql), result('a', true, 'ok')])
    expect(shown(screen)).toContain('● tracker · rows query(SELECT region, n FROM widgets)')
    const named = { mcp_tracker_rows_query: 'tracker · Run a query' }
    const titled = [call('a', 'mcp_tracker_rows_query', sql), result('a', true, 'ok')].reduce(
      (s, step) => step(s),
      emptyScreen('/w', named),
    )
    expect(shown(titled)).toContain('● tracker · Run a query(SELECT region, n FROM widgets)')
  })

  it('says a table as its rows and columns, and lays it out expanded', () => {
    const screen = play([call('a', 'mcp_tracker_rows_query', sql), result('a', true, table)])
    expect(shown(screen)).toContain('  ⎿ 2 rows · region, n')
    const open = shown(toggled(screen))
    expect(open).toContain('    │ region  n')
    expect(open).toContain('    │ south   2530')
  })

  it('says an error as the one sentence in its envelope, on one red line', () => {
    const whole =
      'POST /rows answered 400 failed: the store answered 400: {"success":false,"errors":[{"code":7,"message":"no column called kind"}]}'
    const screen = play([call('a', 'mcp_tracker_rows_query', sql), result('a', false, whole)])
    const lines = shown(screen)
    const at = lines.indexOf('  ⎿ no column called kind')
    expect(at).toBeGreaterThan(0)
    expect(lines[at + 1]?.trim() ?? '').toBe('')
    // The whole of it is still there, expanded.
    expect(shown(toggled(screen), 0, 400).join('\n')).toContain('"message":"no column called kind"')
  })
})
