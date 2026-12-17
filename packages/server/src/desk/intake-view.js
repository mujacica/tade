// The server desk's Intake (the Server spike's §3.3), drawn in Ledger: every
// request from outside by where it stands, in a list column and a pane, and
// the Sources tab — each source's grant, edited as any other setting is.
//
// What is drawn is `GET /v1/intake` (`desk-intake.ts`), sorted by `intake.js`:
// core's state and sentence for each request, the checks the server makes at
// the moment its work starts, and the one press that fixes one that stopped.
// **Every sentence about a request is the server's**: a refusal, a check, why
// a button is off. The page writes none of them, and the server checks every
// press whatever the page offered.
//
// The pane of one request (`requestPane`) is the Inbox's too, so a request
// waiting on a person reads the same in both places.
//
// Read when it is opened and after every press, never on a clock of its own.

import {
  actsOf,
  checkMark,
  intakeOf,
  requestFrom,
  requestLine,
  requestName,
  STATE_LOOK,
  sourceChips,
  startsAs,
} from '/desk/intake.js'
import { choiceSaid, choicesOf, nowSaid } from '/desk/settings-view.js'

/** Put children in an element, leaving out what is not there. */
const fill = (element, ...children) =>
  element.replaceChildren(
    ...children.flat().filter((one) => one !== null && one !== undefined && one !== false),
  )

/** A moment the server wrote (milliseconds), in this browser's own words for it. */
const clock = (at) => new Date(at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })

/** A press on a request, as the signed-in session: what the server said, or why not. */
export async function pressRequest(authed, row, act, why = null) {
  const done = await authed.post('/v1/intake/act', {
    item: row.item,
    act,
    ...(why ? { why } : {}),
  })
  if (done.status !== 200) throw new Error(done.json?.why ?? `the server answered ${done.status}`)
  return done.json?.said ?? `${row.externalId}: done`
}

/** A source's grant changed, as the signed-in session: what applying it means, or why not. */
export async function writeGrant(authed, path, value) {
  const done = await authed.post('/v1/intake/sources', { path, value })
  if (done.status !== 200) throw new Error(done.json?.why ?? `the server answered ${done.status}`)
  return done.json?.told ?? `${path} is changed`
}

/** A state as a pill: its words and its tone. */
export function statePill(h, row) {
  const [words, tone] = STATE_LOOK[row.state] ?? [row.state, 'idle']
  return h('span', { class: `pill ${tone}` }, words)
}

/**
 * One request's pane: why it stopped and its fix, what it is, the checks, and
 * its presses. `press(act, why)` and `fix()` answer what the server said, or
 * throw why not; `back()` is a phone's way to the list.
 */
