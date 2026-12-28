// The server desk's Settings: the server's own config, grouped as every
// surface groups it (core's `GROUPS`, sent as `pages` by `/v1/settings`,
// `settings.ts`) — the five questions, Server, which only a server draws, and
// Tade itself as a link at the foot. A page opens on its summary card (its
// safety rows, then what is changed), then its rows under their headings,
// then one `Advanced · n` fold; a row opens on its own, with its default, who
// may change it, its history out of the journal and its path in config.yaml.
//
// The search is core's (`settingsSearched`, served as `/desk/core/…`), so
// "what can boxes reach" finds here what it finds in the window, and a list of
// people, grants or requests is found as the page it is (`DESK_PAGES`). Where
// nothing matches, Tade on this server is offered the words.
//
// A change is the held Tade's one write — the window's own — made by the
// signed-in session (its passkey login), and what it answers is drawn under
// the row in its own words. A credential's value is never sent here: its row
// says whether one is set, and a new one may be typed over it.
//
// **Updates** is a page of its own beside them (`updates-view.js`), for the
// server's owner and its admins alone: the version running and the newest,
// Update and Restart, the last run's output and what a restart interrupts.
//
// Read when it is opened and after every change, never on a clock of its own,
// and not again for its tab pressed while it is already open. What is typed in
// a row and not yet saved is kept across a redraw — a word typed to find, or
// another row's change — and given up when it is saved or Settings is opened anew.

import { searchWords, settingsSearched } from '/desk/core/settings-search.js'
import {
  changeSaid,
  choiceSaid,
  choicesOf,
  DESK_PAGES,
  lineOf,
  nowSaid,
  pageRows,
  pagesFound,
  REACH_WORDS,
  rowsByPath,
  summaryOf,
  valueSaid,
  whoMaySaid,
} from '/desk/settings.js'
import { updatesPart } from '/desk/updates-view.js'

/** Each page's icon, out of the desk's sprite. */
const ICONS = {
  'how-agents-work': 'agents',
  'models-and-money': 'queue',
  'reaching-you': 'people',
  projects: 'proj',
  'project-groups': 'proj',
  'this-machine': 'laptop',
  'tade-itself': 'set',
  server: 'box',
}

/** The desk's own pages the Server page links to: settings that are lists of people are pages, not rows. */
const SERVER_LINKS = ['intake', 'grants', 'people']

/** A row's name where it is one of several scopes' (a project, an intake source). */
const labelOf = (row) =>
  row.scope
    ? `${row.scope}${row.path.startsWith('groups.') ? ' group' : ''} · ${row.title}`
    : row.title

/** The page Updates is in Settings' list, beside core's `GROUPS`. */
const UPDATES = 'updates'

/**
 * The Settings screen. `read` answers `/v1/settings`; `write(path, value)`
 * makes the change and answers what it means, or throws why not; `history(path)`
 * answers `/v1/settings?history=`. `go(view)` opens one of the desk's own pages
 * and `ask(words)` hands words to Tade on this server. `updates`, where given,
 * is `/v1/updates` read and pressed as `{ status, json }` and the confirm
 * sheet: the Updates page.
 */
