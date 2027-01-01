import { describe, expect, it } from 'vitest'
import {
  ACTS,
  ASKS,
  CONNECTS,
  LIFECYCLE,
  MACHINE,
  PUSHES,
  ROUTES,
  routeFor,
  routesFor,
} from '../src/routes.ts'
import { SHARED } from '../src/shared.ts'
import { OFF, type Surface } from '../src/surface.ts'

// Read-only, enforced by absence, asserted in one file.
//
// DESIGN.md asked for "every entry is a GET", and that test cannot pass against
// DESIGN.md's own Phase 1 — which has a `POST` that mints a session and a
// `DELETE` that destroys one. What is asserted instead is the invariant the
// GET-only claim was reaching for, and it is the stronger of the two:
//
//   **No route mutates a project or a task.**

describe('the shape of the table', () => {
  it('has exactly the lifecycle routes as its non-GET routes, by name', () => {
    const changing = ROUTES.filter((route) => route.method !== 'GET')
    expect(changing.map((route) => route.name).sort()).toEqual([...LIFECYCLE].sort())
    // All five are session lifecycle: this browser's own credential, created,
    // destroyed and proved with its passkey, and a device's word that its own
    // page is being looked at (`looking.ts`) — none of which touches a
    // project or a task. A sixth fails this test until somebody
    // puts it in `LIFECYCLE` deliberately, which is the conversation the claim
    // is for.
    expect(changing.map((route) => `${route.method} ${route.path}`).sort()).toEqual([
      'DELETE /api/devices/:id',
      'POST /api/looking',
      'POST /api/pair',
      'POST /api/passkey/answer',
      'POST /api/passkey/challenge',
    ])
  })

  it('marks every non-GET route as mutating, and no GET route as one', () => {
    for (const route of ROUTES) expect(route.mutates, route.name).toBe(route.method !== 'GET')
  })

  it('has exactly one route that mints a credential, and it is the pairing route', () => {
    // `/api/pair` cannot present a token it has not minted, so
    // it is the one route with no session to take one from. The exemption is
    // this route and no other, which is what this line is for.
    const opens = ROUTES.filter((route) => route.opens === true)
    expect(opens.map((route) => route.path)).toEqual(['/api/pair'])
  })

  it('never has a public mutating route that is not that one', () => {
    // The dangerous combination: no session needed *and* it changes something.
    // Exactly one route may be it, and it is the one whose authorisation is a
    // keypress at the machine.
    const both = ROUTES.filter((route) => route.public === true && route.mutates)
    expect(both.map((route) => route.name)).toEqual(['pair'])
    for (const route of both) expect(route.opens, route.name).toBe(true)
  })

  it('has one route that is answered with the worker, and it is at the root', () => {
    // A worker may only control paths under the folder it was served from, so
    // `/sw.js` is the only place one can be served for a page whose screens
    // are all at the root. It is public like the shell, carries no data and is
    // not a `page` — `assets.ts` reads that field to decide which of the
    // two kinds of made answer a path is.
    const worker = ROUTES.filter((route) => route.name === 'worker')
    expect(worker.map((route) => `${route.method} ${route.path}`)).toEqual(['GET /sw.js'])
    expect(worker[0]?.public).toBe(true)
    expect(worker[0]?.mutates).toBe(false)
    expect(worker[0]?.page).toBeUndefined()
    expect(worker[0]?.path.split('/').length).toBe(2)
  })

  it('has only the assets and the five addresses owning everything under them', () => {
    // Everything under the files is Tade's own source, the same for everybody,
    // and anything it draws comes from a route that needs a session. An
    // address is led to the Desk out of its path alone (`addresses.ts`), and
    // reads nothing by it.
    const under = ROUTES.filter((route) => route.under === true)
    expect(under.map((route) => route.path)).toEqual(['/t', '/d', '/i', '/f', '/c', '/assets'])
    for (const route of under)
      expect(route.leads === true, route.name).toBe(route.path !== '/assets')
    for (const route of under) {
      expect(route.method, route.name).toBe('GET')
      expect(route.public, route.name).toBe(true)
      expect(route.mutates, route.name).toBe(false)
    }
  })

  it('needs no more than `read` for anything in this phase', () => {
    // The scope vocabulary has four words so that a verb can say it needs more
    // than one. Nothing in Phase 1 does, and the guard's trusted-origin rule
    // is written for the ones that will.
    for (const route of ROUTES) expect(route.needs, route.name).toBe('read')
  })

  it('serves no route that reads, writes or publishes anything of the machine’s', () => {
    // The absences, named: each of these is a `never remote` line
    // and a route somebody could add without noticing they had crossed
    // one. A path not in the table is a `404`, so keeping them absent
    // costs nothing.
    const paths = ROUTES.map((route) => route.path)
    for (const forbidden of [
      '/api/config',
      '/api/grant',
      '/api/intake',
      '/api/publish',
      // `/api/push` is a **git** push, which is a `never remote` line. What a
      // device may ask about notifications is `/api/notify/...` in `PUSHES`,
      // deliberately spelt differently: two meanings of one word in a route
      // table is the ambiguity somebody resolves by guessing.
      '/api/push',
      '/api/merge',
      '/api/agent',
      '/api/run',
      '/api/command',
      '/api/secret',
      '/api/accounts',
      '/api/extensions',
      '/api/mcp',
      '/api/approvals',
      '/api/override',
    ])
      expect(paths, forbidden).not.toContain(forbidden)
  })

  it('reads and writes no setting', () => {
    // A phone reads and changes the settings by the verb `set`, which acting
    // alone builds, so no route here touches one.
    expect(ROUTES.filter((route) => route.path.startsWith('/api/settings'))).toEqual([])
  })

  it('never lets a device revoke another: there is no route shaped to', () => {
    // The sign-out route takes an id and refuses any id but the caller's own
    // (`server.ts`), and there is no route at all for revoking by someone
    // else's — the thing that grants authority is never reachable from inside
    // the authority it granted.
    expect(ROUTES.some((route) => route.path === '/api/devices' && route.mutates)).toBe(false)
    expect(ROUTES.some((route) => route.name.includes('grant'))).toBe(false)
  })

  it('names each route once', () => {
    expect(new Set(ROUTES.map((route) => route.name)).size).toBe(ROUTES.length)
    expect(new Set(ROUTES.map((route) => `${route.method} ${route.path}`)).size).toBe(ROUTES.length)
  })
})

