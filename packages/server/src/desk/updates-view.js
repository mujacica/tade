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
  let followingNow = null
  /** Set while a restart was asked for, so a quiet read is waited through rather than taken as the end. */
  let restarting = false

  const sleep = (ms) => new Promise((done) => setTimeout(done, ms))

  async function load() {
    try {
      const seen = readOf(await read())
      if (seen.hidden) state = false
      else if (seen.failed) {
        said = seen.failed
        failed = true
      } else {
        state = seen.state
        if (state.running) follow()
      }
    } catch (error) {
      said = error.message
      failed = true
    }
    redraw()
  }

  /** Read again every two seconds while a run goes, then through its restart (`followed`). */
  function follow(wasBoot = state?.boot ?? null) {
    if (followingNow) return
    let track = following({ wasBoot, since: Date.now(), waitMs: BACK_MS, restarting })
    followingNow = (async () => {
      for (;;) {
        await sleep(EVERY_MS)
        const got = await read().then(
          (answer) => ({ got: answer }),
          (error) => ({ error }),
        )
        const step = followed(track, got, Date.now())
        track = step.track
        if (step.state) state = step.state
        if (step.said !== null) {
          said = step.said
          failed = step.failed
        }
        redraw()
        if (step.end) return
      }
    })().finally(() => {
      followingNow = null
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
    const done = pressedOf(which, got)
    said = done.said
    failed = done.failed
    // A count that moved comes back with the list now: drawn, to be pressed again.
    if (done.interrupts) state = { ...state, interrupts: done.interrupts }
    if (done.restarting) restarting = true
    if (done.follow) follow(state.boot)
    else redraw()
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
