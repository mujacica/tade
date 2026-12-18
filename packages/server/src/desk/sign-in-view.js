// A sign-in to somebody's own subscription — Claude's or ChatGPT's — in a safe
// box on the server's node (`sign-in.ts`), drawn wherever it is offered:
// Setup's Models step for whoever sets the server up, and You for everybody
// who may start work (`ownSignIns`, `desk-people.ts`). One flow, so its
// stages, its code and its countdown are the same in both: a box started, the
// vendor's page opened, then the code pasted there — or, for a device sign-in,
// entered on the vendor's page — and each stage the node reports drawn as it
// goes, never a countdown while it finishes. Whose sign-in it is, is the
// server's to decide by who pressed (`setup.ts`), never the page's.

import { explain, signInStages, waitsSaid } from '/desk/setup-flow.js'

/** How long a sign-in's link and code wait on the node (`SIGN_IN_MS`, ten minutes). */
const SIGN_IN_WAITS_MS = 10 * 60_000

/**
 * How long the desk waits for a sign-in's step on the node: longer than the
 * server waits for the node (`SIGN_IN_ASK_MS`, two minutes), so the server's
 * words for a node that did not answer arrive first.
 */
const SIGN_IN_WAIT_MS = 150_000

/** How often the desk asks where a sign-in being finished is. */
const STAGE_EVERY_MS = 1_000

/** The vendor page each sign-in opens, by its account (`SIGN_INS`), as its button says it. */
export const VENDOR = { claude: 'Claude', chatgpt: 'ChatGPT' }