describe('the three tables a setting turns on', () => {
  it('puts nothing in the base table, so read-only stays an absence', () => {
    // Each of the three is a second table `routesFor` adds only where its own
    // setting says so, which is why `ROUTES` is still the list somebody checks
    // read-only against in forty lines.
    const paths = ROUTES.map((route) => route.path)
    for (const route of [...ACTS, ...ASKS, ...PUSHES]) {
      expect(paths, route.path).not.toContain(route.path)
    }
  })

  it('serves none of them with every setting off', () => {
    // The machine's own table is not one of them: no setting turns it on,
    // because each is what the person may do here. Nor is the connect table,
    // which answers only this machine and a callback's word.
    expect(routesFor(OFF)).toEqual([...ROUTES, ...MACHINE, ...CONNECTS])
  })

  it('builds a reader’s door only where shares are handed over, and it reads one thing', () => {
    expect(routesFor(OFF, { sharing: true })).toEqual([
      ...ROUTES,
      ...SHARED,
      ...MACHINE,
      ...CONNECTS,
    ])
    // The page is the one public route, and carries no data; the rest are a
    // reader's, asked a live share in place of a session — and the one that
    // writes is the comment, which waits for the person.
    expect(SHARED.filter((one) => one.public === true).map((one) => one.path)).toEqual(['/s'])
    for (const route of SHARED.filter((one) => one.public !== true)) {
      expect(route.shares, route.path).toBe(true)
      expect(route.path.startsWith('/api/shared'), route.path).toBe(true)
      expect([route.verb, route.says, route.notifies, route.here], route.path).toEqual([
        undefined,
        undefined,
        undefined,
        undefined,
      ])
    }
    expect(SHARED.filter((one) => one.mutates).map((one) => one.name)).toEqual(['shared comment'])
    // Nothing else is a reader's.
    for (const route of [...ROUTES, ...MACHINE, ...CONNECTS, ...ACTS]) {
      expect(route.shares, route.path).toBeUndefined()
    }
  })

  it('serves each of them only where its own setting is on', () => {
    const on = (over: Partial<Surface>) =>
      routesFor({ ...OFF, enabled: true, ...over }).map((route) => route.path)
    expect(on({ acting: true })).toContain('/api/act/park')
    expect(on({ talking: true })).toContain('/api/ask/ask')
    expect(on({ talking: true })).not.toContain('/api/act/park')
    // The third, and the asymmetry worth asserting the other way round:
    // acting on builds no path to subscribe, and subscribing on none to act.
    expect(on({ pushing: true })).toContain('/api/notify/subscribe')
    expect(on({ pushing: true })).toContain('/api/notify/forget')
    expect(on({ pushing: true })).not.toContain('/api/act/park')
    expect(on({ acting: true, talking: true })).not.toContain('/api/notify/subscribe')
    // No setting builds a path of its own for a setting or a draft: both are verbs
    // (`set`, `template`), which acting alone builds.
    const every = on({ acting: true, talking: true, pushing: true, installing: true })
    expect(every.filter((path) => path.startsWith('/api/settings'))).toEqual([])
    expect(every.filter((path) => path.startsWith('/api/draft'))).toEqual([])
  })

  it('needs no more than read to be told, which is the honest scope', () => {
    // Being told that two things want you reveals nothing this device could
    // not already read. The trusted-origin layer the guard applies above
    // `read` is therefore not reached, and `admitPush` re-asks it instead —
    // which `test/pushed.test.ts` is what holds.
    for (const route of PUSHES) expect(route.needs, route.path).toBe('read')
  })

  it('has no route that asks for a notification to be sent', () => {
    // A device able to ask for one would be a device able to make this machine
    // POST to an address of its choosing, at a rate of its choosing — which is
    // the whole of what `endpoint.ts` exists to stop being interesting.
    const every = routesFor({
      ...OFF,
      enabled: true,
      acting: true,
      talking: true,
      pushing: true,
    })
    const paths = every.map((route) => route.path)
    for (const forbidden of [
      '/api/notify/send',
      '/api/notify/test',
      '/api/notify',
      '/api/notify/all',
      '/api/notify/devices',
    ]) {
      expect(paths, forbidden).not.toContain(forbidden)
    }
  })

  it('gives every route in the three tables exactly one of the three jobs', () => {
    // A route reaches a `WebActing` method, a `WebAsking` one or a `WebPushing`
    // one, and never two: two would be a handler that had to choose, which is
    // the shape `carryOut` answers with a `404`.
    for (const route of [...ACTS, ...ASKS, ...PUSHES]) {
      const jobs = [route.verb, route.says, route.notifies].filter((one) => one !== undefined)
      expect(jobs, route.path).toHaveLength(1)
      expect(route.method, route.path).toBe('POST')
      expect(route.mutates, route.path).toBe(true)
      // None of them is public: a save, an act and a message each need a
      // session, every time.
      expect(route.public, route.path).toBeUndefined()
    }
  })

  it('still has no route that publishes, grants or reaches a credential, but Settings › Accounts', () => {
    // The list `LOCAL_ONLY_ACTS` names, asserted against the whole of what
    // this listener can ever serve rather than trusted as a sentence. The
    // exception is `MACHINE`'s Settings › Accounts (`accounts.ts`), held below.
    const every = routesFor({
      ...OFF,
      enabled: true,
      acting: true,
      talking: true,
      pushing: true,
    })
    const paths = every.map((route) => route.path)
    for (const forbidden of [
      '/api/publish',
      '/api/draft/publish',
      '/api/draft/new',
      '/api/draft/remove',
      '/api/draft/reject',
      '/api/persona',
      '/api/grant',
      '/api/config',
      '/api/settings/set',
      '/api/settings/key',
      '/api/settings/secret',
      '/api/settings/grant',
    ]) {
      expect(paths, forbidden).not.toContain(forbidden)
    }
    // Accounts are added, signed in and chosen only by the person: at this
    // machine's door, or from a device they paired.
    const accounts = every.find((one) => one.path === '/api/accounts')
    expect(MACHINE).toContain(accounts)
    expect(accounts).toMatchObject({ here: true })
    // **Nothing under `/api/settings` with every capability on**: a phone
    // changes a setting by the verb `set`.
    expect(every.filter((route) => route.path.startsWith('/api/settings'))).toEqual([])
  })
})