export function requestPane({ h, icon, row, owner, confirm, press, fix, back, words = '' }) {
  const said = h('p', { class: 'said', role: 'status' }, words)
  /** A press, with what it came to said under the card it was pressed in. */
  const run = (doing) => async () => {
    said.textContent = 'Asking the server…'
    try {
      said.textContent = await doing()
    } catch (error) {
      said.textContent = error.message
    }
  }
  const head = h(
    'div',
    { class: 'pane-head' },
    h(
      'button',
      { class: 'icon back', type: 'button', 'aria-label': 'Back', onclick: back },
      icon('back'),
    ),
    h('h2', {}, requestName(row)),
    statePill(h, row),
    h('span', { class: 'pill proj' }, row.project),
    // The source's own page, and only an https one: the address came from outside.
    /^https:\/\//.test(row.url)
      ? h(
          'a',
          { class: 'btn small', href: row.url, target: '_blank', rel: 'noopener noreferrer' },
          icon('ext'),
          `Open on ${row.title}`,
        )
      : null,
  )

  const stopped =
    row.state === 'refused' || row.state === 'failure'
      ? h(
          'div',
          { class: 'ask-card fail', 'data-stopped': row.state },
          h(
            'div',
            { class: 'k' },
            row.state === 'refused' ? 'Why it did not start' : 'Tade stopped trying',
          ),
          h('div', { class: 'say' }, row.because),
          h(
            'div',
            { class: 'why' },
            row.state === 'refused'
              ? row.refusal === 'by_hand'
                ? 'A person here refused it. Where its grant replies, its source is told it was declined, never why.'
                : 'This is the server’s own sentence, from the source’s grant when it came in. A refusal is never answered on the source.'
              : `It failed ${row.attempts} of ${row.tries} times, so Tade stopped asking on its own.`,
          ),
          row.fix
            ? h(
                'div',
                { class: 'acts' },
                h(
                  'button',
                  { class: 'primary', type: 'button', 'data-fix': row.item, onclick: run(fix) },
                  row.fix.press,
                ),
              )
            : null,
          row.fix ? h('div', { class: 'why' }, row.fix.after) : null,
        )
      : null

  const facts = h(
    'dl',
    { class: 'facts' },
    h('dt', {}, 'From'),
    h('dd', {}, row.requester ? `@${row.requester} on ${row.title}` : row.title),
    h('dt', {}, 'Came in'),
    h('dd', {}, clock(row.at)),
    h('dt', {}, 'Grant'),
    h('dd', {}, h('code', {}, row.grant || '—'), row.mode ? ` · ${row.mode}` : ''),
    h('dt', {}, 'Starts as'),
    h(
      'dd',
      {},
      startsAs(row),
      ' · in ',
      // Called as the server calls them (`calledIn`): a nameless owner is `owner`.
      h('b', {}, `${owner?.name ?? 'the owner'}’s`),
      ' Tade, on their seat',
    ),
    row.attempts > 0 ? h('dt', {}, 'Attempts') : null,
    row.attempts > 0 ? h('dd', {}, `${row.attempts} of ${row.tries}`) : null,
    h('dt', {}, 'Said back'),
    h(
      'dd',
      {},
      row.said.length > 0 ? row.said.join(' · ') : 'nothing',
      ...row.unsent.map((one) =>
        h(
          'div',
          { class: 'why' },
          `not sent: ${one.saying}${one.problem ? ` (${one.problem})` : ''}`,
        ),
      ),
    ),
  )

  const checks =
    row.checks.length > 0
      ? [
          h('div', { class: 'sec-h' }, 'May it start? Checked again at the moment it starts'),
          h(
            'div',
            { class: 'checks' },
            ...row.checks.map((check) => {
              const [mark, tone] = checkMark(check)
              return h(
                'div',
                { 'data-ok': String(check.ok) },
                h(
                  'span',
                  {
                    class: `m t-${tone}`,
                    'aria-label':
                      tone === 'done' ? 'passed' : tone === 'fail' ? 'refused' : 'not asked',
                  },
                  mark,
                ),
                h('span', {}, check.said),
                h('span', { class: 'src' }, check.by),
              )
            }),
          ),
        ]
      : []

  // The presses that can be done now; one that cannot says why on its button.
  const refusing = h('div', { class: 'refusing', hidden: true })
  // A request waiting on a person shows the presses it cannot take yet, each
  // saying why; any other shows only what can be pressed. A retry that cannot
  // be done is never drawn, and the fix above is not drawn twice.
  const waiting = row.state === 'proposed' || row.state === 'held'
  const offered = actsOf(row).filter(
    (one) => (one.off === null || (waiting && one.act !== 'retry')) && one.act !== row.fix?.act,
  )
  const presses = offered.map((one) =>
    h(
      'button',
      {
        type: 'button',
        class: one.act === 'start' ? 'primary' : one.act === 'refuse' ? 'bare' : 'quiet',
        disabled: one.off !== null,
        title: one.off ?? '',
        'data-act': one.act,
        onclick:
          one.act === 'refuse'
            ? () => {
                refusing.hidden = false
                refusing.querySelector('textarea')?.focus()
              }
            : run(() => press(one.act, null)),
      },
      one.word,
    ),
  )
  const why = h('textarea', {
    rows: 2,
    placeholder: 'Why, for this server’s journal: never said back',
    'aria-label': 'Why it is refused',
  })
  fill(
    refusing,
    why,
    h(
      'button',
      {
        type: 'button',
        class: 'danger',
        'data-act': 'refuse-sure',
        onclick: run(async () => {
          const sure = await confirm({
            title: `Refuse ${requestName(row)}?`,
            from: requestLine(row),
            to: 'Refused',
            note: 'this revision is answered for good',
            bullets: [
              'What has not started is parked and held; an agent already working is not stopped.',
              'A new revision of it is a new request.',
            ],
            yes: 'Refuse it',
            no: 'Keep it',
          })
          if (!sure) return 'Not refused.'
          return press('refuse', why.value.trim() || null)
        }),
      },
      'Refuse it',
    ),
  )
  const card =
    presses.length > 0
      ? h(
          'div',
          { class: waiting ? 'ask-card' : 'ask-card quiet' },
          h('div', { class: 'k' }, waiting ? 'Approve this request' : 'This request'),
          // Its sentence once: the card above already says why it stopped.
          stopped === null
            ? h(
                'div',
                { class: 'why' },
                row.state === 'proposed'
                  ? `${row.title}'s grant is propose, so nothing starts until a person says so.`
                  : row.because,
              )
            : null,
          h('div', { class: 'acts' }, ...presses),
          refusing,
        )
      : null

  return [
    head,
    h(
      'div',
      { class: 'pane-body', 'data-request': row.item },
      stopped,
      card,
      said,
      facts,
      ...checks,
    ),
  ]
}

