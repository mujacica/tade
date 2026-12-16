// The guided Setup, drawn (the plan Amir approved on 11 Dec 2026,
// `server-desk-rework.md` §3): a welcome, one screen per step — Node, Models,
// GitHub, Address, Apps, Extras — with a progress rail always in sight, then a
// checklist whose every row says what it needs, whether it is done and what
// to do next (`checklist`), and a failed one why, with Try again. What each screen knows of the server
// is the server's own answer (`GET /v1/setup`, `wizard.ts`); the words and the
// order are `setup-flow.js`'s.
//
// **One amber button per screen**, and "Skip for now" is plain text. **The
// answer is drawn under the button that caused it** — green with what came of
// it, or red with what happened, what to do, and the program's own words under
// Details — and stays with that screen until it is pressed again. **Every
// "applies after a restart" is one bar** across the top of Setup, with the one
// button or the one command that does it.
//
// Every write is the owner's passkey pressed for exactly that step (`write`,
// `setup.ts`), so a press says "Press your passkey" first, then what it is
// waiting on.

import {
  appSteps,
  checklist,
  checklistSaid,
  ENVIRONMENT_WORD,
  explain,
  lineDiff,
  STEPS,
  screenAfter,
  screenOf,
  signInStages,
  stepLine,
  waitsSaid,
} from '/desk/setup-flow.js'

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

/** How long the page waits for the server to come back after a restart, asking every two seconds. */
const RESTART_WAIT_MS = 90_000

const CARDS = [
  {
    id: 'claude-code',
    title: 'Claude subscription',
    blurb: 'Sign in once, in a safe box on this server.',
    tag: 'uses your plan',
    go: 'Continue with Claude',
  },
  {
    id: 'codex',
    title: 'ChatGPT subscription',
    blurb: 'Codex, signed in the same way.',
    go: 'Continue with ChatGPT',
  },
  {
    id: 'key',
    title: 'API key',
    blurb: 'Anthropic, OpenRouter or OpenAI. Tried before it’s kept.',
    go: 'Continue with a key',
  },
]

/** The vendor page each sign-in opens, as its button says it. */
const VENDOR = { 'claude-code': 'Claude', codex: 'ChatGPT' }

/** The routes a key is kept for, in the order and words the key screen offers them. */
const KEY_ROUTES = [
  { route: 'anthropic', title: 'Anthropic', placeholder: 'sk-ant-api03-…' },
  { route: 'openrouter', title: 'OpenRouter', placeholder: 'sk-or-v1-…' },
  { route: 'openai', title: 'OpenAI', placeholder: 'sk-proj-…' },
  { route: 'subscription', title: 'Claude token', placeholder: 'sk-ant-oat01-…' },
]

/**
 * Setup's screens. `h` makes an element (text is always text); `read()` is
 * the server's `GET /v1/setup` answer or null; `write(step, path, body, opts)`
 * presses the passkey for that step and posts, throwing the server's words;
 * `post(path, body, ms)` posts with a session; `place()` and `go(place)` are
 * the page's address; `leave(view)` opens another view of the desk.
 */
