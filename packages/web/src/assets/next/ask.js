// The Desk's one way of asking the machine anything, and the stream it listens
// to: the session's routes, reopened where it drops.

import { backoffAt, outsideOf } from '../live.js'
import { applyDelta, applySnapshot } from '../store.js'
import { beatOver, partsIn } from './talk-lines.js'

/**
 * Ask, with this session's own word against a page elsewhere asking for you.
 * `status` 0 is nothing came back at all. `held.unproven` is told when the
 * machine wants the passkey again, and `held.ended` when this session is over.
 */
export function asker(held) {
  return async function ask(method, given, asked, signal) {
    // On another place chosen on the rail (`held.place`), everything asked is
    // that place's (`placed`): one page, whichever machine it draws.
    const { path, body } = placed(held.place?.() ?? 'here', method, given, asked)
    // A row is hidden as this is pressed. Let this small, fixed-shape act
    // outlive a reload so the window receives it and keeps that row hidden;
    // other acts can carry words too large for the browser's keepalive budget.
    const keepalive = method === 'POST' && path === '/api/act/remove'
    const headers = {}
    if (body !== undefined) headers['content-type'] = 'application/json'
    const csrf = held.session?.csrf
    if (csrf !== undefined && csrf !== null) headers['x-tade-csrf'] = csrf
    let answer = null
    try {
      answer = await fetch(path, {
        method,
        headers,
        credentials: 'same-origin',
        cache: 'no-store',
        ...(keepalive ? { keepalive: true } : {}),
        ...(signal === undefined ? {} : { signal }),
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      })
    } catch {
      return { status: 0, body: null }
    }
    let said = null
    try {
      said = await answer.json()
    } catch {
      said = null
    }
    if (said?.error === 'unproven') held.unproven?.()
    if (said?.error === 'no_session') held.ended?.()
    return { status: answer.status, body: said }
  }
}

/**
 * What the paths this machine's page carries to another place: an act's body
 * gets `place` (`places.ts`' `bodyPlace`), which the machine carries there; a
 * read gets `m=`, which the machine answers out of what that place said, or
 * refuses in words. The session's own routes — who this device is, its
 * passkey, its notifications — are this machine's whichever place is drawn.
 */
export function placed(place, method, path, body) {
  if (place === 'here' || !OF_A_PLACE.test(path)) return { path, body }
  if (method === 'POST' && path.startsWith('/api/act/') && body && typeof body === 'object')
    return { path, body: { ...body, place } }
  if (method !== 'GET') return { path, body }
  return { path: `${path}${path.includes('?') ? '&' : '?'}m=${encodeURIComponent(place)}`, body }
}

/** The routes whose answers are a machine's work, not this device's session. */
const OF_A_PLACE = /^\/api\/(act|agent|tree|plain|documents|document|chat|inbox|talk|shells)\b/

/** What a refusal says, for a line under a press. */
export function sentence(answer) {
  if (answer.status === 0) return 'The machine is not answering.'
  if (typeof answer.body?.said === 'string') return answer.body.said
  return 'Something went wrong here.'
}

/**
 * The live stream into `store`. `on` hears what it needs drawn: `changed()` for
 * anything new, and each thing the machine says about the connection.
 */
export function stream(store, ask, on) {
  let source = null
  /**
   * The place it follows (`?m=`, `places.ts`): this machine where `here`,
   * another's projection where its id — one stream per place, never moved.
   */
  const place = on.place?.() ?? 'here'
  /** One orchestrator's conversation (`?o=`, `talks.js`), or the machine whole. */
  const talk = on.talk ?? null
  let timer = null
  const state = { open: false, lastAt: Date.now(), ended: null, tries: 0 }

  const alive = () => {
    state.open = true
    state.lastAt = Date.now()
  }
  const later = () => {
    clearTimeout(timer)
    timer = setTimeout(() => void again(), backoffAt(state.tries))
  }

  function took(event, apply) {
    alive()
    let frame = null
    try {
      frame = JSON.parse(event.data)
    } catch (err) {
      on.broke(`a message from the machine could not be read: ${err.message}`)
      return
    }
    on.broke(apply(frame))
    on.changed()
  }

  function open() {
    source?.close()
    // Words as they are written, between two beats (`src/parts.ts`).
    const mine = new EventSource(
      talk !== null
        ? `/api/stream?o=${encodeURIComponent(talk)}`
        : place === 'here'
          ? '/api/stream?parts=1'
          : `/api/stream?m=${encodeURIComponent(place)}`,
    )
    source = mine
    mine.addEventListener('open', () => {
      alive()
      state.tries = 0
      state.ended = null
      on.back()
      on.changed()
    })
    mine.addEventListener('snapshot', (event) =>
      took(event, (f) => {
        beatOver(store, f, true)
        return applySnapshot(store, f)
      }),
    )
    mine.addEventListener('delta', (event) =>
      took(event, (f) => {
        const refused = applyDelta(store, f)
        beatOver(store, f, false)
        return refused
      }),
    )
    mine.addEventListener('part', (event) =>
      took(event, (parts) => {
        partsIn(store, parts)
        return null
      }),
    )
    mine.addEventListener('resync', () => alive())
    mine.addEventListener('notice', (event) => {
      mine.close()
      state.open = false
      if (on.ending()) later()
      else state.ended = toldIn(event.data)
      on.changed()
    })
    mine.addEventListener('revoked', () => {
      mine.close()
      on.signedOut()
    })
    mine.addEventListener('reload', () => {
      alive()
      on.reload()
    })
    mine.addEventListener('restart', (event) => {
      alive()
      on.restart(restartVersionOf(event.data))
      on.changed()
    })
    mine.addEventListener('too_many', () => {
      mine.close()
      state.open = false
      state.ended = 'This device has too many pages of Tade open.'
      on.changed()
    })
    mine.addEventListener('error', () => {
      state.open = false
      on.changed()
      // Closed for good (a `204`, an ended session): asked again, on the clock.
      if (mine.readyState !== 2 || source !== mine) return
      mine.close()
      later()
    })
  }

  async function again() {
    const mine = await ask('GET', '/api/devices')
    if (outsideOf(mine.status) === 'unpaired') {
      on.signedOut()
      return
    }
    if (mine.status === 200 && mine.body !== null) on.devices(mine.body)
    state.tries += 1
    open()
  }

  return {
    state,
    open,
    /** Stop following: what a page that chose another machine does with that machine's stream. */
    close() {
      clearTimeout(timer)
      source?.close()
      source = null
      state.open = false
    },
    /** A page looked at again, or a press to try now: no waiting for the clock. */
    now() {
      if (source !== null && source.readyState !== 2 && state.open) return
      state.tries = 0
      state.ended = null
      clearTimeout(timer)
      void again()
    },
  }
}

function toldIn(data) {
  try {
    const frame = JSON.parse(data)
    if (typeof frame.said === 'string') return frame.said
  } catch {
    // Said without words: the sentence below.
  }
  return 'Tade is closing, so this page stopped updating.'
}

/**
 * The version a `restart` frame says is on disk (`Streams.restartAll`); `''`
 * where it names none — the away view's own code changed under live reload.
 */
export function restartVersionOf(data) {
  try {
    const version = JSON.parse(data)?.version
    return typeof version === 'string' ? version : ''
  } catch (err) {
    if (err instanceof SyntaxError) return ''
    throw err
  }
}
