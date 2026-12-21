import type { FSWatcher } from 'node:fs'
import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Streams } from '../src/peers.ts'
import { projector } from '../src/reading.ts'
import {
  followAssets,
  fromSource,
  isServerCode,
  liveReloads,
  QUIET_MS,
  serverDir,
  type Watch,
  watchFolder,
} from '../src/reloading.ts'
import { STREAM_EVENTS } from '../src/stream.ts'
import { input, NOW, reach } from './fixtures.ts'

// Live reload, which is the repository's alone.

describe('whether this is the repository’s copy', () => {
  it('is a module whose own URL is a `.ts` file, and nothing published is', () => {
    expect(fromSource('file:///Users/me/tade/packages/web/src/reloading.ts')).toBe(true)
    // The tarball renames every `.ts` to `.js` when it is staged.
    expect(fromSource('file:///opt/node_modules/tade-sh/packages/web/src/reloading.js')).toBe(false)
    // And this suite runs from source, so it is the repository's here.
    expect(fromSource()).toBe(true)
  })
})

describe('whether the listener live-reloads', () => {
  // Asked for by the person: an away change on the phone without restarting
  // Tade. What keeps an agent's half-saved edit off the phone is the quiet
  // and the whole shell below, not a switch somebody has to remember.
  it('is the repository’s copy, and never an installed Tade', () => {
    expect(liveReloads('file:///Users/me/tade/packages/web/src/reloading.ts')).toBe(true)
    expect(liveReloads('file:///opt/node_modules/tade-sh/packages/web/src/reloading.js')).toBe(
      false,
    )
  })
})

describe('watching the folder', () => {
  // The OS's word that a folder changed is stood in for, and the clock is
  // faked: on a loaded Mac FSEvents said nothing for 16 s at a time, so the
  // real one failed this as `expected 0 to be greater than 0` — about the OS's
  // pace, never about the burst.
  function standIn() {
    const was = {
      dir: '',
      persistent: true as boolean,
      closed: false,
      heard: (_event?: string, _file?: string | null) => {},
    }
    const on: Watch = (dir, options, heard) => {
      Object.assign(was, {
        dir,
        persistent: options.persistent,
        recursive: options.recursive,
        heard,
      })
      return {
        on: () => {},
        close: () => {
          was.closed = true
        },
      } as unknown as FSWatcher
    }
    return { was, on }
  }

  afterEach(() => {
    vi.useRealTimers()
  })

  it('says once per burst of writes, a beat after the last', () => {
    vi.useFakeTimers()
    const { was, on } = standIn()
    let said = 0
    const stop = watchFolder('/served', () => (said += 1), 400, on)
    // Recursive: on macOS a plain watch hears nothing under `assets/next/`.
    expect(was).toMatchObject({ dir: '/served', persistent: false, recursive: true })
    // Three writes, each inside the settle of the one before.
    was.heard()
    vi.advanceTimersByTime(300)
    was.heard()
    vi.advanceTimersByTime(300)
    was.heard()
    vi.advanceTimersByTime(399)
    expect(said).toBe(0)
    vi.advanceTimersByTime(1)
    expect(said).toBe(1)
    vi.advanceTimersByTime(10_000)
    expect(said).toBe(1)
    // A later burst is a reload of its own.
    was.heard()
    vi.advanceTimersByTime(400)
    expect(said).toBe(2)
    // And one cut off by stopping is never said.
    was.heard()
    stop()
    vi.advanceTimersByTime(400)
    expect(said).toBe(2)
    expect(was.closed).toBe(true)
  })

  it('counts only the files it was told to, by the name the OS gave', () => {
    vi.useFakeTimers()
    const { was, on } = standIn()
    let said = 0
    const stop = watchFolder('/src', () => (said += 1), 50, on, isServerCode)
    // A page's own file, the assets folder itself, and a change the OS could
    // not name are not the server's code.
    was.heard('change', 'boot.js')
    was.heard('rename', 'assets')
    was.heard('change', null)
    vi.advanceTimersByTime(1_000)
    expect(said).toBe(0)
    // A route table is.
    was.heard('change', 'routes.ts')
    vi.advanceTimersByTime(50)
    expect(said).toBe(1)
    stop()
  })

  // The stand-in proves the burst, and only a real folder proves a real write
  // gets through `fs.watch` to `changed` at all. Linux only: inotify is
  // listening when `watch` returns and says a write at once, where FSEvents
  // on a loaded Mac said nothing for 16 s at a time.
  it.runIf(process.platform === 'linux')('hears a real write to a real folder', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'tade-reload-'))
    let said = 0
    const stop = watchFolder(dir, () => (said += 1), 20)
    try {
      await writeFile(join(dir, 'a.css'), 'a')
      while (said === 0) await new Promise((done) => setTimeout(done, 20))
      expect(said).toBe(1)
    } finally {
      stop()
    }
  })

  it('stops when told, and a folder that is not there is quietly not watched', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'tade-reload-'))
    let said = 0
    const stop = watchFolder(dir, () => (said += 1), 20)
    stop()
    await writeFile(join(dir, 'a.css'), 'a')
    await new Promise((done) => setTimeout(done, 150))
    expect(said).toBe(0)
    expect(() => watchFolder(join(dir, 'not-here'), () => {})()).not.toThrow()
  })
})

