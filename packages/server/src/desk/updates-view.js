// Settings › Updates on the server's desk (`self-update.ts`): the version
// running and the newest, the exact command an update runs, Update, Restart
// and Check, the last run's output, and what a restart would interrupt —
// each press asking first in the confirm sheet, naming what it interrupts.
//
// Only for whoever may change the server's settings: the server refuses
// anybody else's read (`desk-updates.ts`), and the page then draws no row.
// A press sends the count of what a restart would interrupt that it showed,
// and a server that counts otherwise answers with the list now, drawn again.
//
// While an update runs its output is read every two seconds; across a
// restart the page waits for the server to answer as another start of itself
// (`boot`), as Setup's quiet restart does, and never reads the gap as trouble.

import {
  askedSaid,
  interruptsSaid,
  pressesOf,
  restartAsk,
  runSaid,
  updateAsk,
  versionSaid,
} from '/desk/updates.js'

/** How often a run, or a restart, is looked at again. */
const EVERY_MS = 2_000
/** How long a restart is waited for before the page says it did not come back. */
const BACK_MS = 180_000

/**
 * The part of Settings that is Updates. `read` answers `/v1/updates` as
 * `{ status, json }`; `press(act, body)` answers a press the same way;
 * `confirm(ask)` is the confirm sheet; `redraw()` draws Settings again.
 */