export function setupScreens({ h, read, write, post, place, go, leave }) {
  const root = h('div', { class: 'wiz-root' })
  let data = null
  let failed = null
  /** What each press came to, by the press: kept while its screen is open. */
  const answers = new Map()
  /** What the person picked or opened on each screen, kept as they move between them. */
  const picked = {
    model: null,
    models: 'choose',
    address: null,
    app: null,
    extra: null,
    org: false,
  }
  /** The sign-in under way, if any: its phase, what the node gave back, and when. */
  let signIn = null
  /** What GitHub's return pages said, until the person moves on. */
  let returned = null
  let ticker = null
  /** What was typed in each field, kept across a redraw so a refusal never empties the form; let go once kept. */
  const typed = new Map()

  const screen = () => screenOf(place().step, data?.wizard ?? null)
  const to = (step) => go({ ...place(), view: 'setup', step })

  async function refresh() {
    let got = null
    let why = 'Press Try again.'
    try {
      got = await read()
    } catch (error) {
      why = `${error?.message ?? error}. Press Try again.`
    }
    if (got === null) failed = `The setup steps could not be read. ${why}`
    else {
      failed = null
      data = got
    }
    draw()
  }

  // --- the pieces every screen is made of ---

  /** An answer under its button: good, bad (what happened, what to do, Details), or still going. */
  function answerOf(key) {
    return toldOf(answers.get(key))
  }

  /** An answer drawn: good, bad (`explain`'s said, fix and Details), or still going. */
  function toldOf(one) {
    if (!one) return null
    if (one.busy) return h('div', { class: 'told is-busy', role: 'status' }, one.busy)
    if (one.ok)
      return h(
        'div',
        { class: 'told is-good', role: 'status' },
        h('span', { class: 'ok' }, `✓ ${one.ok}`),
        one.more ? h('span', { class: 'muted' }, one.more) : null,
        one.copy ? copyLine(one.copy) : null,
      )
    return h(
      'div',
      { class: 'told is-bad', role: 'alert' },
      h('span', { class: 'bad' }, one.said),
      one.fix ? h('span', {}, one.fix) : null,
      one.details
        ? h('details', {}, h('summary', {}, 'Details'), h('code', { class: 'raw' }, one.details))
        : null,
    )
  }

  /**
   * Run a press: its answer says "busy" at once, then what came of it. A
   * refusal is explained (`explain`) and the press can be made again.
   */
  async function run(key, busy, does, about = {}) {
    answers.set(key, { busy })
    draw()
    try {
      const ok = await does()
      if (ok) answers.set(key, ok)
      else answers.delete(key)
      typed.clear()
    } catch (error) {
      answers.set(key, explain(error?.message ?? error, about))
    }
    await refresh()
  }

  /** Words with `a command` in them, the command drawn as code rather than between backticks. */
  const withCode = (text) =>
    String(text)
      .split(/`([^`]+)`/)
      .map((part, at) => (at % 2 === 1 ? h('code', {}, part) : part))

  function button(text, onclick, kind = 'primary', attrs = {}) {
    return h('button', { type: 'button', class: kind, onclick, ...attrs }, text)
  }

  /**
   * A link that leaves for another site, drawn as a button: in a tab of its
   * own, unless the site sends the browser back here (`here`), as GitHub's
   * install does.
   */
  function away(text, href, kind = 'primary', here = false) {
    return h(
      'a',
      here
        ? { class: `btn ${kind}`, href, rel: 'noreferrer' }
        : { class: `btn ${kind}`, href, target: '_blank', rel: 'noopener noreferrer' },
      text,
    )
  }

  /** Something to paste elsewhere, with a Copy that says it copied. */
  function copyLine(text) {
    const copy = button(
      'Copy',
      async () => {
        try {
          await navigator.clipboard.writeText(text)
          copy.textContent = 'Copied'
        } catch (error) {
          // No clipboard here (an insecure origin, a refused permission): selected to copy by
          // hand, and the browser's reason on the button for whoever wonders why.
          getSelection()?.selectAllChildren(code)
          copy.textContent = 'Selected: copy it'
          copy.title = String(error?.message ?? error)
        }
      },
      'quiet',
    )
    const code = h('code', { class: 'copyable' }, text)
    return h('div', { class: 'copy' }, code, copy)
  }

  function input(name, label, { placeholder = '', secret = true, held = false } = {}) {
    const field = h('input', {
      name,
      autocomplete: 'off',
      spellcheck: 'false',
      type: secret ? 'password' : 'text',
      placeholder: held ? 'kept · leave empty to keep it' : placeholder,
      value: typed.get(name) ?? null,
      oninput: (event) => typed.set(name, event.target.value),
    })
    return { field, row: h('label', { class: 'field' }, h('span', {}, label), field) }
  }

  const acts = (...children) => h('div', { class: 'acts' }, ...children)
  const skip = (text = 'Skip for now') => button(text, () => to(screenAfter(screen())), 'bare skip')
  const back = (text, onclick) => button(text, onclick, 'bare')

  /** The rail of six, the step open marked, the done ones ticked: always in sight. */
  function rail(open) {
    const steps = data.wizard.steps
    return h(
      'ol',
      { class: 'rail', 'aria-label': 'Setup steps' },
      ...steps.map((one, at) =>
        h(
          'li',
          {
            class: [one.id === open ? 'now' : null, one.done ? 'done' : null]
              .filter(Boolean)
              .join(' '),
            'aria-current': one.id === open ? 'step' : null,
          },
          h(
            'button',
            { type: 'button', onclick: () => to(one.id), 'data-n': String(at + 1) },
            h('span', { class: 'dot', 'aria-hidden': 'true' }, one.done ? '✓' : String(at + 1)),
            h('span', { class: 'name' }, one.title),
            one.done ? h('span', { class: 'sr' }, ' (done)') : null,
          ),
        ),
      ),
    )
  }

  function restartBar() {
    const restart = data.restart
    if (!restart || restart.pending.length === 0) return null
    const n = restart.pending.length
    const what = `${n} ${n === 1 ? 'change applies' : 'changes apply'} after a restart: ${restart.pending.join(', ')}.`
    return h(
      'div',
      { class: 'restart', role: 'status' },
      h('span', { class: 'what' }, what),
      restart.can
        ? h(
            'span',
            { class: 'restart-do' },
            button('Restart now', restartNow, 'primary small'),
            h('span', { class: 'muted' }, 'takes a few seconds · your agents keep working'),
          )
        : restart.run
          ? h(
              'span',
              { class: 'restart-do' },
              h('span', {}, 'Run this on the server:'),
              copyLine(restart.run),
            )
          : h('span', { class: 'muted' }, ...withCode(restart.says)),
      answerOf('restart'),
    )
  }

  async function restartNow() {
    await run('restart', 'Press your passkey to restart the server.', async () => {
      let pressed = false
      try {
        await write(
          'restart',
          '/v1/setup/restart',
          {},
          {
            proved: () => {
              pressed = true
              answers.set('restart', { busy: 'Restarting. The desk comes back by itself.' })
              draw()
            },
          },
        )
      } catch (error) {
        // The server may stop before its answer is out: once the press was made, a lost answer is the restart.
        if (!pressed || !/could not be reached|did not answer/.test(error?.message ?? ''))
          throw error
      }
      // Asked again until the server answers with nothing left to restart for.
      const until = Date.now() + RESTART_WAIT_MS
      while (Date.now() < until) {
        await new Promise((resolve) => setTimeout(resolve, 2_000))
        // While it is down the server cannot be reached: that is the restart, and anything else is said.
        const got = await read().catch((error) => {
          if (/could not be reached/.test(error?.message ?? '')) return null
          throw error
        })
        if (got && got.restart.pending.length === 0)
          return { ok: 'Restarted. Every change is in use.' }
      }
      throw new Error('The server did not come back within 90 seconds')
    })
  }

  /** A step's screen: the top bar with the rail, then one column. */
  function frame(open, ...children) {
    return h(
      'div',
      { class: 'wiz', 'data-screen': open },
      restartBar(),
      h(
        'header',
        { class: 'wiz-top' },
        h('span', { class: 'brand' }, h('i', { 'aria-hidden': 'true' }), 'Tade'),
        STEPS.includes(open) ? rail(open) : h('span', { class: 'rail' }),
        STEPS.includes(open)
          ? h('span', { class: 'wiz-count' }, `Step ${STEPS.indexOf(open) + 1} of ${STEPS.length}`)
          : null,
        button('Exit setup', () => leave('inbox'), 'bare exit'),
      ),
      h('div', { class: 'wiz-body' }, h('div', { class: 'wiz-col' }, ...children)),
    )
  }

  const headOf = (id, title, why, also = null) => [
    h('p', { class: 'step-n' }, stepLine(data.wizard, id, also)),
    h('h2', {}, title),
    why ? h('p', { class: 'why' }, why) : null,
  ]

  // --- the screens ---

  function welcome() {
    return frame(
      'welcome',
      h('p', { class: 'step-n' }, 'Your server'),
      h('h2', {}, 'Let’s set it up'),
      h(
        'p',
        { class: 'why' },
        `${data.wizard.of} steps, about 10 minutes. Only the first two are needed. You can come back to the rest any time.`,
      ),
      h(
        'ol',
        { class: 'check' },
        ...data.wizard.steps.map((one, at) =>
          h(
            'li',
            {},
            h('span', { class: 'n' }, one.done ? '✓' : String(at + 1)),
            h('span', { class: 'k' }, one.title),
            h(
              'span',
              { class: 'v' },
              one.need === 'optional' ? one.blurb : `${one.blurb} · ${one.need}`,
            ),
          ),
        ),
      ),
      acts(
        button('Start', () => to(data.wizard.next ?? 'node')),
        h(
          'span',
          { class: 'aside' },
          data.mode === 'team' ? 'Team server' : 'Personal server · you are the owner',
        ),
      ),
    )
  }

  /** Look again for a linked node: said as linked, or as why not (`explain`). */
  async function lookForNode() {
    await run('node', 'Looking for a linked node…', async () => {
      const got = await read()
      if (got === null) throw new Error('The setup steps could not be read')
      const step = got.wizard.steps.find((one) => one.id === 'node')
      if (step?.done) return { ok: `Linked. ${step.summary}.` }
      throw new Error(step?.failed ?? 'no node is linked to this server yet')
    })
  }

  /** How a node gets linked: the line to run on the server, then starting it. */
  function linkNodeHow() {
    const run = data.wizard.node.run
    if (run === null)
      return h(
        'ol',
        { class: 'steps' },
        h(
          'li',
          {},
          'Install a node with the server install, or on another machine with ',
          h('code', {}, 'tade node link <this server’s address>'),
          '.',
        ),
        h('li', {}, 'Come back here and press Check again.'),
      )
    return h(
      'ol',
      { class: 'steps' },
      h('li', {}, 'Run this on the server, as the user the node runs as:', copyLine(run)),
      h('li', {}, 'Start the node: ', h('code', {}, 'systemctl --user start tade-node'), '.'),
      h('li', {}, 'Come back here and press Check again.'),
    )
  }

  function node() {
    const wizard = data.wizard
    const step = wizard.steps.find((one) => one.id === 'node')
    const why =
      'A node is the machine your agents run on, each in a box of its own. Nothing runs here until one is linked.'
    if (step.done)
      return frame(
        'node',
        ...headOf('node', 'Your agents have somewhere to run', why),
        h('div', { class: 'told is-good' }, h('span', { class: 'ok' }, `✓ ${step.summary}`)),
        acts(
          button('Continue', () => to('models')),
          back('Check again', lookForNode),
        ),
        answerOf('node'),
      )
    if (wizard.node.linked === null)
      return frame(
        'node',
        ...headOf('node', 'Where will your agents run?', why),
        h('div', { class: 'told' }, h('span', {}, `${step.locked}.`)),
        acts(skip()),
      )
    // A look is drawn under its button; until anyone pressed it, the step's own failure is.
    const told = answerOf('node') ?? (step.failed ? toldOf(explain(step.failed)) : null)
    return frame(
      'node',
      ...headOf('node', 'Where will your agents run?', why),
      linkNodeHow(),
      acts(button(step.failed ? 'Try again' : 'Check again', lookForNode), skip()),
      told,
    )
  }

  function models() {
    const wizard = data.wizard
    const step = wizard.steps.find((one) => one.id === 'models')
    if (step.locked)
      return frame(
        'models',
        ...headOf('models', 'How should your agents think?', null),
        h('div', { class: 'told is-bad' }, h('span', { class: 'bad' }, step.locked)),
        acts(
          back('Go to step 1', () => to('node')),
          skip(),
        ),
      )
    if (picked.models === 'key') return keyScreen()
    if (picked.models === 'claude-code' || picked.models === 'codex')
      return signInScreen(picked.models)
    const kept = wizard.models.kept
    if (kept.length > 0 && picked.model === null)
      return frame(
        'models',
        ...headOf('models', 'Your agents can think', null),
        h(
          'div',
          { class: 'told is-good' },
          ...kept.map((one) => h('span', { class: 'ok' }, `✓ ${one.title}`)),
        ),
        acts(
          button('Continue', () => to('github')),
          back('Add another way', () => {
            picked.model = 'claude-code'
            draw()
          }),
        ),
      )
    const offered = new Set((data.signIns ?? []).map((one) => one.harness))
    const choice = picked.model ?? 'claude-code'
    const card = CARDS.find((one) => one.id === choice) ?? CARDS[0]
    const isKept = (id) =>
      kept.some((one) =>
        id === 'claude-code'
          ? one.id === 'subscription'
          : id === 'codex'
            ? one.id === 'codex'
            : !['subscription', 'codex'].includes(one.id),
      )
    return frame(
      'models',
      ...headOf('models', 'How should your agents think?', 'Pick one. You can add more later.'),
      h(
        'div',
        { class: 'choices', role: 'radiogroup', 'aria-label': 'How your agents think' },
        ...CARDS.map((one) => {
          const can = one.id === 'key' || offered.has(one.id)
          return h(
            'button',
            {
              type: 'button',
              role: 'radio',
              class: `choice${one.id === choice ? ' pick' : ''}`,
              'aria-checked': one.id === choice ? 'true' : 'false',
              'data-card': one.id,
              disabled: !can,
              onclick: () => {
                picked.model = one.id
                draw()
              },
            },
            one.tag ? h('span', { class: 'tag' }, one.tag) : h('span', { class: 'tag none' }),
            h('span', { class: 't' }, one.title),
            h(
              'span',
              { class: 'd' },
              can ? one.blurb : 'Not on this server: it signs in with keys only.',
            ),
            isKept(one.id) ? h('span', { class: 'ok' }, '✓ kept') : null,
          )
        }),
      ),
      acts(
        button(card.go, () => {
          picked.models = choice
          draw()
        }),
        kept.length > 0
          ? back('← Back', () => {
              picked.model = null
              draw()
            })
          : null,
      ),
    )
  }

  function pickAnother() {
    clearInterval(ticker)
    signIn = null
    picked.models = 'choose'
    answers.delete('sign-in')
    answers.delete('key')
    draw()
  }

  function keyScreen() {
    const route =
      KEY_ROUTES.find((one) => one.route === (picked.route ?? 'anthropic')) ?? KEY_ROUTES[0]
    const key = input('value', 'Key', { placeholder: route.placeholder })
    const kept = answers.get('key')?.ok
    return frame(
      'models',
      ...headOf(
        'models',
        'Add an API key',
        'It’s tried once with the provider before it’s kept.',
        'API key',
      ),
      h(
        'div',
        { class: 'pills', role: 'radiogroup', 'aria-label': 'Provider' },
        ...KEY_ROUTES.map((one) =>
          h(
            'button',
            {
              type: 'button',
              role: 'radio',
              class: one.route === route.route ? 'pill on' : 'pill',
              'aria-checked': one.route === route.route ? 'true' : 'false',
              'data-route': one.route,
              onclick: () => {
                picked.route = one.route
                answers.delete('key')
                draw()
              },
            },
            one.title,
          ),
        ),
      ),
      route.route === 'subscription'
        ? h(
            'p',
            { class: 'muted' },
            'A token made with claude setup-token on your own computer. It isn’t tried from here.',
          )
        : null,
      kept ? null : key.row,
      kept
        ? acts(
            button('Continue', () => to('github')),
            back('Add another key', () => {
              answers.delete('key')
              draw()
            }),
            back('← Pick another way', pickAnother),
          )
        : acts(
            button('Try it and keep it', () =>
              run('key', 'Press your passkey to keep it.', async () => {
                const done = await write(
                  'models',
                  '/v1/setup/models',
                  { route: route.route, value: key.field.value.trim() },
                  {
                    proved: () => {
                      answers.set('key', { busy: `Trying it with ${route.title}…` })
                      draw()
                    },
                  },
                )
                return {
                  ok: done.tried ? `${route.title} took it, and it’s kept.` : 'Kept.',
                  more: done.tried ? null : 'It’s tried the first time an agent uses it.',
                }
              }),
            ),
            back('← Pick another way', pickAnother),
          ),
      answerOf('key'),
    )
  }

  function signInScreen(harness) {
    const vendor = VENDOR[harness]
    const title = CARDS.find((one) => one.id === harness).title
    const phase = signIn?.harness === harness ? signIn.phase : 'idle'
    const failedAt = answers.get('sign-in')
    if (phase === 'done')
      return frame(
        'models',
        ...headOf('models', `Signed in to ${vendor}`, null, title),
        answerOf('sign-in'),
        acts(
          button('Continue', () => to('github')),
          back('Add another way', pickAnother),
        ),
      )

    const n = (state, ...children) => h('li', { class: state }, h('div', {}, ...children))
    const timer = h('p', { class: 'timer', 'data-timer': '' })
    const code = input('code', 'Code', { placeholder: 'paste here', secret: false })
    const box =
      phase === 'idle' || phase === 'failed'
        ? n(
            '',
            'Start a safe box on this server',
            acts(button(phase === 'failed' ? 'Try again' : 'Start', () => begin(harness))),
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
    const finish = button(
      phase === 'finishing' ? 'Finishing…' : device ? 'I’ve entered it' : 'Finish',
      () => finishSignIn(code),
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
            stagesOf({ ...signIn.stage, harness, device }),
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
          ? n('', pasteSays, stagesOf({ ...stopped, harness, failed: true }))
          : open
            ? n(
                '',
                pasteSays,
                device ? acts(finish) : h('div', { class: 'copy' }, code.field, finish),
                timer,
              )
            : n('later', pasteSays)
    if (phase === 'open') tick(timer)
    return frame(
      'models',
      ...headOf('models', `Sign in to ${vendor}`, null, title),
      h('ol', { class: 'steps' }, box, link, paste),
      failedAt && !failedAt.busy ? answerOf('sign-in') : null,
      acts(back('← Pick another way', pickAnother)),
    )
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

  function tick(timer) {
    clearInterval(ticker)
    const say = () => {
      timer.textContent = waitsSaid(signIn.until - Date.now())
    }
    say()
    ticker = setInterval(() => {
      if (!timer.isConnected) clearInterval(ticker)
      else say()
    }, 1_000)
  }

  async function begin(harness) {
    answers.delete('sign-in')
    const started = Date.now()
    signIn = { harness, phase: 'starting', said: 'Press your passkey to begin.' }
    draw()
    try {
      const began = await write(
        'models',
        '/v1/setup/models/sign-in',
        { harness },
        {
          proved: () => {
            signIn.said = 'Starting a box… this can take a minute.'
            draw()
          },
          ms: SIGN_IN_WAIT_MS,
        },
      )
      signIn = {
        harness,
        phase: 'open',
        began,
        took: Date.now() - started,
        until: Date.now() + SIGN_IN_WAITS_MS,
      }
    } catch (error) {
      signIn = { harness, phase: 'failed' }
      answers.set('sign-in', explain(error?.message ?? error, { harness }))
    }
    draw()
  }

  async function finishSignIn(code) {
    const pasted = code.field.value.trim()
    clearInterval(ticker)
    signIn.phase = 'finishing'
    signIn.stage = { at: 'waiting', ms: 0, within: null }
    draw()
    followStages(signIn.began)
    try {
      const done = await post(
        '/v1/setup/models/sign-in/code',
        { handle: signIn.began.handle, ...(signIn.began.code ? {} : { code: pasted }) },
        SIGN_IN_WAIT_MS,
      )
      if (done.status >= 300)
        throw new Error(done.json?.why ?? `the server answered ${done.status}`)
      signIn.phase = 'done'
      answers.set('sign-in', {
        ok: `Signed in to ${VENDOR[signIn.harness]}.`,
        more: 'Your agents use your plan. The sign-in stays on this server’s node.',
      })
    } catch (error) {
      // A sign-in that did not finish is over: begin again. Where it stopped stays drawn.
      const harness = signIn.harness
      signIn = {
        harness,
        phase: 'failed',
        stopped: { ...signIn.stage, device: Boolean(signIn.began.code) },
      }
      answers.set('sign-in', explain(error?.message ?? error, { harness }))
    }
    await refresh()
  }

  function github() {
    const app = data.wizard.github
    const head = headOf('github', 'Let Tade read and push your code', null)
    if (returned?.made)
      return frame(
        'github',
        ...head,
        h(
          'div',
          { class: 'told is-good' },
          h('span', { class: 'ok' }, `✓ ${returned.made.name} is made`),
          h('span', { class: 'muted' }, 'Now pick the repositories it may use.'),
        ),
        acts(away('Install on repositories ↗', returned.made.install, 'primary', true), skip()),
      )
    if (app !== null && !returned?.again)
      return frame(
        'github',
        ...head,
        h(
          'div',
          { class: 'told is-good' },
          h(
            'span',
            { class: 'ok' },
            returned?.installed
              ? `✓ Installed on GitHub`
              : `✓ GitHub App ${app.slug ?? app.id} is set up`,
          ),
          returned?.installed
            ? h(
                'span',
                { class: 'muted' },
                `GitHub App ${app.slug ?? app.id} can reach the repositories you picked.`,
              )
            : null,
        ),
        acts(
          button('Continue', () => {
            returned = null
            to('address')
          }),
          data.githubInstall ? away('Pick repositories ↗', data.githubInstall, 'bare', true) : null,
          back('Make a new App', () => {
            returned = { again: true }
            draw()
          }),
        ),
      )
    const org = picked.org
      ? input('organisation', 'Organisation', { placeholder: 'acme', secret: false })
      : null
    return frame(
      'github',
      ...head,
      h(
        'p',
        { class: 'why' },
        'Tade makes a private GitHub App that only you own. GitHub asks you to confirm, then sends you back here.',
      ),
      returned?.failed ? h('div', {}, answerOf('github-back')) : null,
      org ? org.row : null,
      acts(
        button('Make the GitHub App ↗', () => makeApp(org)),
        picked.org
          ? null
          : back('For an organisation?', () => {
              picked.org = true
              draw()
            }),
        skip(),
      ),
      answerOf('github'),
    )
  }

  async function makeApp(org) {
    const organisation = org?.field.value.trim()
    await run('github', 'Press your passkey to make the App.', async () => {
      const form = await write(
        'github',
        '/v1/setup/github/form',
        organisation ? { organisation } : {},
      )
      // A form the person posts on GitHub, signed in there: GitHub sends the browser back to /setup/github/made.
      const out = h('form', { method: 'post', action: form.url })
      for (const [name, value] of Object.entries(form.fields))
        out.append(h('input', { type: 'hidden', name, value }))
      document.body.append(out)
      out.submit()
      return { busy: 'Opening GitHub…' }
    })
  }

  function address() {
    const at = data.wizard.address
    const head = headOf(
      'address',
      'Give your server a name',
      'A name lets your phone and your apps reach it from anywhere.',
    )
    if (at.tunnel)
      return frame(
        'address',
        ...head,
        h(
          'div',
          { class: 'told is-good' },
          h('span', { class: 'ok' }, `✓ The tunnel for ${at.tunnel} is made`),
          h('span', {}, 'One command left. Run it as root on the server:'),
          copyLine(at.run),
        ),
        acts(button('Continue', () => to('apps'))),
      )
    if (at.named && picked.address !== 'name')
      return frame(
        'address',
        ...head,
        h('div', { class: 'told is-good' }, h('span', { class: 'ok' }, `✓ Reached at ${at.host}`)),
        acts(
          button('Continue', () => to('apps')),
          back('Use another name', () => {
            picked.address = 'name'
            draw()
          }),
        ),
      )
    const choice = picked.address ?? (at.named ? 'name' : null)
    const cards = h(
      'div',
      { class: 'choices two', role: 'radiogroup', 'aria-label': 'Where it is reached' },
      ...[
        {
          id: 'here',
          t: 'Keep it on this machine',
          d: 'Reached only from here. Your phone and apps need a name.',
        },
        {
          id: 'name',
          t: 'Give it a name',
          d: 'A Cloudflare tunnel to a name you own, like tade.example.com.',
        },
      ].map((one) =>
        h(
          'button',
          {
            type: 'button',
            role: 'radio',
            class: `choice${choice === one.id ? ' pick' : ''}`,
            'aria-checked': choice === one.id ? 'true' : 'false',
            'data-card': one.id,
            onclick: () => {
              picked.address = one.id
              draw()
            },
          },
          h('span', { class: 't' }, one.t),
          h('span', { class: 'd' }, one.d),
        ),
      ),
    )
    const now = at.quick
      ? h(
          'p',
          { class: 'warn' },
          `Now at ${at.host}, a quick tunnel’s name. It changes when the tunnel restarts.`,
        )
      : null
    if (choice !== 'name')
      return frame(
        'address',
        ...head,
        now,
        cards,
        acts(
          choice === 'here' ? button('Continue', () => to('apps')) : null,
          choice === 'here' ? null : skip(),
        ),
      )
    const name = input('name', 'Name', { placeholder: 'tade.example.com', secret: false })
    const token = input('token', 'Cloudflare API token')
    return frame(
      'address',
      ...head,
      now,
      cards,
      name.row,
      h(
        'div',
        { class: 'scopes' },
        h('p', {}, 'Make a token in Cloudflare with these two permissions:'),
        h(
          'ul',
          {},
          h('li', {}, h('b', {}, 'Zone · DNS · Edit'), ' on the name’s zone'),
          h('li', {}, h('b', {}, 'Account · Cloudflare Tunnel · Edit')),
        ),
        away(
          'Make a token in Cloudflare ↗',
          'https://dash.cloudflare.com/profile/api-tokens',
          'bare',
        ),
      ),
      token.row,
      acts(
        button('Make the tunnel', () =>
          run('tunnel', 'Press your passkey to make the tunnel.', async () => {
            const made = await write(
              'address',
              '/v1/setup/address/tunnel',
              { name: name.field.value.trim(), token: token.field.value.trim() },
              {
                proved: () => {
                  answers.set('tunnel', { busy: 'Asking Cloudflare…' })
                  draw()
                },
              },
            )
            picked.address = null
            return { ok: `The tunnel for ${made.name} is made` }
          }),
        ),
        skip(),
      ),
      answerOf('tunnel'),
    )
  }

  function apps() {
    const all = data.wizard.apps
    const open = all.find((one) => one.id === picked.app) ?? null
    const tiles = h(
      'div',
      { class: 'tiles' },
      ...all.map((one) =>
        h(
          'button',
          {
            type: 'button',
            class: `tile${open?.id === one.id ? ' open' : ''}`,
            'aria-expanded': open?.id === one.id ? 'true' : 'false',
            'data-app': one.id,
            onclick: () => {
              picked.app = open?.id === one.id ? null : one.id
              draw()
            },
          },
          h(
            'span',
            { class: 'tile-t' },
            h('b', {}, one.title),
            h('small', {}, one.locked && !one.done ? one.locked : one.blurb),
          ),
          h(
            'span',
            { class: one.done ? 'ok' : 'muted', 'aria-label': one.done ? 'set up' : 'not set up' },
            one.done ? '✓' : one.locked ? '–' : '○',
          ),
        ),
      ),
    )
    return frame(
      'apps',
      ...headOf(
        'apps',
        'Talk to Tade from your apps',
        'Pick one to set up. Each takes a few minutes in that app.',
      ),
      tiles,
      open ? appOpen(open) : null,
      acts(
        open
          ? null
          : button(
              all.some((one) => one.done) ? 'Continue' : 'Skip for now',
              () => to('extras'),
              all.some((one) => one.done) ? 'primary' : 'bare skip',
            ),
        open ? button('Continue', () => to('extras'), 'bare') : null,
      ),
    )
  }

  function appOpen(app) {
    if (app.id === 'github')
      return h(
        'div',
        { class: 'app-open' },
        app.done
          ? h(
              'div',
              { class: 'told is-good' },
              h('span', { class: 'ok' }, '✓ On: GitHub tells Tade at once.'),
            )
          : h(
              'div',
              { class: 'told' },
              h('span', {}, app.locked ?? 'It comes with the GitHub App.'),
              app.locked?.includes('step 3')
                ? acts(button('Go to step 3', () => to('github'), 'quiet'))
                : null,
              app.locked?.includes('step 4')
                ? acts(button('Go to step 4', () => to('address'), 'quiet'))
                : null,
            ),
      )
    if (app.locked)
      return h(
        'div',
        { class: 'app-open' },
        h(
          'div',
          { class: 'told' },
          h('span', {}, `${app.locked}.`),
          acts(button('Go to step 4', () => to('address'), 'quiet')),
        ),
      )
    const fields = []
    const steps = appSteps(app).map((one) => {
      const made = [one.field, one.also].filter(Boolean).map((want) => {
        const made = input(want.name, want.label, {
          placeholder: want.placeholder ?? '',
          secret: !want.plain,
          held: app.held[want.name],
        })
        fields.push({ name: want.name, field: made.field })
        return made.row
      })
      return h(
        'li',
        {},
        h(
          'div',
          {},
          one.say,
          one.copy ? copyLine(one.copy) : null,
          one.open ? acts(away(one.openSays ?? `Open ${app.title} ↗`, one.open, 'bare')) : null,
          ...made,
        ),
      )
    })
    const key = `app-${app.id}`
    return h(
      'div',
      { class: 'app-open' },
      h('ol', { class: 'steps' }, ...steps),
      acts(
        button('Keep', () =>
          run(key, 'Press your passkey to keep it.', async () => {
            const values = Object.fromEntries(
              fields
                .filter((one) => one.field.value.trim() !== '')
                .map((one) => [one.name, one.field.value.trim()]),
            )
            if (Object.keys(values).length === 0)
              throw new Error('Nothing to keep: paste at least one of them first')
            await write('hooks', '/v1/setup/hooks', { values })
            return { ok: 'Kept.', more: 'It applies after a restart: see the bar at the top.' }
          }),
        ),
      ),
      answerOf(key),
    )
  }

  const EXTRAS = [
    {
      id: 'errors',
      step: 'sentry',
      title: 'Report Tade’s own errors',
      blurb: 'This server’s own crashes go to your Sentry.',
      on: (x) => x.dsn,
      fields: [
        {
          name: 'sentry.dsn',
          label: 'Sentry DSN',
          placeholder: 'https://…@….ingest.sentry.io/…',
          plain: true,
        },
      ],
    },
    {
      id: 'sentry-tools',
      step: 'sentry',
      title: 'Let agents read your Sentry issues',
      blurb: 'Agents can look up an error’s stack trace while they fix it.',
      on: (x) => x.token,
      fields: [
        { name: 'sentry.token', label: 'Auth token', placeholder: 'sntrys_…' },
        { name: 'sentry.org', label: 'Organization slug', placeholder: 'acme', plain: true },
      ],
    },
    {
      id: 'jev',
      step: 'jev',
      title: 'Second opinion on agents’ work',
      blurb: 'Jev reads each change and flags what to look at.',
      on: (x) => x.jev,
      fields: [{ name: 'jev.key', label: 'TypeSafe API key' }],
    },
  ]

  function extras() {
    const x = data.wizard.extras
    return frame(
      'extras',
      ...headOf('extras', 'A few extras', 'Each is optional. Turn on what you want.'),
      h(
        'div',
        { class: 'extras' },
        ...EXTRAS.map((one) => {
          const open = picked.extra === one.id
          const made = one.fields.map((want) => {
            const made = input(want.name, want.label, {
              placeholder: want.placeholder,
              secret: !want.plain,
              held: one.on(x),
            })
            return { ...want, made }
          })
          return h(
            'div',
            { class: `extra${open ? ' open' : ''}`, 'data-extra': one.id },
            h(
              'button',
              {
                type: 'button',
                class: 'extra-head',
                'aria-expanded': open ? 'true' : 'false',
                onclick: () => {
                  picked.extra = open ? null : one.id
                  draw()
                },
              },
              h('span', { class: 'tile-t' }, h('b', {}, one.title), h('small', {}, one.blurb)),
              h('span', { class: one.on(x) ? 'ok' : 'muted' }, one.on(x) ? '✓ on' : 'Set up'),
            ),
            open
              ? h(
                  'div',
                  { class: 'extra-body' },
                  ...made.map((one) => one.made.row),
                  acts(
                    button('Keep', () =>
                      run(`extra-${one.id}`, 'Press your passkey to keep it.', async () => {
                        const values = Object.fromEntries(
                          made
                            .filter((m) => m.made.field.value.trim() !== '')
                            .map((m) => [m.name, m.made.field.value.trim()]),
                        )
                        if (Object.keys(values).length === 0)
                          throw new Error('Nothing to keep: paste it first')
                        await write(one.step, `/v1/setup/${one.step}`, { values })
                        return {
                          ok: 'Kept.',
                          more: 'It applies after a restart: see the bar at the top.',
                        }
                      }),
                    ),
                  ),
                  answerOf(`extra-${one.id}`),
                )
              : null,
          )
        }),
      ),
      acts(button('Finish', () => to('done'), picked.extra ? 'bare' : 'primary')),
    )
  }

  /**
   * The checklist: every step with what it needs, whether it is done, what is
   * there and what to do next (`checklist`), a failed one with why and Try
   * again, then where to go next.
   */
  function done() {
    const wizard = data.wizard
    const head = checklistSaid(wizard)
    const MARK = { done: '✓', todo: '○', failed: '!', locked: '–' }
    const STATE = { done: 'Done', todo: 'Not yet', failed: 'Stopped', locked: 'Waiting' }
    return h(
      'div',
      { class: 'card setup-done', 'data-screen': 'done' },
      restartBar(),
      h('h2', {}, head.title),
      h('p', { class: 'muted' }, head.line),
      h(
        'ol',
        { class: 'check' },
        ...checklist(wizard).map((row) =>
          h(
            'li',
            { 'data-step': row.id, 'data-state': row.state },
            h(
              'span',
              {
                class:
                  `n ${row.state === 'done' ? 'ok' : row.state === 'failed' ? 'bad' : ''}`.trim(),
                'aria-hidden': 'true',
              },
              MARK[row.state],
            ),
            h('span', { class: 'k' }, row.title, h('span', { class: 'need' }, ` · ${row.need}`)),
            h(
              'span',
              { class: 'v' },
              h(
                'span',
                { class: row.state === 'failed' ? 'bad' : null },
                `${STATE[row.state]}: ${row.said}`,
              ),
              row.next ? h('span', { class: 'next' }, ...withCode(row.next)) : null,
              row.id === 'node' && row.state !== 'done' && wizard.node.run
                ? copyLine(wizard.node.run)
                : null,
              row.why?.details
                ? h(
                    'details',
                    {},
                    h('summary', {}, 'Details'),
                    h('code', { class: 'raw' }, row.why.details),
                  )
                : null,
              row.state === 'failed' ? answerOf(`row-${row.id}`) : null,
            ),
            row.act
              ? button(
                  row.act.label,
                  row.act.does === 'retry'
                    ? () =>
                        run(`row-${row.id}`, 'Looking again…', async () => {
                          const got = await read()
                          const step = got?.wizard.steps.find((one) => one.id === row.id)
                          if (step?.done) return { ok: step.summary }
                          // The row says why afresh; under it, only that the look was made.
                          if (step?.failed)
                            return {
                              said: 'Still stopped: looked again just now.',
                              fix: null,
                              details: null,
                            }
                          throw new Error('The setup steps could not be read')
                        })
                    : () => to(row.id),
                  'link',
                )
              : null,
          ),
        ),
      ),
      wizard.ready
        ? acts(
            button('Talk to Tade', () => leave('tade')),
            button('Link your phone', () => leave('devices'), 'quiet'),
          )
        : acts(
            button(wizard.next === 'node' ? 'Link a node' : 'Pick a model', () =>
              to(wizard.next ?? 'models'),
            ),
          ),
      ...projectRows(),
      ...blueprintCards(),
    )
  }

  /**
   * Each project and its environment (design §14.3): **a project is set up
   * only once its tests ran green in a build**. One with none, or whose build
   * failed, has the press that puts an agent to work it out — which only ever
   * proposes.
   */
  function projectRows() {
    const projects = data.wizard.projects
    if (!projects || projects.of === 0) return []
    return [
      h(
        'h3',
        {},
        'Projects',
        h('span', { class: 'muted' }, ` ${projects.set} of ${projects.of} set up`),
      ),
      h(
        'ol',
        { class: 'check' },
        ...projects.list.map((one) =>
          h(
            'li',
            { 'data-project': one.project, 'data-environment': one.state },
            h('span', { class: one.set ? 'n ok' : 'n' }, one.set ? '✓' : '○'),
            h('span', { class: 'k' }, one.project),
            h(
              'span',
              { class: 'v' },
              one.state === 'failed' && one.where
                ? `${ENVIRONMENT_WORD.failed} at ${one.where}`
                : ENVIRONMENT_WORD[one.state],
            ),
            one.state === 'none' || one.state === 'failed'
              ? button('Work it out', () => workOut(one.project), 'link')
              : null,
            answerOf(`environment-${one.project}`),
          ),
        ),
      ),
    ]
  }

  async function workOut(project) {
    await run(`environment-${project}`, 'Press your passkey to put an agent on it.', async () => {
      const got = await write('environments', '/v1/setup/environments/setup', { project })
      return { ok: `${got.task} is on it.`, more: 'Its proposal comes here to apply.' }
    })
  }

  /** A card per blueprint waiting for the owner: what changes against the applied one, by whom and why, Apply and Dismiss. */
  function blueprintCards() {
    return (data.blueprints ?? []).flatMap((project) =>
      project.open.map((one) => {
        const key = `blueprint-${project.project}-${one.id}`
        return h(
          'div',
          { class: 'card blueprint', 'data-proposal': one.id },
          h('h3', {}, `${project.project} environment`),
          h('p', { class: 'muted' }, `${one.by}${one.why ? ` · ${one.why}` : ''}`),
          h(
            'pre',
            { class: 'diff' },
            ...lineDiff(project.applied, one.text).map((row) =>
              h(
                'span',
                { class: row.mark === '+' ? 'add' : row.mark === '-' ? 'del' : 'same' },
                `${row.mark} ${row.line}\n`,
              ),
            ),
          ),
          acts(
            button('Apply', () => decide(key, 'apply', project, one)),
            button('Dismiss', () => decide(key, 'dismiss', project, one), 'quiet'),
          ),
          answerOf(key),
        )
      }),
    )
  }

  async function decide(key, how, project, one) {
    const busy =
      how === 'apply' ? 'Press your passkey to apply it.' : 'Press your passkey to dismiss it.'
    await run(key, busy, async () => {
      await write('environments', `/v1/setup/environments/${how}`, {
        project: project.project,
        id: one.id,
        ...(how === 'apply' ? { was: project.was } : {}),
      })
      return how === 'apply'
        ? {
            ok: 'Applied.',
            more: 'It is built and its tests run; the project is set up once they pass.',
          }
        : { ok: 'Dismissed.' }
    })
  }

  const SCREEN_OF = { welcome, node, models, github, address, apps, extras, done }

  function draw() {
    if (failed !== null && data === null) {
      document.body.classList.remove('wizarding')
      root.replaceChildren(
        h(
          'div',
          { class: 'card' },
          h('h2', {}, 'Setup'),
          h('p', { class: 'said' }, failed),
          acts(button('Try again', () => void refresh())),
        ),
      )
      return
    }
    if (data === null) {
      root.replaceChildren(
        h('div', { class: 'card' }, h('p', { class: 'muted' }, 'Reading what is set up…')),
      )
      return
    }
    const open = screen()
    // A step's screen has the page to itself; the checklist sits in the desk beside the sidebar.
    document.body.classList.toggle('wizarding', open !== 'done')
    root.replaceChildren(SCREEN_OF[open]())
  }

  return {
    /** Setup's element, read again as it is opened. */
    open() {
      draw()
      void refresh()
      return root
    },
    /** What GitHub's return page came to, said on the GitHub step (`githubBack`). */
    returned(said) {
      returned = said
      if (said.failed) answers.set('github-back', explain(said.failed))
    },
    /** The page left Setup: nothing of it keeps the whole page. */
    close() {
      clearInterval(ticker)
      document.body.classList.remove('wizarding')
    },
  }
}
