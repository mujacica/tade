import { afterEach, describe, expect, it, vi } from 'vitest'

// A new shell on an open page: taken by itself where nothing is typed and no
// menu is open, a bar where something is — and a reload or a reopen always
// the new one. The browser is stood in for: a registration with a worker
// waiting, and the one event the swap waits on.

type Listener = (event?: unknown) => void

/** A browser with this page's worker in charge and `waiting` behind it. */
function browser(waiting: boolean) {
  const said: unknown[] = []
  const heard = new Map<string, Listener[]>()
  let reloads = 0
  let updates = 0
  const worker = { postMessage: (message: unknown) => said.push(message) }
  const reg = {
    waiting: waiting ? worker : null,
    installing: null,
    update: async () => {
      updates += 1
    },
    addEventListener: () => {},
  }
  const serviceWorker = {
    controller: {},
    getRegistration: async () => reg,
    addEventListener: (name: string, on: Listener) => {
      heard.set(name, [...(heard.get(name) ?? []), on])
    },
  }
  vi.stubGlobal('self', { isSecureContext: true })
  vi.stubGlobal('navigator', { serviceWorker })
  vi.stubGlobal('location', {
    reload: () => {
      reloads += 1
    },
  })
  return {
    said,
    reg,
    /** The waiting worker took over, as the browser says it. */
    tookOver: () => {
      for (const on of heard.get('controllerchange') ?? []) on()
    },
    reloads: () => reloads,
    updates: () => updates,
  }
}

/** The page's half, fresh: it remembers a swap begun, as a page does until it reloads. */
async function page() {
  vi.resetModules()
  return await import('../src/assets/install.js')
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('a new shell waiting behind the one in charge', () => {
  it('is taken at once on a quiet page, and the page reloads only once it is in charge', async () => {
    vi.useFakeTimers()
    const there = browser(true)
    const { startInstall } = await page()
    const told: string[] = []
    await startInstall(
      { install: true },
      (what) => told.push(what),
      () => true,
    )
    expect(there.said).toEqual([{ tade: 'update' }])
    expect(told).toEqual([])
    // Reloading before the swap would land on the old shell again.
    expect(there.reloads()).toBe(0)
    there.tookOver()
    expect(there.reloads()).toBe(1)
  })

  it('is a bar on a page with something typed, and is never swapped under it', async () => {
    vi.useFakeTimers()
    const there = browser(true)
    const { startInstall } = await page()
    const told: string[] = []
    await startInstall(
      { install: true },
      (what) => told.push(what),
      () => false,
    )
    expect(told).toEqual(['update'])
    expect(there.said).toEqual([])
    expect(there.reloads()).toBe(0)
  })

  it('is taken on the next look once what was typed is gone, which is within the minute', async () => {
    vi.useFakeTimers()
    const there = browser(true)
    const { LOOK_EVERY_MS, startInstall } = await page()
    let typed = true
    await startInstall(
      { install: true },
      () => {},
      () => !typed,
    )
    expect(there.said).toEqual([])
    typed = false
    const asked = there.updates()
    vi.advanceTimersByTime(LOOK_EVERY_MS)
    // The look asks the machine for its worker too, which is how a home-screen
    // app nobody navigates hears of a new shell at all.
    expect(there.updates()).toBeGreaterThan(asked)
    expect(there.said).toEqual([{ tade: 'update' }])
  })
})

describe('the page’s files changed on the machine', () => {
  it('asks the worker for the new shell where there is one, and reloads nothing itself', async () => {
    vi.useFakeTimers()
    const there = browser(false)
    const { shellChanged } = await page()
    expect(await shellChanged(() => true)).toBe('asked')
    expect(there.updates()).toBe(1)
    expect(there.reloads()).toBe(0)
  })

  it('is a reload where no worker keeps the page, and a bar where something is typed', async () => {
    browser(false)
    vi.stubGlobal('navigator', {
      serviceWorker: { controller: null, getRegistration: async () => undefined },
    })
    const { shellChanged } = await page()
    expect(await shellChanged(() => true)).toBe('reload')
    expect(await shellChanged(() => false)).toBe('held')
  })
})