export function updatesPart({ h, read, press, confirm, redraw }) {
  /** What the server last answered; null before, `false` where it is not this person's. */
  let state = null
  let said = ''
  let failed = false
  let following = null
  /** Set while a restart was asked for, so a quiet read is waited through rather than taken as the end. */
  let restarting = false

  const sleep = (ms) => new Promise((done) => setTimeout(done, ms))

  async function load() {
    try {
      const got = await read()
      if (got.status === 403 || got.status === 404) state = false
      else if (got.status !== 200) {
        said = got.json?.why ?? `The server answered ${got.status}.`
        failed = true
      } else {
        state = got.json
        if (state.running) follow()
      }
    } catch (error) {
      said = error.message
      failed = true
    }
    redraw()
  }

  /** Read again every two seconds while a run goes; then wait for the restart, where it led to one. */
  function follow(wasBoot = state?.boot ?? null) {
    if (following) return
    following = (async () => {
      const until = Date.now() + BACK_MS
      let away = false
      /** What the last read that failed said: the restart while it is down, said if it never comes back. */
      let last = null
      while (Date.now() < until) {
        await sleep(EVERY_MS)
        let got = null
        try {
          got = await read()
        } catch (error) {
          last = error
          away = true
          continue
        }
        if (got.status !== 200) {
          last = new Error(got.json?.why ?? `the server answered ${got.status}`)
          away = true
          continue
        }
        const now = got.json
        if (now.boot !== wasBoot) {
          state = now
          said = `The server is back, on Tade ${now.version}.`
          failed = false
          redraw()
          return
        }
        state = now
        redraw()
        // An update that moved Tade restarts the server a moment after it ends: waited for too.
        const moved = now.last?.ok && now.last.to !== now.last.from && now.restart.can
        if (!now.running && !away && !restarting && !moved) return
      }
      said = `The server did not come back within ${Math.round(BACK_MS / 1000)} seconds${last ? `: ${last.message ?? last}` : ''}.`
      failed = true
      redraw()
    })().finally(() => {
      following = null
      restarting = false
    })
  }

  async function act(which) {
    const ask = which === 'update' ? updateAsk(state) : restartAsk(state)
    if (!(await confirm(ask))) return
    said = which === 'update' ? 'Starting the update…' : 'Asking the server to start again…'
    failed = false
    redraw()
    const got = await press(which, { shown: state.interrupts.length }).catch((error) => ({
      status: 0,
      json: { why: error.message },
    }))
    if (got.status === 202) {
      said = which === 'update' ? 'Updating. What it prints is below.' : got.json.said
      if (which === 'restart') restarting = true
      follow(state.boot)
      return
    }
    // A count that moved comes back with the list now: drawn, to be pressed again.
    if (Array.isArray(got.json?.interrupts)) state = { ...state, interrupts: got.json.interrupts }
    said = got.json?.why ?? `The server answered ${got.status}.`
    failed = true
    redraw()
  }

  async function check() {
    said = 'Asking what is current…'
    failed = false
    redraw()
    const got = await press('check', {}).catch((error) => ({
      status: 0,
      json: { why: error.message },
    }))
    if (got.status === 200) {
      state = got.json
      said = state.newer
        ? `${state.newer}.`
        : state.cannotTell
          ? state.cannotTell
          : 'It is the newest.'
    } else {
      said = got.json?.why ?? `The server answered ${got.status}.`
      failed = true
    }
    redraw()
  }

  function runBlock(title, run) {
    return h(
      'section',
      { 'data-section': title },
      h('div', { class: 'sec-h' }, title),
      h(
        'p',
        { class: run.ended === null || run.ok ? 'muted' : 'reason mark-failed' },
        runSaid(run),
      ),
      h('p', {}, h('code', {}, run.command)),
      run.output.trim() === ''
        ? h('p', { class: 'muted' }, 'It printed nothing.')
        : h(
            'pre',
            { class: 'update-out', tabindex: '0', 'aria-label': `${title}: what it printed` },
            run.output,
          ),
    )
  }

  return {
    load,
    /** Whether this person is shown Updates at all. */
    shown() {
      return state !== false
    },
    /** The line under its row in Settings' list. */
    line() {
      if (state === null) return failed ? said : 'Reading…'
      if (state === false) return ''
      if (state.running) return 'Updating now…'
      return versionSaid(state)
    },
    /** Its pane, under a head with `back`. */
    view(back) {
      const head = h('div', { class: 'pane-head' }, back, h('h2', {}, 'Updates'))
      if (state === null || state === false)
        return [
          head,
          h(
            'div',
            { class: 'pane-body' },
            h('p', { class: failed ? 'said is-error' : 'muted' }, said || 'Reading…'),
          ),
        ]
      const presses = pressesOf(state)
      const last = state.running ?? state.last
      return [
        head,
        h(
          'div',
          { class: 'pane-body', 'data-page': 'updates' },
          h(
            'dl',
            { class: 'facts' },
            h('dt', {}, 'Running'),
            h('dd', {}, `Tade ${state.version}`),
            h('dt', {}, 'Newest'),
            h(
              'dd',
              {},
              state.newer ??
                (state.asked && !state.cannotTell ? 'this one' : (state.cannotTell ?? 'not asked')),
              ' ',
              h('span', { class: 'muted' }, `(${askedSaid(state, Date.now())})`),
            ),
            h('dt', {}, 'Installed'),
            h(
              'dd',
              {},
              state.install ?? (state.from === 'checkout' ? 'a checkout' : 'cannot tell'),
            ),
            h('dt', {}, 'An update runs'),
            h('dd', {}, state.command ? h('code', {}, state.command) : (state.cannot ?? 'nothing')),
          ),
          h(
            'div',
            { class: 'acts' },
            h(
              'button',
              {
                type: 'button',
                class: 'primary',
                'data-press': 'update',
                disabled: !presses.update.on,
                title: presses.update.why,
                onclick: () => act('update'),
              },
              'Update',
            ),
            h(
              'button',
              {
                type: 'button',
                class: 'quiet',
                'data-press': 'restart',
                disabled: !presses.restart.on,
                title: presses.restart.why,
                onclick: () => act('restart'),
              },
              'Restart',
            ),
            h(
              'button',
              { type: 'button', class: 'bare small aside', 'data-press': 'check', onclick: check },
              'Check now',
            ),
          ),
          h('p', { class: `said${failed ? ' is-error' : ''}`, role: 'status' }, said),
          presses.update.on || !presses.update.why
            ? null
            : h('p', { class: 'muted' }, presses.update.why),
          presses.restart.on || !presses.restart.why
            ? null
            : h('p', { class: 'muted' }, `Restart: ${presses.restart.why}`),
          h(
            'section',
            { 'data-section': 'A restart interrupts' },
            h('div', { class: 'sec-h' }, 'A restart interrupts'),
            h('p', { class: 'muted' }, interruptsSaid(state.interrupts)),
            state.interrupts.length === 0
              ? null
              : h('ul', {}, ...state.interrupts.map((one) => h('li', {}, one.what))),
          ),
          last ? runBlock(state.running ? 'Running now' : 'Last update', last) : null,
          h(
            'p',
            { class: 'muted' },
            'Owner and admin only. Update runs only the command above, read off how this server was installed; Tade on this server does the same when you ask it to update.',
          ),
        ),
      ]
    },
  }
}