describe('the doorbells', () => {
  // A webhook is a Tade Server's (design §16): no table here answers one,
  // whatever the surface, a public name included.
  it('are no path of the away view', () => {
    const every = routesFor({
      ...OFF,
      enabled: true,
      acting: true,
      talking: true,
      pushing: true,
      publicName: 'tade.example.com',
    })
    expect(every.filter((route) => route.path.startsWith('/hooks'))).toEqual([])
  })
})

describe('the machine’s own table', () => {
  it('is six routes, at this machine’s own door and a paired device’s, and none of the five jobs', () => {
    // Tade started again on the code on disk now (`restarted.ts`), the
    // orchestrator's sign-in driven from the phone (`signing-in.ts`), Settings
    // › Accounts (`accounts.ts`), Settings › Projects (`projects.ts`), and the away view's own devices and codes
    // (`away-there.ts`), and shares (`shared.ts`) — named here, by path, so another cannot join them
    // without this line changing. Each is what the page asks; a paired device
    // is asked what acting asks off this machine's door (`test/theirs.test.ts`).
    expect(MACHINE.map((route) => `${route.method} ${route.path}`)).toEqual([
      'POST /api/restart',
      'POST /api/orchestrator/sign-in',
      'POST /api/accounts',
      'POST /api/projects',
      'POST /api/away',
      'POST /api/shares',
    ])
    for (const route of MACHINE) {
      expect(route.here, route.path).toBe(true)
      expect(route.mutates, route.path).toBe(true)
      expect(route.public, route.path).toBeUndefined()
      const jobs = [route.verb, route.says, route.notifies]
      expect(
        jobs.filter((one) => one !== undefined),
        route.path,
      ).toEqual([])
    }
  })
})

