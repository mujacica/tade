// Server › Setup, the one board (`server-setup-simple.md` §1): the list column
// is a row per thing the server can be given — Needed, Connections, Extras —
// each with its mark (✓ works, ○ not yet, ! stopped), one line of what is
// there, and one button: Connect, Set up, Change or Fix. The keys a
// connection holds are said on its own screen, set or not set, and nowhere
// else. The pane is the row chosen; with none, what holds the server up, or
// that it is ready. At the foot of the board, All settings: every other
// setting of the server, searchable (`settings-view.js`). On a phone the board
// comes first and a row opens over it, with Back. What each screen knows of
// the server is the server's own answer (`GET /v1/setup`, `wizard.ts`); the
// words are `setup-flow.js`'s.
//
// It is never a page of its own: the sidebar stays, so leaving Setup is
// choosing another row, as it is everywhere else on the desk.
//
// **One amber button on the board**, the next thing to do (`main`), and one
// on each screen. **The answer is drawn under the button that caused it** —
// what came of it, or in red what happened, what to do, and the program's own
// words under Details — and stays with that screen until it is pressed again.
// **Nothing asks for a restart**: a kept key is used at once (`setup.ts`), and
// the one thing that waits on a start — where error reports go — is said on
// its own row, the server starting again by itself (`keptSaid`).
//
// Every write is an act of the signed-in session (`write`, `setup.ts`): the
// passkey was the login, so a press says what it is doing at once, then what
// it is waiting on.

import {
  appSteps,
  boardLine,
  boardRows,
  boardSaid,
  ENVIRONMENT_WORD,
  explain,
  GROUP_SAID,
  linkAnother,
  restartSeen,
  screenOf,
  setupCount,
} from '/desk/setup-flow.js'
import { projectStep } from '/desk/setup-project.js'
import { SETUP_MARK, SETUP_STATE, SETUP_TONE } from '/desk/setup-row.js'
import { withCode as codeIn, signInFlow, toldOf as toldWith, VENDOR } from '/desk/sign-in-view.js'

/** Each board row's mark and the tone it is drawn in, by its state (`boardRows`). */
// The same marks, tones and words as this laptop's board draws (`setup-row.js`, the away view's).
const MARK = SETUP_MARK
const TONE = SETUP_TONE
const STATE = SETUP_STATE

/** How long a quiet restart is waited for, asking every two seconds, before the page says it did not come back. */
const RESTART_WAIT_MS = 90_000

