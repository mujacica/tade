import { runInNewContext } from 'node:vm'
import { afterEach, describe, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { OLD_PAGES, RETIRING_WORKER } from '../src/retired.ts'
import { Server } from '../src/server.ts'

// A phone or an installed app that held the away view this address served
// before the server (`tade web`) still has its service worker, which drew
// "the machine is not answering" over the desk for days. The server answers
// `/sw.js` with a worker that removes itself and opens the desk, and the old
// page's addresses lead to the desk. The worker runs here against a fake
// worker scope: its caches, its registration and its pages.

const running: Server[] = []
afterEach(async () => {
  for (const one of running.splice(0)) await one.close().catch(() => {})
})

async function open(): Promise<string> {
  const server = await Server.open({
    home: tmp('tade-server-retired-'),
    socket: false,
    journal: { batch: { events: 64, ms: 1 } },
    link: { port: 0 },
  })
  running.push(server)
  return `http://127.0.0.1:${server.port}`
}

describe('an old away view on the server’s address', () => {
  it('is answered at /sw.js with the retiring worker, never a 404, and never kept', async () => {
    const at = await open()
    const answer = await fetch(new URL('/sw.js', at))
    expect(answer.status).toBe(200)
    expect(answer.headers.get('content-type')).toMatch(/^text\/javascript/)
    expect(answer.headers.get('cache-control')).toBe('no-store')
    expect(await answer.text()).toBe(RETIRING_WORKER)
  })

  it('leads each of its old pages to the desk, and the desk is still the desk', async () => {
    const at = await open()
    for (const path of OLD_PAGES) {
      const answer = await fetch(new URL(path, at), { redirect: 'manual' })
      expect([path, answer.status, answer.headers.get('location')]).toEqual([path, 302, '/'])
    }
    const desk = await fetch(new URL('/', at))
    expect(desk.status).toBe(200)
    expect(desk.headers.get('content-type')).toMatch(/^text\/html/)
  })
})

/** A worker scope as far as the retiring worker reaches into it. */
function scope() {
  const heard = new Map<string, (event: unknown) => void>()
  const caches = new Set(['tade-shell-abc', 'tade-view', 'somebody-elses'])
  const did: string[] = []
  const page = (url: string, controlled: boolean) => ({
    url,
    told: [] as unknown[],
    postMessage(message: unknown) {
      this.told.push(message)
    },
    async navigate(to: string) {
      if (!controlled) throw new TypeError('not controlled by this worker')
      did.push(`navigate ${to}`)
      return this
    },
  })
  const pages = [page('https://tade.example/', true), page('https://tade.example/next', false)]
  const self = {
    addEventListener: (type: string, listener: (event: unknown) => void) =>
      heard.set(type, listener),
    skipWaiting: async () => void did.push('skipWaiting'),
    caches: {
      keys: async () => [...caches],
      delete: async (name: string) => caches.delete(name),
    },
    clients: {
      claim: async () => void did.push('claim'),
      matchAll: async (opts: unknown) => {
        expect(opts).toEqual({ type: 'window', includeUncontrolled: true })
        return pages
      },
    },
    registration: {
      unregister: async () => {
        did.push('unregister')
        return true
      },
    },
  }
  /** Fires `type` and waits for what it asked to be waited for. */
  const fire = async (type: string) => {
    const waits: Promise<unknown>[] = []
    heard.get(type)?.({ waitUntil: (done: Promise<unknown>) => waits.push(done) })
    await Promise.all(waits)
  }
  return { self, caches, did, pages, fire }
}

describe('the retiring worker', () => {
  it('takes over at once, removes Tade’s caches and itself, and opens each page again', async () => {
    const one = scope()
    runInNewContext(RETIRING_WORKER, { self: one.self })
    await one.fire('install')
    expect(one.did).toEqual(['skipWaiting'])
    await one.fire('activate')
    // Somebody else's cache on the same address is not Tade's to delete.
    expect([...one.caches]).toEqual(['somebody-elses'])
    expect(one.did).toEqual([
      'skipWaiting',
      'claim',
      'unregister',
      'navigate https://tade.example/',
    ])
    // A page it cannot navigate is told, and the rest still happens.
    for (const page of one.pages) expect(page.told).toEqual([{ tade: 'gone' }])
  })

  it('answers nothing from a copy: it has no fetch listener at all', () => {
    const one = scope()
    const types: string[] = []
    runInNewContext(RETIRING_WORKER, {
      self: { ...one.self, addEventListener: (type: string) => types.push(type) },
    })
    expect(types.sort()).toEqual(['activate', 'install'])
  })
})