export function settingsScreen({
  h,
  icon,
  read,
  write,
  history,
  go,
  ask,
  back = null,
  updates: updating = null,
}) {
  const find = h('input', {
    type: 'search',
    class: 'find',
    placeholder: 'Find a setting — boxes, push, model…',
    'aria-label': 'Find a setting',
  })
  const chips = h('div', { class: 'chips' })
  const said = h('p', { class: 'said' })
  const groups = h('div', { class: 'pages' })
  const list = h(
    'section',
    { class: 'list' },
    h(
      'div',
      { class: 'list-head' },
      back ? h('button', { type: 'button', class: 'bare small', onclick: back }, '← Setup') : null,
      h('h1', {}, 'Settings'),
    ),
    find,
    chips,
    said,
    groups,
  )
  const pane = h('div', { class: 'pane' })
  const view = h('div', { class: 'split settings' }, list, pane)

  /** What the server last answered, kept across a redraw. */
  let held = null
  /** The page open, the row open on its own, and the chip pressed. */
  let page = null
  let open = null
  let only = null
  let picked = false
  /** What a row's last change said, by path, until it is read again. */
  const told = new Map()
  /** What is typed in a row and not saved, by path, so a redraw puts it back rather than the value read. */
  const typed = new Map()
  /** A row's history, by path, read when it is opened. */
  const histories = new Map()
  /** Settings › Updates, where the desk hands over its reads; drawn again as it moves. */
  const updates = updating
    ? updatesPart({
        h,
        read: updating.read,
        press: updating.press,
        confirm: updating.confirm,
        redraw: () => draw(),
      })
    : null

  find.addEventListener('input', () => {
    open = null
    picked = find.value.trim() !== ''
    draw()
  })
  find.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || find.value === '') return
    find.value = ''
    picked = false
    draw()
  })

  const backButton = () =>
    h(
      'button',
      {
        class: 'icon back',
        type: 'button',
        'aria-label': 'Back',
        onclick: () => {
          if (open !== null) open = null
          else picked = false
          draw()
        },
      },
      icon('back'),
    )

  function rowsOf() {
    return rowsByPath(held?.groups ?? [])
  }

  /** A row in a list: its name, marked when changed, its short line, what it is now. */
  function listRow(row, where = null, words = []) {
    return h(
      'div',
      {
        class: 'row setting-row',
        'data-path': row.path,
        'aria-current': open === row.path ? 'true' : null,
        onclick: () => {
          open = row.path
          picked = true
          draw()
        },
      },
      h(
        'span',
        { class: 'g', 'aria-hidden': 'true' },
        row.changed ? h('span', { class: 'changed', title: 'changed' }, '●') : null,
      ),
      h(
        'div',
        { class: 'what' },
        where ? h('div', { class: 'where' }, where) : null,
        h('button', { class: 'title', type: 'button' }, labelOf(row)),
        h('span', { class: 'line' }, ...hits(row.short ?? row.means, words)),
      ),
      h('span', { class: 'age' }, valueSaid(row)),
    )
  }

  /** `text` with the words a search matched marked, as parts. */
  function hits(text, words) {
    if (words.length === 0) return [text]
    const parts = []
    const lower = text.toLowerCase()
    let at = 0
    while (at < text.length) {
      let next = -1
      let stem = ''
      for (const word of words) {
        const found = lower.indexOf(word, at)
        if (found !== -1 && (next === -1 || found < next)) {
          next = found
          stem = word
        }
      }
      if (next === -1) break
      // The whole word the stem is the start of: "boxes" for "box".
      let end = next + stem.length
      while (end < text.length && /[\p{L}\p{N}]/u.test(text[end])) end++
      parts.push(text.slice(at, next), h('mark', { class: 'hit' }, text.slice(next, end)))
      at = end
    }
    parts.push(text.slice(at))
    return parts.filter((one) => one !== '')
  }

  /** An act's button, pressed once more where it asks to be, and what doing it said. */
  function act(row) {
    const answer = h('p', { class: 'said' }, told.get(row.path) ?? '')
    let sure = row.type.sure === ''
    const press = h(
      'button',
      {
        class: 'quiet',
        type: 'button',
        disabled: !held.held,
        onclick: async () => {
          if (!sure) {
            sure = true
            press.textContent = row.type.sure
            return
          }
          press.disabled = true
          answer.textContent = 'Saving…'
          try {
            told.set(row.path, await write(row.path, ''))
            histories.delete(row.path)
            await load()
          } catch (error) {
            told.set(row.path, error.message)
            answer.textContent = error.message
            press.disabled = false
          }
        },
      },
      row.type.press,
    )
    return h('div', { class: 'kv setting' }, h('div', { class: 'set' }, press), answer)
  }

  /** The field a row is changed with, its Save, and what its last change said. */
  function setting(row) {
    if (row.type.kind === 'act') return act(row)
    const canWrite = held.held
    const choices = choicesOf(row)
    const shown = typed.get(row.path) ?? (row.secret ? '' : row.value)
    const field = choices
      ? h(
          'select',
          { 'aria-label': row.title },
          ...choices.map((option) =>
            h('option', { value: option, selected: option === shown }, choiceSaid(row, option)),
          ),
        )
      : h('input', {
          type: row.secret ? 'password' : 'text',
          value: shown,
          placeholder: row.secret
            ? row.set
              ? 'set — type a new one to replace it'
              : 'not set'
            : (row.type.placeholder ?? row.fallback ?? ''),
          autocomplete: 'off',
          spellcheck: 'false',
          'aria-label': row.title,
        })
    const answer = h('p', { class: 'said' }, told.get(row.path) ?? '')
    const changed = () =>
      row.secret ? field.value.trim() !== '' : field.value.trim() !== row.value.trim()
    const save = h(
      'button',
      { class: 'primary small', type: 'submit', disabled: !canWrite || !changed() },
      'Save',
    )
    field.addEventListener(choices ? 'change' : 'input', () => {
      if (changed()) typed.set(row.path, field.value)
      else typed.delete(row.path)
      save.disabled = !canWrite || !changed()
    })
    const change = async (value) => {
      save.disabled = true
      answer.textContent = 'Saving…'
      try {
        told.set(row.path, await write(row.path, value))
        typed.delete(row.path)
        histories.delete(row.path)
        await load()
      } catch (error) {
        // Kept like a saved change's answer, so a word typed to find draws it again.
        told.set(row.path, error.message)
        answer.textContent = error.message
        save.disabled = !changed()
      }
    }
    const form = h(
      'form',
      { class: 'set' },
      field,
      save,
      row.secret && row.set
        ? h(
            'button',
            { class: 'quiet', type: 'button', disabled: !canWrite, onclick: () => change('') },
            'Remove',
          )
        : null,
    )
    form.addEventListener('submit', (event) => {
      event.preventDefault()
      if (canWrite && changed()) void change(field.value.trim())
    })
    return h(
      'div',
      { class: 'kv setting' },
      h('p', { class: 'now' }, 'Now: ', nowSaid(row)),
      form,
      answer,
    )
  }

  /** Where a row is found: its page and its heading. */
  function whereOf(path) {
    for (const one of held.pages) {
      const section = one.sections.find((each) => each.paths.includes(path))
      if (section) {
        const row = rowsOf().get(path)?.row
        return [one.title, section.title, row?.advanced ? 'Advanced' : null]
          .filter(Boolean)
          .join(' › ')
      }
    }
    return ''
  }

  /** One row on its own: what it means, its field, and what is true of it. */
  function detail(row) {
    if (!histories.has(row.path) && history) {
      histories.set(row.path, null)
      history(row.path)
        .then((got) => histories.set(row.path, got.changes ?? []))
        .catch((error) => histories.set(row.path, error.message))
        .finally(() => {
          if (open === row.path) draw()
        })
    }
    const changes = histories.get(row.path)
    const reach = REACH_WORDS[row.reach?.reach] ?? REACH_WORDS.asked
    return [
      h('div', { class: 'pane-head' }, backButton(), h('h2', {}, labelOf(row))),
      h(
        'div',
        { class: 'pane-body', 'data-setting': row.path },
        h('p', { class: 'where' }, whereOf(row.path)),
        h(
          'div',
          { class: 'marks' },
          row.safety ? h('span', { class: 'pill need' }, 'Safety') : null,
          h(
            'span',
            { class: `pill ${row.reach?.reach === 'never' ? 'fail' : 'quiet'}` },
            reach.pill,
          ),
          row.changed ? h('span', { class: 'pill done' }, '● Changed') : null,
        ),
        h('p', { class: 'reason' }, row.means),
        setting(row),
        h(
          'dl',
          { class: 'facts' },
          ...(row.answered ? [h('dt', {}, 'Comes from'), h('dd', {}, row.answered.by)] : []),
          ...(row.says
            ? [
                h('dt', {}, row.says.name),
                h('dd', {}, h('ul', {}, ...row.says.lines.map((one) => h('li', {}, one)))),
              ]
            : []),
          h('dt', {}, 'Default'),
          h('dd', {}, row.secret ? 'not set' : row.fallback || 'not set'),
          h('dt', {}, 'Takes effect'),
          h('dd', {}, row.live ? 'at once' : 'when the server’s Tade restarts'),
          h('dt', {}, 'Who may change it'),
          h('dd', {}, whoMaySaid(row)),
          h('dt', {}, 'History'),
          h(
            'dd',
            { class: 'history' },
            changes === undefined || changes === null
              ? 'Reading…'
              : typeof changes === 'string'
                ? changes
                : changes.length === 0
                  ? 'never changed through Tade'
                  : h('ul', {}, ...changes.map((one) => h('li', {}, changeSaid(one)))),
          ),
          h('dt', {}, 'In config.yaml'),
          h('dd', {}, h('code', {}, row.path)),
        ),
      ),
    ]
  }

  /** A page: its question, its summary card, its rows by heading, and its fold. */
  function pageView(one) {
    const filled = pageRows(one, rowsOf())
    const card = summaryOf(filled)
    const intakeAt = one.sections.find((section) => section.id === 'intake')
    const draws = (section) =>
      section.id === 'intake' ? section.rows.filter((row) => !row.scope) : section.rows
    return [
      h(
        'div',
        { class: 'pane-head' },
        backButton(),
        h('h2', {}, one.title),
        h('span', { class: 'sub' }, one.question),
      ),
      h(
        'div',
        { class: 'pane-body', 'data-page': one.id },
        h(
          'p',
          { class: 'muted' },
          'This server’s own config.yaml. A change is the held Tade’s one write, with your passkey session as who.',
        ),
        card.length > 0
          ? h(
              'div',
              { class: 'sum' },
              ...card.map((row) =>
                h(
                  'button',
                  {
                    type: 'button',
                    class: row.safety ? 'safe' : null,
                    onclick: () => {
                      open = row.path
                      draw()
                    },
                  },
                  labelOf(row),
                  h('b', {}, valueSaid(row)),
                ),
              ),
            )
          : null,
        ...filled.sections.map((section) =>
          h(
            'section',
            { 'data-section': section.title },
            h('div', { class: 'sec-h' }, section.title),
            ...draws(section).map((row) => listRow(row)),
          ),
        ),
        intakeAt
          ? h(
              'button',
              { type: 'button', class: 'row page-link', onclick: () => go('intake') },
              h('span', { class: 'g', 'aria-hidden': 'true' }, icon('intake')),
              h('span', { class: 'title' }, 'Each source’s grant'),
              h('span', { class: 'age' }, 'Intake ›'),
              h(
                'span',
                { class: 'line' },
                'what each source may accept, from whom, and what it says back: on Intake › Sources',
              ),
            )
          : null,
        filled.advanced.length > 0
          ? h(
              'details',
              { class: 'advanced' },
              h(
                'summary',
                {},
                h('b', {}, `Advanced · ${filled.advanced.length}`),
                ' ',
                h(
                  'span',
                  { class: 'muted' },
                  filled.advanced
                    .slice(0, 4)
                    .map((row) => row.title.toLowerCase())
                    .join(', '),
                ),
              ),
              ...filled.advanced.map((row) => listRow(row)),
            )
          : null,
        one.id === 'server'
          ? h(
              'div',
              { class: 'page-links' },
              h(
                'p',
                { class: 'where' },
                'Intake, Grants and People have their own pages on the left: settings that are lists of people are pages, not rows.',
              ),
              h(
                'div',
                { class: 'acts' },
                ...SERVER_LINKS.map((view) =>
                  h(
                    'button',
                    {
                      type: 'button',
                      class: 'quiet small',
                      'data-go': view,
                      onclick: () => go(view),
                    },
                    `${DESK_PAGES.find((each) => each.view === view)?.title ?? view} ›`,
                  ),
                ),
              ),
            )
          : null,
      ),
    ]
  }

  /** What a search, or a chip, found: rows with where each is, and the desk's pages. */
  function foundView(asked) {
    const by = rowsOf()
    const searchable = held.pages.flatMap((one) =>
      one.sections.map((section) => ({
        id: section.id,
        title: section.title,
        keywords: section.keywords,
        settings: section.paths.map((path) => by.get(path)?.row).filter(Boolean),
      })),
    )
    const words = asked === '' ? [] : searchWords(asked).map((word) => word.stem)
    let rows =
      asked === ''
        ? searchable.flatMap((section) => section.settings)
        : settingsSearched(searchable, asked).map((one) => one.setting)
    if (only === 'changed') rows = rows.filter((row) => row.changed)
    if (only === 'safety') rows = rows.filter((row) => row.safety)
    const pages = only === null ? pagesFound(words) : []
    const counted = `${rows.length} setting${rows.length === 1 ? '' : 's'}${pages.length > 0 ? ` and ${pages.length} page${pages.length === 1 ? '' : 's'}` : ''}`
    const heading = asked
      ? [h('b', {}, counted), ` for “${asked}”`]
      : [
          h('b', {}, counted),
          only === 'changed'
            ? ' changed from what Tade does on its own'
            : ' that guard what agents may do and what leaves the server',
        ]
    return [
      h(
        'div',
        { class: 'pane-head' },
        backButton(),
        h('h2', {}, asked ? 'Found' : only === 'changed' ? 'Changed' : 'Safety'),
      ),
      h(
        'div',
        { class: 'pane-body found' },
        h('p', { class: 'muted' }, ...heading),
        h(
          'div',
          {},
          ...rows.map((row) => listRow(row, whereOf(row.path), words)),
          ...pages.map((one) =>
            h(
              'div',
              { class: 'row', 'data-go': one.view, onclick: () => go(one.view) },
              h('span', { class: 'g', 'aria-hidden': 'true' }),
              h(
                'div',
                { class: 'what' },
                h('div', { class: 'where' }, 'Page'),
                h('button', { class: 'title', type: 'button' }, one.title),
                h('span', { class: 'line' }, ...hits(one.means, words)),
              ),
              h('span', { class: 'age' }, 'open ›'),
            ),
          ),
        ),
        asked
          ? h(
              'div',
              { class: 'ask-tade' },
              rows.length + pages.length === 0 ? `No setting has “${asked}” in it.` : 'Not it?',
              ' ',
              h(
                'button',
                { type: 'button', class: 'link what', onclick: () => ask?.(asked) },
                'Ask Tade',
              ),
              ' on this server.',
            )
          : null,
      ),
    ]
  }

  function drawList() {
    const by = rowsOf()
    const all = [...by.values()].map((one) => one.row)
    const count = (key, words, n) =>
      h(
        'button',
        {
          type: 'button',
          class: `chip${only === key ? ' on' : ''}`,
          'aria-pressed': only === key ? 'true' : 'false',
          onclick: () => {
            only = only === key ? null : key
            open = null
            picked = only !== null
            draw()
          },
        },
        key === 'changed' ? h('span', { class: 'changed', 'aria-hidden': 'true' }, '●') : null,
        `${words} · ${n}`,
      )
    chips.replaceChildren(
      count('changed', 'Changed', all.filter((row) => row.changed).length),
      count('safety', 'Safety', all.filter((row) => row.safety).length),
    )
    const pageRow = (one) => {
      const filled = pageRows(one, by)
      const changed = filled.changed.length
      return h(
        'div',
        {
          class: `row page${one.link ? ' link' : ''}`,
          'data-page': one.id,
          'aria-current':
            one.id === page && find.value.trim() === '' && only === null ? 'true' : null,
          onclick: () => {
            page = one.id
            open = null
            only = null
            picked = true
            find.value = ''
            draw()
          },
        },
        h('span', { class: 'g ic', 'aria-hidden': 'true' }, icon(ICONS[one.id] ?? 'set')),
        h('button', { class: 'title', type: 'button' }, one.title),
        h(
          'span',
          { class: 'age' },
          changed > 0
            ? [h('span', { class: 'changed', 'aria-hidden': 'true' }, '● '), String(changed)]
            : '',
        ),
        h('span', { class: 'line' }, one.link ? one.question : lineOf(filled)),
      )
    }
    const updatesRow =
      updates?.shown() === true
        ? h(
            'div',
            {
              class: 'row page',
              'data-page': UPDATES,
              'aria-current':
                page === UPDATES && find.value.trim() === '' && only === null ? 'true' : null,
              onclick: () => {
                page = UPDATES
                open = null
                only = null
                picked = true
                find.value = ''
                draw()
              },
            },
            h('span', { class: 'g ic', 'aria-hidden': 'true' }, icon('box')),
            h('button', { class: 'title', type: 'button' }, 'Updates'),
            h('span', { class: 'age' }, ''),
            h('span', { class: 'line' }, updates.line()),
          )
        : null
    groups.replaceChildren(
      ...held.pages.filter((one) => !one.link).map(pageRow),
      ...(updatesRow ? [updatesRow] : []),
      ...held.pages.filter((one) => one.link).map(pageRow),
    )
  }

  function draw() {
    if (held === null) return
    said.textContent = held.problem ?? ''
    const onUpdates = page === UPDATES && updates?.shown() === true
    if (!onUpdates && (page === null || !held.pages.some((one) => one.id === page)))
      page = (held.pages.find((one) => one.id === 'server') ?? held.pages[0])?.id ?? null
    view.classList.toggle('picked', picked)
    drawList()
    const asked = find.value.trim()
    const row = open === null ? null : (rowsOf().get(open)?.row ?? null)
    const one = held.pages.find((each) => each.id === page)
    pane.replaceChildren(
      ...(row !== null
        ? detail(row)
        : asked !== '' || only !== null
          ? foundView(asked)
          : onUpdates && updates
            ? updates.view(backButton())
            : one
              ? pageView(one)
              : [h('div', { class: 'pane-empty' }, 'There is no setting to show.')]),
    )
  }

  async function load() {
    try {
      const now = await read()
      if (now === null) throw new Error('The server did not answer with its settings.')
      held = { ...now, pages: now.pages ?? [] }
      draw()
    } catch (error) {
      said.textContent = error.message
    }
  }

  return {
    open() {
      // Its tab pressed while it is already on the page reads nothing: a redraw
      // would put back every row, and with it whatever somebody had typed.
      if (!view.isConnected) {
        typed.clear()
        histories.clear()
        open = null
        picked = false
        void load()
        void updates?.load()
      }
      return view
    },
  }
}