describe('the connect pages', () => {
  // Turning a source on is the person's, so the page and its
  // presses are this machine's alone, and where GitHub sends the browser back
  // is answered only for a word one of those presses minted (`connected.ts`).
  it('is a page, and each source’s presses and callbacks as its flow says, under /connect and never /api', () => {
    expect(CONNECTS.map((route) => `${route.method} ${route.path}`)).toEqual([
      'GET /connect',
      'POST /connect/github/make',
      'POST /connect/github/install',
      'GET /connect/github/made',
      'GET /connect/github/installed',
    ])
    // Each carries which press or callback it is, so nothing reads it out of a name.
    for (const route of CONNECTS.slice(1)) {
      expect(route.press ?? route.back, route.path).toBe(route.path.split('/').at(-1))
    }
  })

  it('answers the page and its presses on this machine alone, and the callbacks on any door', () => {
    for (const route of CONNECTS) {
      expect(route.needs, route.path).toBe('read')
      expect(route.public, route.path).toBeUndefined()
      expect(route.opens, route.path).toBeUndefined()
      const jobs = [route.verb, route.says, route.notifies]
      expect(
        jobs.filter((one) => one !== undefined),
        route.path,
      ).toEqual([])
      if (route.connects === 'back') {
        expect(route.method, route.path).toBe('GET')
        expect(route.here, route.path).toBeUndefined()
      } else {
        expect(route.here, route.path).toBe(true)
        expect(route.mutates, route.path).toBe(route.connects === 'press')
      }
    }
    // And no other table has a route that connects anything.
    for (const route of [...ROUTES, ...ACTS, ...ASKS, ...PUSHES, ...MACHINE]) {
      expect(route.connects, route.path).toBeUndefined()
    }
  })
})