/**
 * The Intake screen. `authed` is the desk's own HTTP routes with the session;
 * `count(n)` is told how many requests wait on a person, for the sidebar.
 */
export function intakeScreen({ h, icon, authed, confirm, count }) {
  let data = null
  let problem = null
  /** Requests or Sources. */
  let tab = 'requests'
  /** The source the Requests are filtered to, or null for all. */
  let only = null
  let chosen = null
  let source = null
  let picked = false
  /** What a press came to, by request, drawn in its pane until it is read again. */
  const told = new Map()
  /** What a source's row last said, by path. */
  const grantSaid = new Map()
  const list = h('section', { class: 'list' })
  const pane = h('div', { class: 'pane' })
  const element = h('div', { class: 'split intake' }, list, pane)

  async function read() {
    try {
      const got = await authed.get('/v1/intake')
      if (got === null) throw new Error('What came in from outside could not be read.')
      data = got
      problem = null
      count?.(intakeOf(data.rows).waiting)
    } catch (error) {
      problem = error.message
    }
    draw()
  }

  const back = () => {
    picked = false
    draw()
  }

  function seg() {
    const button = (key, words) =>
      h(
        'button',
        {
          type: 'button',
          'aria-pressed': String(tab === key),
          'data-tab': key,
          onclick: () => {
            tab = key
            picked = false
            draw()
          },
        },
        words,
      )
    return h('div', { class: 'seg' }, button('requests', 'Requests'), button('sources', 'Sources'))
  }

  function chips() {
    const rows = data?.rows ?? []
    const chip = (key, words) =>
      h(
        'button',
        {
          type: 'button',
          class: only === key ? 'chip on' : 'chip',
          'aria-pressed': String(only === key),
          'data-source': key ?? 'all',
          onclick: () => {
            only = key
            draw()
          },
        },
        words,
      )
    return h(
      'div',
      { class: 'chips' },
      chip(null, 'All sources'),
      ...sourceChips(rows).map((one) => chip(one.source, `${one.title} ${one.n}`)),
    )
  }

  function requestRow(row) {
    const [glyph, tone] =
      row.state === 'refused' || row.state === 'failure'
        ? ['✗', 'fail']
        : row.state === 'proposed' || row.state === 'held'
          ? ['!', 'need']
          : row.state === 'started'
            ? ['⠿', 'work']
            : ['·', 'idle']
    return h(
      'div',
      {
        class: 'row',
        'data-item': row.item,
        'aria-current': row.item === chosen ? 'true' : null,
        onclick: () => {
          chosen = row.item
          picked = true
          draw()
        },
      },
      h('span', { class: `g t-${tone}`, 'aria-hidden': 'true' }, glyph),
      h('button', { class: 'title', type: 'button' }, requestName(row)),
      h('span', { class: 'age' }, requestFrom(row)),
      h('span', { class: 'line' }, requestLine(row)),
    )
  }

  function drawRequests() {
    const folded = intakeOf(data?.rows ?? [], only)
    const rows = folded.sections.flatMap((section) => section.rows)
    const current = rows.find((one) => one.item === chosen) ?? rows[0] ?? null
    chosen = current?.item ?? null
    if (current === null) picked = false
    element.classList.toggle('picked', picked)
    fill(
      list,
      h(
        'div',
        { class: 'list-head' },
        h('h1', {}, 'Intake'),
        folded.waiting > 0
          ? h('span', { class: 'sub' }, `${folded.waiting} wait on a person`)
          : null,
        h('span', { class: 'grow' }),
        seg(),
      ),
      chips(),
      problem ? h('p', { class: 'said is-error', role: 'alert' }, problem) : null,
      data?.problem ? h('p', { class: 'said is-error', role: 'alert' }, data.problem) : null,
      data === null && problem === null
        ? h('p', { class: 'loading', role: 'status' }, 'Reading what came in…')
        : null,
      folded.outside > 0
        ? h('p', { class: 'note' }, `${folded.outside} more from other sources.`)
        : null,
      data !== null && rows.length === 0 && !data.problem
        ? h('p', { class: 'nothing' }, 'Nothing has come in from outside.')
        : null,
      ...folded.sections.map((section) =>
        h(
          'section',
          { 'data-group': section.key },
          h(
            'div',
            { class: 'group' },
            section.word,
            h('span', { class: 'n' }, String(section.rows.length)),
          ),
          ...section.rows.map(requestRow),
        ),
      ),
    )
    fill(
      pane,
      current === null
        ? [h('div', { class: 'pane-empty' }, 'Choose a request to see where it stands.')]
        : requestPane({
            h,
            icon,
            row: current,
            owner: data?.owner ?? null,
            confirm,
            words: told.get(current.item) ?? '',
            back,
            press: async (act, why) => {
              const said = await pressRequest(authed, current, act, why)
              told.set(current.item, said)
              await read()
              return said
            },
            fix: async () => {
              const fix = current.fix
              const said = fix.setting
                ? await writeGrant(authed, fix.setting.path, fix.setting.value)
                : await pressRequest(authed, current, fix.act)
              told.set(current.item, said)
              await read()
              return said
            },
          }),
    )
  }

  /** One grant setting, edited where it is: its choices or its words, and Save. */
  function grantRow(row) {
    const choices = choicesOf(row)
    const field = choices
      ? h(
          'select',
          { 'aria-label': row.title },
          ...choices.map((option) =>
            h('option', { value: option, selected: option === row.value }, choiceSaid(row, option)),
          ),
        )
      : h('input', {
          type: 'text',
          value: row.value,
          placeholder: row.type.placeholder ?? row.fallback ?? '',
          autocomplete: 'off',
          spellcheck: 'false',
          'aria-label': row.title,
        })
    const answer = h('p', { class: 'said' }, grantSaid.get(row.path) ?? '')
    const form = h(
      'form',
      { class: 'set' },
      field,
      h('button', { class: 'primary small', type: 'submit', disabled: !data?.settings }, 'Save'),
    )
    form.addEventListener('submit', async (event) => {
      event.preventDefault()
      answer.textContent = 'Saving…'
      try {
        grantSaid.set(row.path, await writeGrant(authed, row.path, field.value.trim()))
        await read()
      } catch (error) {
        grantSaid.set(row.path, error.message)
        answer.textContent = error.message
      }
    })
    return h(
      'div',
      { class: 'kv setting', 'data-path': row.path },
      h('div', { class: 'name' }, h('span', {}, row.title), h('code', {}, row.path)),
      h('p', { class: 'reason' }, row.means),
      h('p', { class: 'now' }, 'Now: ', nowSaid(row)),
      form,
      answer,
    )
  }

  /** What a source's grant comes to, in a few words, for its row. */
  const grantLine = (one) =>
    one.grant === null
      ? 'not read: no Tade holds intake'
      : [
          one.grant.on && one.grant.accept ? 'accepts requests' : 'takes nothing',
          one.grant.mode,
          one.grant.projects.length > 0 ? one.grant.projects.join(', ') : 'no project',
          one.grant.reply ? 'says a status back' : 'says nothing back',
        ].join(' · ')

  function drawSources() {
    const sources = data?.sources ?? []
    const current = sources.find((one) => one.source === source) ?? sources[0] ?? null
    source = current?.source ?? null
    if (current === null) picked = false
    element.classList.toggle('picked', picked)
    fill(
      list,
      h('div', { class: 'list-head' }, h('h1', {}, 'Intake'), h('span', { class: 'grow' }), seg()),
      problem ? h('p', { class: 'said is-error', role: 'alert' }, problem) : null,
      ...sources.map((one) =>
        h(
          'div',
          {
            class: 'row',
            'data-source': one.source,
            'aria-current': one.source === source ? 'true' : null,
            onclick: () => {
              source = one.source
              picked = true
              draw()
            },
          },
          h('span', { class: 'g t-idle', 'aria-hidden': 'true' }, '›'),
          h('button', { class: 'title', type: 'button' }, one.title),
          h('span', { class: 'line' }, grantLine(one)),
        ),
      ),
    )
    fill(
      pane,
      current === null
        ? [h('div', { class: 'pane-empty' }, 'No source is read here.')]
        : [
            h(
              'div',
              { class: 'pane-head' },
              h(
                'button',
                { class: 'icon back', type: 'button', 'aria-label': 'Back', onclick: back },
                icon('back'),
              ),
              h('h2', {}, current.title),
            ),
            h(
              'div',
              { class: 'pane-body', 'data-grant': current.source },
              h(
                'p',
                { class: 'muted' },
                data?.settings
                  ? 'Whose requests count, where they may make work, and what is said back: the owner’s Tade’s own setting, changed as Settings changes it and written in its journal.'
                  : 'Read off the owner’s config: only an owner or admin changes it, while the owner’s Tade on the server is running.',
              ),
              current.settings.length === 0
                ? h(
                    'p',
                    { class: 'nothing' },
                    'This server reads no source from outside: nothing here takes in work.',
                  )
                : null,
              ...current.settings.map(grantRow),
            ),
          ],
    )
  }

  function draw() {
    if (tab === 'sources') drawSources()
    else drawRequests()
  }

  return {
    /** Read once without opening, so the sidebar's count is right before Intake is chosen. */
    peek: () => void read(),
    open() {
      picked = false
      told.clear()
      draw()
      void read()
      return element
    },
  }
}