const CARDS = [
  {
    id: 'claude',
    title: 'Claude subscription',
    blurb: 'Sign in once, in a safe box on this server.',
    tag: 'uses your plan',
    go: 'Continue with Claude',
  },
  {
    id: 'chatgpt',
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
 * posts that step's write with the session, throwing the server's words;
 * `post(path, body, ms)` posts with a session; `place()` and `go(place)` are
 * the page's address; `leave(view)` opens another view of the desk. `icon`
 * draws one of the page's icons; `origin` is the address the page was opened
 * at, which another machine links a node to; `count` is handed "2 to do", or
 * nothing once nothing wanted is left, for the sidebar's row — and why, where
 * what is set up could not be read; `settings()` opens All settings.
 */
export function setupScreens({
  h,
  icon,
  read,
  write,
  post,
  place,
  go,
  leave,
  origin,
  count,
  settings,
  rows = null,
}) {
  const list = h('section', { class: 'list', 'aria-label': 'Setup' })
  const pane = h('div', { class: 'pane' })
  const split = h('div', { class: 'split setup' }, list, pane)
  const root = h('div', { class: 'setup-page' }, split)
  let data = null
  let failed = null
  /** A quiet restart the server is making by itself: it being down is that, never "could not be read". */
  let restarting = false
  /** What each press came to, by the press: kept while its screen is open. */
  const answers = new Map()
  /** What the person picked or opened on each screen, kept as they move between them. */
  const picked = {
    model: null,
    models: 'choose',
    address: null,
    extra: null,
    org: false,
  }
  /** The sign-in to a subscription, shared with You (`sign-in-view.js`): read again once it ends. */
  const signing = signInFlow({ h, post, draw: () => draw(), ended: () => refresh() })
  /** First project: a repository fetched, a folder opened or an empty one made (`setup-project.js`). */
  const projects = projectStep({
    h,
    button: (...given) => button(...given),
    acts: (...given) => acts(...given),
    away: (...given) => away(...given),
    post,
    to: (step) => to(step),
    changed: () => void refresh(),
  })
  /** What GitHub's return pages said, until the person moves on. */
  let returned = null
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
    if (got === null) {
      if (!restarting) failed = `What is set up could not be read. ${why}`
    } else {
      failed = null
      data = got
      count?.(setupCount(got.wizard))
    }
    draw()
  }

  /** Put children in an element, leaving out what is not there. */
  const fill = (element, ...children) =>
    element.replaceChildren(
      ...children.flat().filter((one) => one !== null && one !== undefined && one !== false),
    )

  // --- the pieces every screen is made of ---

  /** An answer under its button: good, bad (what happened, what to do, Details), or still going. */
  function answerOf(key) {
    return toldOf(answers.get(key))
  }

  /** An answer drawn: good, bad (`explain`'s said, fix and Details), or still going. */
  const toldOf = (one) => toldWith(h, one, copyLine)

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
  const withCode = (text) => codeIn(h, text)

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
  /** Back to the board: the press that ends a screen, since there is no next step to walk to. */
  const done = (text = 'Done', kind = 'primary') => button(text, () => to(null), kind)
  const back = (text, onclick) => button(text, onclick, 'bare')

  /**
   * What a kept key came to, in a line under Keep: in use now, or — for where
   * error reports go, the one thing only a start applies — the server starting
   * again by itself, waited for and said back ("Restarted · back ✓ 09:42"), or
   * the one command where nothing here would.
   */
  async function keptSaid(done, key) {
    // A live check of what was kept (Linear's app, Notion's integration): what it proved, or why not.
    if (done?.checked)
      return done.checked.ok
        ? { ok: `Kept. ${done.checked.said} Nothing restarted.` }
        : explain(done.checked.said)
    if (done?.applies === 'now') return { ok: 'Kept. In use now: nothing restarts.' }
    if (done?.applies !== 'after a quiet restart, by itself')
      return {
        ok: 'Kept.',
        more: [done?.restart?.says, done?.restart?.run].filter(Boolean).join(' ') || null,
      }
    const was = data?.boot ?? null
    answers.set(key, { busy: 'Kept. Restarting by itself to use it…' })
    restarting = true
    draw()
    try {
      await restartSeen({
        was,
        read,
        sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
        now: () => Date.now(),
        waitMs: RESTART_WAIT_MS,
      })
    } finally {
      restarting = false
    }
    const at = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    return { ok: `Kept. Restarted · back ✓ ${at}` }
  }

  /**
   * A row's screen, as the pane: its question in the head with what is there
   * now, Back to the board on a phone, then one column — why, what to do, the
   * one amber button, and the answer.
   */
  function frame(open, head, ...children) {
    return [
      h(
        'div',
        { class: 'pane-head' },
        h(
          'button',
          {
            class: 'icon back',
            type: 'button',
            'aria-label': 'Back to Setup',
            onclick: () => to(null),
          },
          icon('back'),
        ),
        h(
          'div',
          { class: 'pane-title' },
          h('h2', {}, head.title),
          h('span', { class: 'sub' }, head.sub),
        ),
      ),
      h(
        'div',
        { class: 'pane-body wiz', 'data-screen': open },
        head.why ? h('p', { class: 'why' }, head.why) : null,
        ...children,
      ),
    ]
  }

  const headOf = (id, title, why, also = null) => {
    const row = boardRows(data.wizard).find((one) => one.id === id)
    return {
      title,
      sub: also ?? (row ? `${STATE[row.state]} · ${row.said}` : ''),
      why,
    }
  }

  /**
   * The pane with no row open: what holds the server up, or that it is ready
   * (`boardSaid`), with the next row's one press.
   */
  function overview() {
    const wizard = data.wizard
    const said = boardSaid(wizard)
    const next = boardRows(wizard).find((one) => one.main) ?? null
    return [
      h(
        'div',
        { class: 'pane-head' },
        h(
          'div',
          { class: 'pane-title' },
          h('h2', {}, said.title),
          h(
            'span',
            { class: 'sub' },
            data.mode === 'team' ? 'Team server' : 'Personal server · you are the owner',
          ),
        ),
      ),
      h(
        'div',
        { class: 'pane-body wiz', 'data-screen': 'board' },
        h('p', { class: 'why' }, said.line),
        next
          ? acts(button(`${next.act.label}: ${next.title}`, () => to(next.id)))
          : wizard.ready
            ? acts(
                button('Talk to Tade', () => leave('tade')),
                button('Link your phone', () => leave('me'), 'quiet'),
              )
            : null,
        h(
          'p',
          { class: 'muted' },
          'Each row is one thing this server can use: choose it to connect it or change it. Projects are set up once their tests ran green in a build.',
        ),
      ),
    ]
  }

  // --- the screens ---

  /** Look again for a linked node: said as linked, or as why not (`explain`). */
  async function lookForNode() {
    await run('node', 'Looking for a linked node…', async () => {
      const got = await read()
      if (got === null) throw new Error('What is set up could not be read')
      const step = got.wizard.rows.find((one) => one.id === 'node')
      if (step?.done) return { ok: `Linked. ${step.summary}.` }
      throw new Error(step?.failed ?? 'no node is linked to this server yet')
    })
  }

  /** How this machine's node gets linked: the line to run on the server, then starting it. */
  function linkNodeHow() {
    const run = data.wizard.node.run
    return [
      h('div', { class: 'sec-h' }, 'This machine'),
      run === null
        ? h(
            'ol',
            { class: 'steps' },
            h('li', {}, h('div', {}, 'Install a node on it with the server install.')),
            h('li', {}, h('div', {}, 'Come back here and press Check again.')),
          )
        : h(
            'ol',
            { class: 'steps' },
            h(
              'li',
              {},
              h('div', {}, 'Run this on the server, as the user the node runs as:', copyLine(run)),
            ),
            h(
              'li',
              {},
              h(
                'div',
                {},
                'Start the node: ',
                h('code', {}, 'systemctl --user start tade-node'),
                '.',
              ),
            ),
            h('li', {}, h('div', {}, 'Come back here and press Check again.')),
          ),
    ]
  }

  /**
   * How another machine becomes a node (`linkAnother`): the line to run there,
   * its code approved with your passkey, then running it. This is where
   * Boxes & nodes' Link a node leads, so there is one way of linking.
   */
  function anotherMachine() {
    const how = linkAnother(origin)
    return [
      h('div', { class: 'sec-h' }, 'Another machine'),
      how.refused
        ? h('p', { class: 'muted' }, how.refused)
        : h(
            'ol',
            { class: 'steps', 'data-link': 'another' },
            h('li', {}, h('div', {}, ...withCode(how.steps[0]), copyLine(how.run))),
            ...how.steps.slice(1).map((one) => h('li', {}, h('div', {}, ...withCode(one)))),
            h('li', {}, h('div', {}, 'Come back here and press Check again.')),
          ),
    ]
  }

  function node() {
    const wizard = data.wizard
    const step = wizard.rows.find((one) => one.id === 'node')
    const why =
      'A node is the machine your agents run on, each in a box of its own. Nothing runs here until one is linked.'
    if (step.done)
      return frame(
        'node',
        headOf('node', 'Your agents have somewhere to run', why),
        h('div', { class: 'told is-good' }, h('span', { class: 'ok' }, `✓ ${step.summary}`)),
        acts(done(), back('Check again', lookForNode)),
        answerOf('node'),
        ...anotherMachine(),
      )
    if (wizard.node.linked === null)
      return frame(
        'node',
        headOf('node', 'Where will your agents run?', why),
        h('div', { class: 'told' }, h('span', {}, `${step.locked}.`)),
        acts(done('Back', 'bare')),
      )
    // A look is drawn under its button; until anyone pressed it, the step's own failure is.
    const told = answerOf('node') ?? (step.failed ? toldOf(explain(step.failed)) : null)
    return frame(
      'node',
      headOf('node', 'Where will your agents run?', why),
      ...linkNodeHow(),
      ...anotherMachine(),
      acts(button(step.failed ? 'Try again' : 'Check again', lookForNode), done('Later', 'bare')),
      told,
    )
  }

  /**
   * Who uses which (`server-setup-simple.md` §6): each kind of work, each
   * size and each place work comes from, choosing among the routes this
   * server has — the same rows All settings draws (`workers.roles.*`,
   * `workers.sizes.*`, `workers.sources.*`, `orchestrator.model`), written
   * through the same one write. Read when Models is opened; a row's answer is
   * said under it.
   */
  const ROUTE_ROW =
    /^(?:orchestrator\.(?:model|thinking|provider|account)$|workers\.(?:roles|sizes|sources)\.)/
  let routeRows = null
  let routeRowsSaid = null
  let routeReading = false
  async function readRouteRows() {
    if (!rows || routeReading) return
    routeReading = true
    try {
      const got = await rows.read(true)
      routeRows = (got.groups ?? [])
        .flatMap((group) => group.settings)
        .filter((one) => ROUTE_ROW.test(one.path) || one.suggestions)
      routeRowsSaid = got.held
        ? null
        : (got.problem ??
          'your Tade on the server is not running, so nothing here can be changed until it is')
    } catch (error) {
      routeRows = []
      routeRowsSaid = `Who uses which could not be read: ${error?.message ?? error}`
    } finally {
      routeReading = false
    }
    draw()
  }

  function whoUsesWhich() {
    if (!rows) return null
    if (routeRows === null) {
      void readRouteRows()
      return h('p', { class: 'loading', role: 'status' }, 'Reading who uses which…')
    }
    const part = (title, test) => {
      const these = routeRows.filter((one) => test(one.path))
      return these.length === 0 ? [] : [h('div', { class: 'sec-h' }, title), ...these.map(routeRow)]
    }
    return h(
      'div',
      { class: 'who-uses', 'data-who-uses': '' },
      h('h3', {}, 'Who uses which'),
      h(
        'p',
        { class: 'muted' },
        'A project’s own route wins over these. Then where the work came from, then its size, then what kind of work it is.',
      ),
      routeRowsSaid ? h('p', { class: 'said is-error', role: 'alert' }, routeRowsSaid) : null,
      routeRows.length === 0
        ? h(
            'p',
            { class: 'muted' },
            'With one route there is nothing to choose: add a model to have a second.',
          )
        : null,
      ...part(
        'Kind of work',
        (path) => path.startsWith('orchestrator.') || path.startsWith('workers.roles.'),
      ),
      ...part('Size', (path) => path.startsWith('workers.sizes.')),
      ...part('Where it came from', (path) => path.startsWith('workers.sources.')),
      ...part(
        'Fallback',
        (path) => path.startsWith('workers.routes.') && path.endsWith('.fallback'),
      ),
    )
  }

  function routeRowLabel(row) {
    if (row.path === 'orchestrator.model') return 'talking to Tade'
    if (row.path.startsWith('orchestrator.')) return `talking to Tade · ${row.title.toLowerCase()}`
    return row.title.replace(/^Route for /, '').replace(/^Model for /, '')
  }

  function routeRow(row) {
    const key = `route-${row.path}`
    const options = row.type.kind === 'choice' ? row.type.options : null
    const save = (value) => {
      void run(key, 'Saving…', async () => {
        const told = await rows.write(row.path, value)
        routeRows = null
        return { ok: told }
      })
    }
    const field = options
      ? h(
          'select',
          {
            'aria-label': row.title,
            'data-route-row': row.path,
            disabled: routeRowsSaid !== null,
            onchange: (event) => save(event.target.value),
          },
          ...options.map((one) =>
            h(
              'option',
              { value: one, selected: one === row.value },
              one === ''
                ? row.fallback
                  ? `unset (${row.fallback})`
                  : 'unset'
                : (row.type.about?.[one]?.label ?? one),
            ),
          ),
        )
      : h('input', {
          type: 'text',
          'aria-label': row.title,
          'data-route-row': row.path,
          value: row.value,
          placeholder: row.fallback || row.type.placeholder || 'unset',
          disabled: routeRowsSaid !== null,
          autocomplete: 'off',
          spellcheck: 'false',
          onchange: (event) => save(event.target.value.trim()),
        })
    return h(
      'div',
      { class: 'row flat route-row' },
      h('span', { class: 'g' }, ''),
      h('span', { class: 'title' }, routeRowLabel(row)),
      h('span', { class: 'acts go' }, field),
      row.suggestions
        ? h(
            'div',
            { class: 'said' },
            row.suggestions.current !== row.value
              ? h('p', { class: 'muted' }, `Current: ${row.suggestions.current}`)
              : null,
            h('p', { class: 'muted' }, row.suggestions.note),
            ...row.suggestions.choices.map((one) =>
              h(
                'p',
                {},
                button(
                  `Use ${one.value.replace(/^openrouter\//, '')}`,
                  () => save(one.value),
                  'quiet',
                  {
                    disabled: routeRowsSaid !== null || !!answers.get(key)?.busy,
                  },
                ),
                h('span', { class: 'muted' }, ` ${one.figures} · ${one.reason}`),
              ),
            ),
          )
        : null,
      answerOf(key),
    )
  }

  function models() {
    const wizard = data.wizard
    const step = wizard.rows.find((one) => one.id === 'models')
    if (step.locked)
      return frame(
        'models',
        headOf('models', 'How should your agents think?', null),
        h('div', { class: 'told is-bad' }, h('span', { class: 'bad' }, step.locked)),
        acts(back('Link a node', () => to('node'))),
      )
    if (picked.models === 'key') return keyScreen()
    if (picked.models === 'claude' || picked.models === 'chatgpt')
      return signInScreen(picked.models)
    const kept = wizard.models.kept
    if (kept.length > 0 && picked.model === null)
      return frame(
        'models',
        headOf('models', 'Your agents can think', null),
        h(
          'div',
          { class: 'told is-good' },
          ...kept.map((one) =>
            h(
              'span',
              { class: 'ok' },
              `✓ ${one.title}`,
              one.pays ? h('span', { class: 'muted' }, ` · ${one.pays}`) : null,
            ),
          ),
        ),
        // What talking to Tade runs on, which the old list of steps said and the board must not lose.
        wizard.models.orchestrator
          ? h('p', { class: 'muted', 'data-orchestrator': '' }, wizard.models.orchestrator)
          : null,
        acts(
          done(),
          back('Add another way', () => {
            picked.model = 'claude'
            draw()
          }),
        ),
        whoUsesWhich(),
      )
    const offered = new Set((data.signIns ?? []).map((one) => one.account))
    const choice = picked.model ?? 'claude'
    const card = CARDS.find((one) => one.id === choice) ?? CARDS[0]
    const isKept = (id) =>
      kept.some((one) =>
        id === 'claude'
          ? one.id === 'subscription'
          : id === 'chatgpt'
            ? one.id === 'chatgpt'
            : !['subscription', 'chatgpt'].includes(one.id),
      )
    return frame(
      'models',
      headOf('models', 'How should your agents think?', 'Pick one. You can add more later.'),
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
    signing.reset()
    picked.models = 'choose'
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
      headOf(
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
      // OpenRouter signs in on its own page and hands the key back: nothing to paste.
      route.route === 'openrouter' && !kept
        ? h(
            'div',
            { class: 'app-open', 'data-openrouter': '' },
            acts(
              button('Connect OpenRouter ↗', () =>
                run('openrouter', 'Opening OpenRouter…', async () => {
                  const started = await write('models', '/v1/setup/openrouter/start', {})
                  location.assign(started.open)
                  return { busy: 'Opening OpenRouter…' }
                }),
              ),
            ),
            answerOf('openrouter'),
            h('div', { class: 'sec-h' }, 'Or paste a key'),
          )
        : null,
      kept ? null : key.row,
      kept
        ? acts(
            done(),
            back('Add another key', () => {
              answers.delete('key')
              draw()
            }),
            back('← Pick another way', pickAnother),
          )
        : acts(
            button('Try it and keep it', () =>
              run('key', 'Keeping it…', async () => {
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

  /** A sign-in to a subscription (`signInFlow`): its steps, and once it is done, what next. */
  function signInScreen(account) {
    const vendor = VENDOR[account]
    const title = CARDS.find((one) => one.id === account).title
    const told = signing.answer
    if (signing.phaseOf(account) === 'done')
      return frame(
        'models',
        headOf('models', `Signed in to ${vendor}`, null, title),
        toldOf(told),
        acts(
          // Done is done with the sign-in too: Models opens on what is kept and who uses which next time.
          button(
            'Done',
            () => {
              signing.reset()
              picked.models = 'choose'
              picked.model = null
              to(null)
            },
            'primary',
          ),
          back('Add another way', pickAnother),
        ),
      )
    return frame(
      'models',
      headOf('models', `Sign in to ${vendor}`, null, title),
      signing.steps(account),
      told && !told.busy ? toldOf(told) : null,
      acts(back('← Pick another way', pickAnother)),
    )
  }

  function github() {
    const app = data.wizard.github
    const head = headOf('github', 'Let Tade read and push your code', null)
    if (returned?.made)
      return frame(
        'github',
        head,
        h(
          'div',
          { class: 'told is-good' },
          h('span', { class: 'ok' }, `✓ ${returned.made.name} is made`),
          h('span', { class: 'muted' }, 'Now pick the repositories it may use.'),
        ),
        acts(away('Install on repositories ↗', returned.made.install, 'primary', true)),
      )
    // Made and installed nowhere, as GitHub says: the one press left is installing it.
    const row = data.wizard.rows.find((one) => one.id === 'github')
    if (
      app !== null &&
      !returned?.again &&
      !returned?.installed &&
      row?.failed &&
      data.githubInstall
    )
      return frame(
        'github',
        head,
        h('p', { class: 'said is-error', role: 'alert' }, `${row.failed}.`),
        acts(
          away('Install on repositories ↗', data.githubInstall, 'primary', true),
          back('Make a new App', () => {
            returned = { again: true }
            draw()
          }),
        ),
      )
    if (app !== null && !returned?.again)
      return frame(
        'github',
        head,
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
          // Where it reads, as GitHub said it on the board's row.
          row?.summary ? h('span', { class: 'muted' }, row.summary) : null,
          returned?.installed
            ? h(
                'span',
                { class: 'muted' },
                `GitHub App ${app.slug ?? app.id} can reach the repositories you picked.`,
              )
            : null,
        ),
        acts(
          // Connected with nothing to work on yet: choosing it is what comes next.
          data.wizard.next === 'project'
            ? button('Choose your first project', () => {
                returned = null
                to('project')
              })
            : null,
          button(
            'Done',
            () => {
              returned = null
              to(null)
            },
            data.wizard.next === 'project' ? 'quiet' : 'primary',
          ),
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
      head,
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
      ),
      answerOf('github'),
    )
  }

  function project() {
    const row = data.wizard.rows.find((one) => one.id === 'project')
    return frame(
      'project',
      headOf(
        'project',
        row?.done ? 'Open another project' : 'Choose your first project',
        'A project is the code your agents work on. It is kept on this server.',
      ),
      row?.locked ? h('p', { class: 'said is-error', role: 'alert' }, `${row.locked}.`) : null,
      projects.node({ github: data.wizard.github, install: data.githubInstall ?? null }),
      row?.done ? acts(done()) : null,
    )
  }

  async function makeApp(org) {
    const organisation = org?.field.value.trim()
    await run('github', 'Making the App…', async () => {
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
        head,
        h(
          'div',
          { class: 'told is-good' },
          h('span', { class: 'ok' }, `✓ The tunnel for ${at.tunnel} is made`),
          h('span', {}, 'One command left. Run it as root on the server:'),
          copyLine(at.run),
        ),
        acts(done()),
      )
    if (at.named && picked.address !== 'name')
      return frame(
        'address',
        head,
        h('div', { class: 'told is-good' }, h('span', { class: 'ok' }, `✓ Reached at ${at.host}`)),
        acts(
          done(),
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
      return frame('address', head, now, cards, acts(choice === 'here' ? done() : null))
    const name = input('name', 'Name', { placeholder: 'tade.example.com', secret: false })
    const token = input('token', 'Cloudflare API token')
    const login = cloudflare
    const make = (body) =>
      run('tunnel', 'Making the tunnel…', async () => {
        const made = await write(
          'address',
          '/v1/setup/address/tunnel',
          { name: name.field.value.trim(), ...body() },
          {
            proved: () => {
              answers.set('tunnel', { busy: 'Asking Cloudflare…' })
              draw()
            },
          },
        )
        picked.address = null
        return { ok: `The tunnel for ${made.name} is made` }
      })
    return frame(
      'address',
      head,
      now,
      cards,
      name.row,
      // Signed in on Cloudflare's own page: nothing to paste (`tunnel-login.ts`).
      h(
        'div',
        { class: 'app-open', 'data-cloudflare': login?.state ?? 'none' },
        login?.state === 'done'
          ? h(
              'div',
              { class: 'told is-good' },
              h('span', { class: 'ok' }, '✓ Signed in to Cloudflare'),
            )
          : login?.state === 'waiting' && login.open
            ? h(
                'p',
                {},
                'Open Cloudflare, pick the zone your name is in, and press Authorize. This page goes on by itself.',
              )
            : h(
                'p',
                { class: 'muted' },
                'Sign in to Cloudflare and pick the zone your name is in: nothing to copy.',
              ),
        login?.state === 'failed' ? toldOf(explain(login.why)) : null,
        acts(
          login?.state === 'done'
            ? button('Make the tunnel', () => make(() => ({ login: true })))
            : login?.state === 'waiting' && login.open
              ? away('Open Cloudflare ↗', login.open, 'primary')
              : button('Sign in to Cloudflare', () =>
                  run('cloudflare', 'Starting the sign-in…', async () => {
                    cloudflare = await write('address', '/v1/setup/address/login', {})
                    if (cloudflare.state === 'waiting') watchCloudflare()
                    return null
                  }),
                ),
        ),
        answerOf('cloudflare'),
      ),
      h(
        'details',
        { class: 'by-hand' },
        h('summary', {}, 'Or paste a Cloudflare API token'),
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
          button(
            'Make the tunnel',
            () => make(() => ({ token: token.field.value.trim() })),
            'quiet',
          ),
        ),
      ),
      answerOf('tunnel'),
    )
  }

  /** The Cloudflare sign-in under way, asked after every two seconds until it ends. */
  let cloudflare = null
  let cloudflareTimer = null
  function watchCloudflare() {
    clearTimeout(cloudflareTimer)
    cloudflareTimer = setTimeout(async () => {
      try {
        cloudflare = await write('address', '/v1/setup/address/login/state', {})
      } catch (error) {
        cloudflare = { open: null, state: 'failed', why: error?.message ?? String(error) }
      }
      draw()
      if (cloudflare?.state === 'waiting') watchCloudflare()
    }, 2_000)
  }

  /** What each connection is called in its screen's head. */
  const CONNECTION_SAID = {
    slack: 'Talk to Tade in Slack',
    linear: 'Hand Linear issues to Tade',
    sentry: 'Turn Sentry issues into tasks',
    notion: 'Let your agents read Notion',
    jira: 'Assign Jira issues to Tade',
  }

  /** A connection's own screen: its steps and fields, and the keys it holds, each set or not set. */
  /**
   * Add to Slack (`slack-making.ts`), above the steps by hand: the server makes
   * its own app from its manifest with the one thing Slack gives no way round —
   * an App Configuration Token, pasted once per workspace — then the browser
   * goes to Slack's Allow, and comes back linked as yourself. Where the server
   * has no public name, only the steps by hand (Socket Mode) are offered.
   */
  /**
   * A connected Slack app made without a scope a press needs, said on the card
   * itself — the scopes and the one fix, its manifest — before any press is
   * refused for it.
   */
  function slackMissing(app) {
    const missing = app.slack?.missing
    if (!missing) return null
    return h(
      'div',
      { class: 'app-open', 'data-slack': 'missing-scopes' },
      h('p', { class: 'said is-error', role: 'alert' }, `${missing.said}.`),
      app.links.manifest
        ? acts(away('Remake it from the manifest ↗', app.links.manifest, 'primary'))
        : null,
    )
  }

  function addToSlack(app) {
    // Slack sends its events to an https address only: said up front, never a press that cannot work.
    if (app.slack && !app.slack.canAdd)
      return h(
        'div',
        { class: 'app-open', 'data-slack': 'needs-https' },
        h(
          'p',
          { class: 'muted' },
          'Add to Slack needs an https address for this server, because Slack only sends to one. Give it a name under Address, then come back. Until then, the steps by hand below work.',
        ),
        acts(button('Open Address', () => to('address'), 'quiet')),
        h('div', { class: 'sec-h' }, 'By hand'),
      )
    if (!app.url) return null
    const back = returned?.slack
    if (back?.allowed) {
      const one = back.allowed
      const proof = (ok, said) =>
        h('div', {}, h('span', { class: ok ? 't-done' : 't-idle' }, ok ? '✓ ' : '○ '), said)
      return h(
        'div',
        { class: 'app-open', 'data-slack': 'allowed' },
        h(
          'div',
          { class: 'told is-good' },
          h(
            'span',
            { class: 'ok' },
            `✓ Slack works in ${one.workspace || 'your workspace'}. Nothing restarted.`,
          ),
        ),
        h(
          'div',
          { class: 'proof' },
          proof(true, 'Tade’s app made and allowed · its bot token kept'),
          proof(
            one.linked !== null,
            one.linked
              ? 'You are linked as yourself: what you ask in Slack comes in as you'
              : 'Slack named nobody who allowed it, so the first to speak is asked about',
          ),
          proof(
            one.proved?.dm === true,
            one.proved?.dm ? 'Tade said hello in your DM' : (one.proved?.unproved ?? 'Not checked'),
          ),
          proof(
            app.slack?.pressed === true,
            app.slack?.pressed
              ? 'A button press reached this server'
              : 'Buttons: not yet proved — press one in Slack',
          ),
        ),
      )
    }
    // Made here already: one press sets it to this server's manifest again, with nothing pasted.
    if (app.slack?.made)
      return h(
        'div',
        { class: 'app-open', 'data-slack': 'made' },
        h(
          'p',
          { class: 'muted' },
          'Tade made this app itself, and keeps a token that can change it and nothing else: Fix my app sets it to this server’s address, events and buttons again.',
        ),
        acts(
          button(
            'Fix my app',
            () =>
              run('slack-fix', 'Setting Tade’s app in Slack again…', async () => {
                await write('hooks', '/v1/setup/slack/fix', {})
                return { ok: 'Fixed: Slack has this server’s address, events and buttons again.' }
              }),
            'quiet',
          ),
        ),
        answerOf('slack-fix'),
        h('div', { class: 'sec-h' }, 'By hand'),
      )
    const token = input('slack.configuration', 'Slack’s App Configuration Token', {
      placeholder: 'xoxe.xoxp-…',
    })
    const refresh = input('slack.refresh', 'Its refresh token (optional)', {
      placeholder: 'xoxe-…',
    })
    return h(
      'div',
      { class: 'app-open', 'data-slack': 'add' },
      h(
        'ol',
        { class: 'steps' },
        h(
          'li',
          {},
          h(
            'div',
            {},
            'Make Tade’s own Slack app in your workspace. The server writes it — URLs, events, buttons — from one token: on Slack’s page, under Your App Configuration Tokens, press Generate Token, pick the workspace, and copy it here.',
            acts(away('Get a token ↗', 'https://api.slack.com/apps', 'bare')),
            token.row,
            refresh.row,
          ),
        ),
        h(
          'li',
          {},
          h(
            'div',
            {},
            'Allow it in your workspace, on Slack’s own page. You come back here, linked as yourself.',
          ),
        ),
        h('li', {}, h('div', {}, 'Nothing restarts: Slack is heard as soon as you are back.')),
      ),
      acts(
        button('Add to Slack', () =>
          run('slack-add', 'Making Tade’s app in Slack…', async () => {
            const made = await write('hooks', '/v1/setup/slack/make', {
              token: token.field.value.trim(),
              refresh: refresh.field.value.trim(),
            })
            // Slack's own page; it sends the browser back to /hooks/slack/oauth.
            location.assign(made.allow)
            return { busy: 'Opening Slack…' }
          }),
        ),
      ),
      answerOf('slack-add'),
      back?.failed ? answerOf('slack-back') : null,
      h('div', { class: 'sec-h' }, 'Or by hand'),
    )
  }

  /**
   * Sentry with one paste (`sentry-making.ts`): an organisation token with
   * org:write, used once, and the server makes its own integration — its
   * webhook here, issue events, the scopes the Sentry tools read with — and
   * keeps what Sentry hands back. Above the steps by hand, which stay.
   */
  function sentryOnce(app) {
    if (!app.url || app.locked) return null
    const org = input('sentry.make.org', 'Organisation slug', {
      placeholder: 'acme',
      secret: false,
    })
    const token = input('sentry.make.token', 'Organisation auth token', { placeholder: 'sntrys_…' })
    return h(
      'div',
      { class: 'app-open', 'data-sentry': 'once' },
      h(
        'p',
        {},
        'Make an organisation auth token with org:write and paste it here, once. The server makes its own integration in Sentry and keeps its secrets; the token is not kept.',
      ),
      acts(away('Make a token ↗', 'https://sentry.io/settings/auth-tokens/', 'bare')),
      org.row,
      token.row,
      acts(
        button(
          app.done ? 'Make it again' : 'Connect Sentry',
          () =>
            run('sentry-make', 'Making Tade’s integration in Sentry…', async () => {
              const made = await write('hooks', '/v1/setup/sentry/make', {
                org: org.field.value.trim(),
                token: token.field.value.trim(),
              })
              return { ok: `Sentry is connected: ${made.slug} in ${made.org}. Nothing restarted.` }
            }),
          app.done ? 'quiet' : 'primary',
        ),
      ),
      answerOf('sentry-make'),
      h('div', { class: 'sec-h' }, 'Or by hand'),
    )
  }

  /**
   * Jira in one form (`jira-connecting.ts`): the site and the account's email
   * typed, its API token pasted. The account's id is read from Jira, and the
   * webhook registered by the server where the account administers the site;
   * where it does not, what an admin does there is the step by hand below.
   */
  function jiraOnce(app) {
    if (!app.url || app.locked) return null
    const site = input('jira.connect.site', 'Site', {
      placeholder: 'https://acme.atlassian.net',
      secret: false,
    })
    const email = input('jira.connect.email', 'The account’s email', { secret: false })
    const token = input('jira.connect.token', 'Its API token')
    return h(
      'div',
      { class: 'app-open', 'data-jira': 'once' },
      h(
        'p',
        {},
        'Invite an account for Tade to Jira Cloud, then, signed in as it, make an API token. Tade reads the account’s id itself, and makes its webhook where the account is a site admin.',
      ),
      acts(away('Make an API token ↗', app.links.tokens, 'bare')),
      site.row,
      email.row,
      token.row,
      acts(
        button(
          app.done ? 'Connect again' : 'Connect Jira',
          () =>
            run('jira-connect', 'Asking Jira…', async () => {
              const got = await write('hooks', '/v1/setup/jira/connect', {
                site: site.field.value.trim(),
                email: email.field.value.trim(),
                token: token.field.value.trim(),
              })
              return got.registered
                ? {
                    ok: `Jira is connected as ${got.name}, and its webhook is made. Nothing restarted.`,
                  }
                : {
                    ok: `Connected as ${got.name}.`,
                    more: 'The account does not administer the site, so a site admin makes the webhook: the last step below.',
                  }
            }),
          app.done ? 'quiet' : 'primary',
        ),
      ),
      answerOf('jira-connect'),
      h('div', { class: 'sec-h' }, 'Or by hand'),
    )
  }

  function connection(id) {
    const app = data.wizard.apps.find((one) => one.id === id)
    const row = data.wizard.rows.find((one) => one.id === id)
    return frame(
      id,
      headOf(id, CONNECTION_SAID[id] ?? app.title, null),
      id === 'slack' ? slackMissing(app) : null,
      id === 'slack' ? addToSlack(app) : null,
      id === 'sentry' ? sentryOnce(app) : null,
      id === 'jira' ? jiraOnce(app) : null,
      appOpen(app),
      keysHeld(row),
    )
  }

  /** The keys a row holds, each said set or not set, never its value: they are kept here and nowhere else on the desk. */
  function keysHeld(row) {
    if (!row || row.keys.length === 0) return null
    return [
      h('div', { class: 'sec-h' }, 'Keys'),
      h(
        'dl',
        { class: 'facts', 'data-keys': row.id },
        ...row.keys.flatMap((one) => [
          h('dt', {}, one.title),
          h('dd', { class: one.set ? 't-done' : 'faint' }, one.set ? 'set' : 'not set'),
        ]),
      ),
    ]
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
              app.locked?.includes('GitHub App')
                ? acts(button('Open GitHub', () => to('github'), 'quiet'))
                : null,
              app.locked?.includes('Address')
                ? acts(button('Open Address', () => to('address'), 'quiet'))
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
          acts(button('Open Address', () => to('address'), 'quiet')),
        ),
      )
    const fields = []
    const steps = appSteps(app).map((one) => {
      const made = [one.field, one.also, ...(one.fields ?? [])].filter(Boolean).map((want) => {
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
          // A token the platform sent, kept at this press rather than pasted back (`/v1/setup/notion/verified`).
          one.keepOffered
            ? acts(
                button(
                  'Keep the token Notion sent',
                  () =>
                    run('notion-verified', 'Keeping it…', async () =>
                      keptSaid(
                        await write('hooks', '/v1/setup/notion/verified', {}),
                        'notion-verified',
                      ),
                    ),
                  'quiet',
                ),
              )
            : null,
          one.keepOffered ? answerOf('notion-verified') : null,
          // Every URL the app sends to, each named by where it goes in Slack's settings.
          ...(one.urls ?? []).map((at) =>
            h('div', { class: 'url' }, h('span', { class: 'muted' }, at.label), copyLine(at.url)),
          ),
          one.warn ? h('p', { class: 'told' }, one.warn) : null,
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
          run(key, 'Keeping it…', async () => {
            const values = Object.fromEntries(
              fields
                .filter((one) => one.field.value.trim() !== '')
                .map((one) => [one.name, one.field.value.trim()]),
            )
            if (Object.keys(values).length === 0)
              throw new Error('Nothing to keep: paste at least one of them first')
            return keptSaid(await write('hooks', '/v1/setup/hooks', { values }), key)
          }),
        ),
      ),
      answerOf(key),
    )
  }

  const EXTRAS = [
    {
      id: 'errors',
      row: 'errors',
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
      row: 'errors',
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
      row: 'jev',
      step: 'jev',
      title: 'Second opinion on agents’ work',
      blurb: 'Jev reads each change and flags what to look at.',
      on: (x) => x.jev,
      fields: [{ name: 'jev.key', label: 'TypeSafe API key' }],
    },
  ]

  /** An extra's own screen: what it does, its fields, and the keys it holds. */
  function extra(id) {
    const x = data.wizard.extras
    const row = data.wizard.rows.find((one) => one.id === id)
    const parts = EXTRAS.filter((one) => one.row === id)
    return frame(
      id,
      headOf(id, row.title, null),
      ...parts.map((one) => {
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
          { class: 'extra open', 'data-extra': one.id },
          h('span', { class: 'tile-t' }, h('b', {}, one.title), h('small', {}, one.blurb)),
          h(
            'div',
            { class: 'extra-body' },
            ...made.map((one) => one.made.row),
            acts(
              button(
                'Keep',
                () =>
                  run(`extra-${one.id}`, 'Keeping it…', async () => {
                    const values = Object.fromEntries(
                      made
                        .filter((m) => m.made.field.value.trim() !== '')
                        .map((m) => [m.name, m.made.field.value.trim()]),
                    )
                    if (Object.keys(values).length === 0)
                      throw new Error('Nothing to keep: paste it first')
                    return keptSaid(
                      await write(one.step, `/v1/setup/${one.step}`, { values }),
                      `extra-${one.id}`,
                    )
                  }),
                one.on(x) ? 'quiet' : 'primary',
              ),
            ),
            answerOf(`extra-${one.id}`),
          ),
        )
      }),
      keysHeld(row),
      acts(done('Done', 'bare')),
    )
  }

  /**
   * A board row (`boardRows`): its mark, its name, its one line in its tone —
   * red where it stopped, with what to do under it — and its one button, the
   * amber one only on the next thing to do. Choosing the row opens its screen.
   */
  function boardRow(row, open) {
    // Opens its screen, or — on a tool server's sign-in row — begins the sign-in.
    const press = () => (row.act?.does === 'connect' ? connectServer(row) : to(row.id))
    return h(
      'div',
      {
        class: 'row board-row',
        'data-step': row.id,
        'data-state': row.state,
        'aria-current': row.id === open ? 'true' : null,
        onclick: (event) => {
          // A press inside the row is its own, never a choice of the row.
          if (event.target.closest('.acts, .copy, details') !== null) return
          if (row.act) press()
        },
      },
      h(
        'span',
        { class: `g t-${TONE[row.state]}`, 'aria-label': STATE[row.state] },
        MARK[row.state],
      ),
      h('button', { class: 'title', type: 'button' }, row.title),
      row.act
        ? h(
            'span',
            { class: 'acts go' },
            button(
              row.act.label,
              press,
              row.main ? 'primary small' : row.state === 'done' ? 'quiet small' : 'small',
              { 'aria-label': `${row.title}: ${row.act.label}` },
            ),
          )
        : h('span', {}),
      h('span', { class: `line${row.state === 'failed' ? ' t-fail' : ''}` }, row.said),
      row.state === 'failed' && row.next
        ? h('span', { class: 'next' }, ...withCode(row.next))
        : null,
      row.act?.does === 'connect' ? answerOf(row.id) : null,
    )
  }

  /**
   * Connect on a tool server's row, as Connect OpenRouter is: the server
   * begins this user's own sign-in (`mcp-oauth.ts`) and answers where the
   * browser goes; the authorization server sends it back to the server's
   * callback, which keeps the grant and leaves a link back to Setup.
   */
  function connectServer(row) {
    return run(row.id, `Opening ${row.title}…`, async () => {
      const started = await write(
        'connections',
        `/v1/setup/mcp/${encodeURIComponent(row.act.server)}/connect`,
        {},
      )
      location.assign(started.url)
      return { busy: `Opening ${row.title}…` }
    })
  }

  /**
   * The board: Setup's head with what is left, then a row per thing in its
   * groups, then each project's environment, and All settings at the foot.
   * On a phone, where the pane is not beside it, the line that says what
   * holds the server up leads the board.
   */
  function drawList(open) {
    const wizard = data.wizard
    const rows = boardRows(wizard)
    fill(
      list,
      bareHead(),
      failed !== null ? h('p', { class: 'said is-error', role: 'alert' }, failed) : null,
      // A passkey held to a name the server no longer serves: the one thing above every row.
      wizard.owner && !wizard.owner.done
        ? h('p', { class: 'said is-error', role: 'alert' }, ...withCode(wizard.owner.says))
        : null,
      h('div', { class: 'lead' }, h('p', { class: 'muted' }, boardSaid(wizard).line)),
      ...Object.entries(GROUP_SAID).flatMap(([group, title]) => {
        const these = rows.filter((one) => one.group === group)
        return these.length === 0
          ? []
          : [h('div', { class: 'group' }, title), ...these.map((row) => boardRow(row, open))]
      }),
      ...projectRows(),
      settings
        ? h(
            'button',
            { type: 'button', class: 'foot-link', 'data-all-settings': '', onclick: settings },
            icon('set'),
            h('span', { class: 'what' }, 'All settings'),
            h('span', { class: 'faint' }, 'agents, checks, voice, keeping…'),
          )
        : null,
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
        'div',
        { class: 'group' },
        'Projects',
        h('span', { class: 'n' }, `${projects.set} of ${projects.of} set up`),
      ),
      ...projects.list.map((one) =>
        h(
          'div',
          { class: 'row flat', 'data-project': one.project, 'data-environment': one.state },
          h(
            'span',
            {
              class: `g t-${one.set ? 'done' : one.state === 'failed' ? 'fail' : 'idle'}`,
              'aria-hidden': 'true',
            },
            one.set ? '✓' : one.state === 'failed' ? '!' : '○',
          ),
          h('span', { class: 'title' }, one.project),
          h('span', { class: 'age' }, ''),
          h(
            'span',
            { class: 'line' },
            one.state === 'failed' && one.where
              ? `${ENVIRONMENT_WORD.failed} at ${one.where}`
              : ENVIRONMENT_WORD[one.state],
          ),
          one.state === 'none' || one.state === 'failed'
            ? h(
                'span',
                { class: 'acts' },
                button('Work it out', () => workOut(one.project), 'quiet'),
              )
            : // A proposal waits for its Apply in the Inbox, with what it changes.
              one.state === 'proposed'
              ? h(
                  'span',
                  { class: 'acts' },
                  button('Apply it in the Inbox', () => leave('inbox'), 'quiet'),
                )
              : null,
          answerOf(`environment-${one.project}`),
        ),
      ),
    ]
  }

  async function workOut(project) {
    await run(`environment-${project}`, 'Putting an agent on it…', async () => {
      const got = await write('environments', '/v1/setup/environments/setup', { project })
      return { ok: `${got.task} is on it.`, more: 'Its proposal comes to your Inbox to apply.' }
    })
  }

  const SCREEN_OF = {
    node,
    models,
    github,
    project,
    address,
    slack: () => connection('slack'),
    linear: () => connection('linear'),
    sentry: () => connection('sentry'),
    notion: () => connection('notion'),
    jira: () => connection('jira'),
    errors: () => extra('errors'),
    jev: () => extra('jev'),
  }

  /** The head of the board: Setup, with what is left and what works, the sidebar's count beside it. */
  const bareHead = () =>
    h(
      'div',
      { class: 'list-head' },
      h('h1', {}, 'Setup'),
      data?.wizard ? h('span', { class: 'sub' }, boardLine(data.wizard)) : null,
      h('span', { class: 'grow' }),
    )

  function draw() {
    if (data === null) {
      split.classList.remove('picked')
      fill(
        list,
        bareHead(),
        failed !== null
          ? [
              h('p', { class: 'said is-error', role: 'alert' }, failed),
              h('div', { class: 'lead shown' }, acts(button('Try again', () => void refresh()))),
            ]
          : h('p', { class: 'loading', role: 'status' }, 'Reading what is set up…'),
      )
      fill(pane, h('div', { class: 'pane-empty' }, ''))
      return
    }
    if (data.wizard === null) {
      // The server gives its wizard only to whoever sets it up (`setup.ts`): anybody else reached here by its address.
      split.classList.remove('picked')
      fill(
        list,
        bareHead(),
        h(
          'p',
          { class: 'muted' },
          'Setting the server up is its owner’s or an admin’s. Your own key is kept on You.',
        ),
      )
      fill(pane, h('div', { class: 'pane-empty' }, ''))
      return
    }
    const open = screen()
    drawList(open)
    // Putting the project step back takes the keys from whatever is typed in on it: given back.
    const typing = pane.contains(document.activeElement) ? document.activeElement : null
    fill(pane, open !== null ? SCREEN_OF[open]() : overview())
    if (typing !== null && pane.contains(typing)) typing.focus()
    // On a phone a row's screen opens over the board, with Back.
    split.classList.toggle('picked', open !== null)
  }

  return {
    /** Setup's element, read again as it is opened. */
    open() {
      routeRows = null
      projects.open()
      draw()
      void refresh()
      return root
    },
    /** Read once, for the sidebar's "2 to do", before Setup is ever opened. */
    peek: () => {
      void read()
        .then((got) => {
          if (got !== null) count?.(setupCount(got.wizard))
        })
        // A count that could not be read is no count, never a guess: the row says why where it is pointed at.
        .catch((error) => count?.('', `Setup could not be read: ${error?.message ?? error}`))
    },
    /** What GitHub's return page came to, said on the GitHub step (`githubBack`). */
    returned(said) {
      returned = said
      if (said.failed) answers.set('github-back', explain(said.failed))
      if (said.slack?.failed) answers.set('slack-back', explain(said.slack.failed))
      // Back from OpenRouter: on Models' key screen, with what came of it under Connect.
      if (said.openrouter) {
        picked.models = 'key'
        picked.route = 'openrouter'
        if (said.openrouter.failed) answers.set('openrouter', explain(said.openrouter.failed))
        else
          answers.set('key', {
            ok: 'OpenRouter is connected: its key is kept. Nothing was pasted.',
          })
      }
    },
    /** The page left Setup: a sign-in's countdown stops. */
    close() {
      signing.stop()
      projects.stop()
      clearTimeout(cloudflareTimer)
    },
  }
}