describe('following the page’s folder', () => {
  function standIn() {
    const was: { heard: (event: string, file: string | null) => void } = { heard: () => {} }
    const on: Watch = (_dir, _options, heard) => {
      was.heard = heard
      return { on: () => {}, close: () => {} } as unknown as FSWatcher
    }
    return { was, on }
  }

  afterEach(() => {
    vi.useRealTimers()
  })

  it('reads it again only once it has been quiet, so an edit of several files is one read', async () => {
    vi.useFakeTimers()
    const { was, on } = standIn()
    let reads = 0
    let told = 0
    const stop = followAssets(
      '/served',
      {
        refresh: async () => {
          reads += 1
          return true
        },
      },
      () => (told += 1),
      () => {},
      QUIET_MS,
      on,
    )
    // An agent saving three files, each well inside the quiet of the last.
    was.heard('change', 'next/aside.js')
    vi.advanceTimersByTime(QUIET_MS - 500)
    was.heard('change', 'next/frame.css')
    vi.advanceTimersByTime(QUIET_MS - 500)
    was.heard('change', 'next/frame.js')
    vi.advanceTimersByTime(QUIET_MS - 1)
    expect(reads).toBe(0)
    await vi.advanceTimersByTimeAsync(1)
    expect(reads).toBe(1)
    expect(told).toBe(1)
    stop()
  })

  it('tells no page about a read that was not taken', async () => {
    vi.useFakeTimers()
    const { was, on } = standIn()
    let told = 0
    const failed: unknown[] = []
    let fail = false
    followAssets(
      '/served',
      {
        refresh: async () => {
          if (fail) throw new Error('busy')
          return false
        },
      },
      () => (told += 1),
      (error) => failed.push(error),
      10,
      on,
    )
    was.heard('change', 'next/boot.js')
    await vi.advanceTimersByTimeAsync(10)
    expect(told).toBe(0)
    expect(failed).toEqual([])
    // A read that threw is said, never passed off as nothing changed.
    fail = true
    was.heard('change', 'next/boot.js')
    await vi.advanceTimersByTimeAsync(10)
    expect(told).toBe(0)
    expect(failed).toHaveLength(1)
  })
})

describe('the server’s own code', () => {
  it('is the `.ts` beside this module, and never what the page is made of', () => {
    expect(serverDir('file:///Users/me/tade/packages/web/src/reloading.ts')).toBe(
      '/Users/me/tade/packages/web/src',
    )
    expect(isServerCode('routes.ts')).toBe(true)
    expect(isServerCode('boot.js')).toBe(false)
    expect(isServerCode('frame.css')).toBe(false)
    expect(isServerCode('assets')).toBe(false)
    expect(isServerCode(null)).toBe(false)
  })
})

describe('telling the open pages', () => {
  function sinkAndOpen(streams: Streams) {
    const sink = {
      wrote: [] as string[],
      ended: false,
      write(text: string): boolean {
        sink.wrote.push(text)
        return true
      },
      end(): void {
        sink.ended = true
      },
    }
    streams.open({
      device: 'aaaa0000bbbb1111',
      until: NOW + 86_400_000,
      cursor: null,
      sink,
      snapshot: () => projector(input({ reach: reach() }), NOW).snapshot(),
      rev: 0,
      now: NOW,
    })
    return sink
  }

  it('says nothing about restarting until the code changed', () => {
    const sink = sinkAndOpen(new Streams())
    expect(sink.wrote.join('')).not.toContain('event: restart')
  })

  // The trap this closes: the page reloads into a screen whose route the
  // running server never loaded, and reads its `404` as a refusal.
  it('tells every open page, and every page opened later, that Tade must restart', () => {
    expect(STREAM_EVENTS).toContain('restart')
    const streams = new Streams()
    const before = sinkAndOpen(streams)
    streams.restartAll()
    expect(before.wrote.join('')).toContain('event: restart')
    expect(before.ended).toBe(false)
    const after = sinkAndOpen(streams)
    expect(after.wrote.join('')).toContain('event: restart')
    expect(after.ended).toBe(false)
  })

  it('names the version on disk, so a page keeps the bar away for that one alone', () => {
    const streams = new Streams()
    streams.restartAll('0.6.0')
    const after = sinkAndOpen(streams)
    expect(after.wrote.join('')).toContain('event: restart\ndata: {"version":"0.6.0"}')
  })

  it('sends every stream one reload and leaves it open', () => {
    expect(STREAM_EVENTS).toContain('reload')
    const streams = new Streams()
    const sink = sinkAndOpen(streams)
    streams.reloadAll()
    expect(sink.wrote.join('')).toContain('event: reload')
    expect(sink.ended).toBe(false)
  })
})