describe('reading a conversation further back', () => {
  it('is one GET at read, changing nothing', () => {
    const found = ROUTES.find((one) => one.name === 'chat')
    expect(found).toMatchObject({ method: 'GET', needs: 'read', mutates: false })
    expect(found?.public).toBeUndefined()
    expect(found?.here).toBeUndefined()
    expect(routeFor('GET', '/api/chat')?.route.name).toBe('chat')
    // Nothing else reads a conversation, and nothing writes one.
    expect(routeFor('POST', '/api/chat')).toBeNull()
    for (const name of ['chat find', 'chat page', 'said find']) {
      const one = ROUTES.find((route) => route.name === name)
      expect(one).toMatchObject({ method: 'GET', needs: 'read', mutates: false })
      expect(one?.public).toBeUndefined()
      expect(one?.here).toBeUndefined()
    }
    expect(routeFor('GET', '/api/agent/sentry/away-projection/earlier')).toBeNull()
    expect(routeFor('GET', '/api/agent/sentry/away-projection/moments')).toBeNull()
  })
})

describe('matching a path to a route', () => {
  it('finds the route for a method and a path', () => {
    expect(routeFor('GET', '/')?.route.name).toBe('desk')
    expect(routeFor('GET', '/pair')?.route.name).toBe('pair page')
    expect(routeFor('GET', '/next')?.route.name).toBe('desk before')
    expect(routeFor('POST', '/api/pair')?.route.name).toBe('pair')
    expect(routeFor('GET', '/api/snapshot')?.route.name).toBe('snapshot')
  })

  it('finds nothing for the right path under the wrong method', () => {
    // A `404` and not a `405`, which would tell whoever is probing that the
    // path is real.
    expect(routeFor('POST', '/api/snapshot')).toBeNull()
    expect(routeFor('DELETE', '/')).toBeNull()
    expect(routeFor('PUT', '/api/pair')).toBeNull()
    expect(routeFor('PATCH', '/api/devices/abc')).toBeNull()
  })

  it('reads one segment into a parameter and never more', () => {
    expect(routeFor('DELETE', '/api/devices/00112233445566aa')?.params.id).toBe('00112233445566aa')
    // Two segments is not one: nothing matches, so nothing can smuggle a path
    // through a parameter.
    expect(routeFor('DELETE', '/api/devices/a/b')).toBeNull()
    expect(routeFor('DELETE', '/api/devices/')).toBeNull()
    expect(routeFor('DELETE', '/api/devices')).toBeNull()
  })

  it('reads everything under the files route as its tail', () => {
    expect(routeFor('GET', '/assets/boot.js')?.params.rest).toBe('boot.js')
    expect(routeFor('GET', '/assets/icons/a.svg')?.params.rest).toBe('icons/a.svg')
    // The folder itself is not a file.
    expect(routeFor('GET', '/assets')).toBeNull()
    expect(routeFor('GET', '/assetsx/a.js')).toBeNull()
  })

  it('finds nothing for a traversal, which the files route cannot represent', () => {
    // It *matches* the route, because the tail is just text — and then the
    // handler looks that text up in a map of the files that exist, which
    // answers nothing. A traversal here is not refused, it is unrepresentable.
    expect(routeFor('GET', '/assets/../../config.yaml')?.params.rest).toBe('../../config.yaml')
    expect(routeFor('GET', '/../../etc/passwd')).toBeNull()
  })
})