/** Words with `a command` in them, the command drawn as code rather than between backticks. */
export const withCode = (h, text) =>
  String(text)
    .split(/`([^`]+)`/)
    .map((part, at) => (at % 2 === 1 ? h('code', {}, part) : part))

/**
 * An answer drawn: good, bad (`explain`'s said, fix and Details), or still
 * going. `copyLine` draws something to paste elsewhere, where the screen has
 * one.
 */
export function toldOf(h, one, copyLine = null) {
  if (!one) return null
  if (one.busy) return h('div', { class: 'told is-busy', role: 'status' }, one.busy)
  if (one.ok)
    return h(
      'div',
      { class: 'told is-good', role: 'status' },
      h('span', { class: 'ok' }, `✓ ${one.ok}`),
      one.more ? h('span', { class: 'muted' }, one.more) : null,
      one.copy && copyLine ? copyLine(one.copy) : null,
    )
  return h(
    'div',
    { class: 'told is-bad', role: 'alert' },
    h('span', { class: 'bad' }, one.said),
    one.fix ? h('span', {}, ...withCode(h, one.fix)) : null,
    one.details
      ? h('details', {}, h('summary', {}, 'Details'), h('code', { class: 'raw' }, one.details))
      : null,
  )
}

/**
 * One sign-in at a time, and its steps drawn. `h` makes an element; `post(path,
 * body, ms)` posts as the signed-in session and answers `{ status, json }`,
 * throwing only where the server could not be reached or did not answer;
 * `draw()` draws the screen again; `ended()` is told once a sign-in has
 * finished or stopped while finishing, and reads what is kept again (it draws).
 */
export function signInFlow({ h, post, draw, ended }) {
  /** The sign-in under way, if any: its phase, what the node gave back, and when. */
  let signIn = null
  /** What it came to: Signed in, or why not — kept until another begins. */
  let answer = null
  /** The code typed so far, kept across a redraw. */
  let typed = ''
  let ticker = null

  /** A step of the sign-in, as the server answered it, or its refusal thrown in its words. */
  async function asked(path, body, ms) {
    const done = await post(path, body, ms)
    if (done.status >= 300) throw new Error(done.json?.why ?? `the server answered ${done.status}`)
    return done.json
  }

  const button = (text, onclick, kind = 'primary', attrs = {}) =>
    h('button', { type: 'button', class: kind, onclick, ...attrs }, text)
  const acts = (...children) => h('div', { class: 'acts' }, ...children)
  /** The vendor's page, in a tab of its own. */
  const away = (text, href) =>
    h('a', { class: 'btn primary', href, target: '_blank', rel: 'noopener noreferrer' }, text)

  /** The steps of a sign-in to `account`: the box, the vendor's page, then the code. */
  function steps(account) {
    const vendor = VENDOR[account]
    const phase = signIn?.account === account ? signIn.phase : 'idle'
    const n = (state, ...children) => h('li', { class: state }, h('div', {}, ...children))
    const timer = h('p', { class: 'timer', 'data-timer': '' })
    const code = h('input', {
      name: 'code',
      autocomplete: 'off',
      spellcheck: 'false',
      type: 'text',
      placeholder: 'paste here',
      'aria-label': 'Code',
      value: typed || null,
      oninput: (event) => {
        typed = event.target.value
      },
    })
    const box =
      phase === 'idle' || phase === 'failed'
        ? n(
            '',
            'Start a safe box on this server',
            acts(button(phase === 'failed' ? 'Try again' : 'Start', () => begin(account))),
          )
        : phase === 'starting'
          ? n('', h('span', { class: 'work', 'data-starting': '' }, signIn.said))
          : n(
              'done',
              h('span', { class: 'ok' }, 'Box ready'),
              h(
                'span',
                { class: 'muted' },
                ` · took ${Math.max(1, Math.round(signIn.took / 1000))} s`,
              ),
            )
    const open = phase === 'open' || phase === 'finishing'
    const device = open && signIn.began.code
    const link = open
      ? n(
          '',
          device ? `Open ${vendor}, sign in, and enter this code:` : `Open ${vendor} and sign in`,
          acts(away(`Open ${vendor} ↗`, signIn.began.link)),
          device ? h('p', { class: 'code' }, signIn.began.code) : null,
        )
      : n('later', `Open ${vendor} and sign in`)
    const finishing = button(
      phase === 'finishing' ? 'Finishing…' : device ? 'I’ve entered it' : 'Finish',
      () => finish(),
      'quiet',
      { disabled: phase === 'finishing' },
    )
    const pasteSays = device ? 'Then press Finish' : 'Paste the code it shows you'
    // Finishing, or stopped while finishing: each stage as the node saw it, never a countdown.
    const stopped = phase === 'failed' ? (signIn?.stopped ?? null) : null
    const paste =
      phase === 'finishing'
        ? n(
            '',
            pasteSays,
            stagesOf({ ...signIn.stage, account, device }),
            // Its progress could not be read: said, while the sign-in itself goes on.
            signIn.unread
              ? h(
                  'p',
                  { class: 'muted' },
                  `Its progress can’t be read just now (${signIn.unread}); the sign-in goes on.`,
                )
              : null,
          )
        : stopped
          ? n('', pasteSays, stagesOf({ ...stopped, account, failed: true }))
          : open
            ? n(
                '',
                pasteSays,
                device ? acts(finishing) : h('div', { class: 'copy' }, code, finishing),
                timer,
              )
            : n('later', pasteSays)
    if (phase === 'open') tick(timer)
    return h('ol', { class: 'steps', 'data-sign-in': account }, box, link, paste)
  }

  /** The stages of a sign-in being finished (`signInStages`), a line each. */
  function stagesOf(at) {
    const mark = { done: '✓', now: '…', later: '·', failed: '✗' }
    const tone = { done: 'ok', now: 'work', later: 'muted', failed: 'bad' }
    return h(
      'ul',
      { class: 'stages', role: 'status', 'aria-live': 'polite' },
      ...signInStages(at).map((one) =>
        h(
          'li',
          { class: `is-${one.state}` },
          h('span', { class: tone[one.state], 'aria-hidden': 'true' }, mark[one.state]),
          h(
            'span',
            {},
            h('span', { class: one.state === 'later' ? 'muted' : tone[one.state] }, one.label),
            one.note ? h('span', { class: 'muted' }, ` · ${one.note}`) : null,
          ),
        ),
      ),
    )
  }

  /**
   * Where the sign-in being finished is, asked of the server each second
   * until it is over; a question it could not answer is said beside the
   * stage rather than left looking like a stall.
   */
  async function followStages(began) {
    while (signIn?.phase === 'finishing' && signIn.began === began) {
      try {
        const got = await post(
          '/v1/setup/models/sign-in/state',
          { handle: began.handle },
          STAGE_EVERY_MS * 5,
        )
        if (signIn?.phase !== 'finishing' || signIn.began !== began) return
        if (got.status < 300 && got.json?.stage) {
          signIn.stage = { at: got.json.stage, ms: got.json.ms, within: got.json.within }
          signIn.unread = null
        } else signIn.unread = got.json?.why ?? `the server answered ${got.status}`
      } catch (error) {
        if (signIn?.phase !== 'finishing' || signIn.began !== began) return
        signIn.unread = String(error?.message ?? error)
      }
      draw()
      await new Promise((resolve) => setTimeout(resolve, STAGE_EVERY_MS))
    }
  }

  /** How long the link and code wait yet, said each second while the timer is drawn. */
  function tick(timer) {
    clearInterval(ticker)
    const say = () => {
      timer.textContent = waitsSaid(signIn.until - Date.now())
    }
    say()
    ticker = setInterval(() => {
      if (!timer.isConnected || signIn?.phase !== 'open') clearInterval(ticker)
      else say()
    }, 1_000)
  }

  async function begin(account) {
    answer = null
    typed = ''
    const started = Date.now()
    const at = { account, phase: 'starting', said: 'Starting a box… this can take a minute.' }
    signIn = at
    draw()
    try {
      const began = await asked('/v1/setup/models/sign-in', { account }, SIGN_IN_WAIT_MS)
      // Let go of while it started (another way picked, Cancel): its answer is nobody's now.
      if (signIn !== at) return
      signIn = {
        account,
        phase: 'open',
        began,
        took: Date.now() - started,
        until: Date.now() + SIGN_IN_WAITS_MS,
      }
    } catch (error) {
      if (signIn !== at) return
      signIn = { account, phase: 'failed' }
      answer = explain(error?.message ?? error, { account })
    }
    draw()
  }

  async function finish() {
    const at = signIn
    const pasted = typed.trim()
    clearInterval(ticker)
    at.phase = 'finishing'
    at.stage = { at: 'waiting', ms: 0, within: null }
    draw()
    followStages(at.began)
    try {
      await asked(
        '/v1/setup/models/sign-in/code',
        { handle: at.began.handle, ...(at.began.code ? {} : { code: pasted }) },
        SIGN_IN_WAIT_MS,
      )
      if (signIn !== at) return
      at.phase = 'done'
      typed = ''
      answer = {
        ok: `Signed in to ${VENDOR[at.account]}.`,
        more: 'Your agents use your plan. The sign-in stays on this server’s node.',
      }
    } catch (error) {
      if (signIn !== at) return
      // A sign-in that did not finish is over: begin again. Where it stopped stays drawn.
      signIn = {
        account: at.account,
        phase: 'failed',
        stopped: { ...at.stage, device: Boolean(at.began.code) },
      }
      answer = explain(error?.message ?? error, { account: at.account })
    }
    await ended()
  }

  return {
    steps,
    /** Where the sign-in to `account` is: idle, starting, open, finishing, done or failed. */
    phaseOf: (account) => (signIn?.account === account ? signIn.phase : 'idle'),
    /** What the last sign-in came to (`toldOf` draws it); null while none has. */
    get answer() {
      return answer
    },
    /** Let go of the sign-in drawn, whatever it had come to: its countdown stops. */
    reset() {
      clearInterval(ticker)
      signIn = null
      answer = null
      typed = ''
    },
    /** The screen was left: the countdown stops, and the sign-in waits where it was. */
    stop() {
      clearInterval(ticker)
    },
  }
}
