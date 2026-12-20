// The server desk's Settings: the server's own config, grouped as the window's
// Settings page groups it, each row with what it means, what it is now and what
// happens when nothing is set (`/v1/settings`, `settings.ts`). A change is the
// held Tade's one write — the window's own — made by the signed-in session
// (its passkey login), and what it answers is drawn
// under the row in its own words. A credential's value is never sent here: its
// row says whether one is set, and a new one may be typed over it.
//
// Read when it is opened and after every change, never on a clock of its own,
// and not again for its tab pressed while it is already open. What is typed in
// a row and not yet saved is kept across a redraw — a word typed to find, or
// another row's change — and given up when it is saved or Settings is opened anew.

/** The words a row is found by: its title, meaning, path, scope and keywords, and its group's. */
export function wordsOf(group, row) {
  return [
    row.title,
    row.means,
    row.path,
    row.scope ?? '',
    ...(row.keywords ?? []),
    group.title,
    ...(group.keywords ?? []),
  ]
    .join(' ')
    .toLowerCase()
}

/** The groups with only the rows every word of `find` is in; all of them where nothing is asked. */
export function settingsFound(groups, find) {
  const words = (find ?? '').toLowerCase().split(/\s+/).filter(Boolean)
  if (words.length === 0) return groups
  return groups
    .map((group) => ({
      ...group,
      settings: group.settings.filter((row) => {
        const text = wordsOf(group, row)
        return words.every((word) => text.includes(word))
      }),
    }))
    .filter((group) => group.settings.length > 0)
}

/** What a row is now, in words: its value, or that nothing is set and what that means. */
export function nowSaid(row) {
  if (row.secret) return row.set ? 'set' : 'not set'
  if (row.value !== '') return row.value
  return row.fallback === '' ? 'not set' : `not set — ${row.fallback}`
}

/** The choices a row is offered from, `''` meaning unset; null for a row that is typed. */
export function choicesOf(row) {
  if (row.secret) return null
  if (row.type.kind === 'choice') {
    const options = [...row.type.options]
    return options.includes('') ? options : ['', ...options]
  }
  if (row.type.kind === 'flag') return ['', 'true', 'false']
  return null
}

/** What a choice is called in its list. */
export function choiceSaid(row, option) {
  if (option === '') return row.fallback === '' ? 'unset' : `unset (${row.fallback})`
  if (row.type.kind === 'flag') return option === 'true' ? 'on' : 'off'
  const about = row.type.about?.[option]
  return about?.label ?? option
}

/**
 * The Settings screen. `read` answers `/v1/settings`; `write(path, value)`
 * makes the change and answers what it means, or throws why not.
 */
export function settingsScreen({ h, read, write, back = null }) {
  const find = h('input', {
    type: 'search',
    class: 'find',
    placeholder: 'Find a setting — boxes, push, model…',
    'aria-label': 'Find a setting',
  })
  const said = h('p', { class: 'said' })
  const body = h('div', {})
  const view = h(
    'div',
    { class: 'pane solo settings' },
    h(
      'div',
      { class: 'pane-head' },
      back ? h('button', { type: 'button', class: 'bare small', onclick: back }, '← Setup') : null,
      h('h2', {}, 'All settings'),
    ),
    h(
      'div',
      { class: 'pane-body' },
      h(
        'p',
        { class: 'muted' },
        'This server’s own config.yaml, changed the way Settings in a Tade window changes it: one write, recorded in its journal. A key is kept on its connection, in Setup.',
      ),
      find,
      said,
      body,
    ),
  )
  /** What the server last answered, and which groups are open, kept across a redraw. */
  let held = null
  const opened = new Set()
  /** What a row's last change said, by path, until it is read again. */
  const told = new Map()
  /** What is typed in a row and not saved, by path, so a redraw puts it back rather than the value read. */
  const typed = new Map()

  find.addEventListener('input', () => draw())

  function rowOf(row, canWrite) {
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
            {
              class: 'quiet',
              type: 'button',
              disabled: !canWrite,
              onclick: () => change(''),
            },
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
      h(
        'div',
        { class: 'name' },
        h('span', {}, row.scope ? `${row.scope} · ${row.title}` : row.title),
        h('code', {}, row.path),
        row.live ? null : h('span', { class: 'when' }, 'on restart'),
      ),
      h('p', { class: 'reason' }, row.means),
      h('p', { class: 'now' }, 'Now: ', nowSaid(row)),
      form,
      answer,
    )
  }

  function draw() {
    if (held === null) return
    const asked = find.value.trim()
    const groups = settingsFound(held.groups, asked)
    said.textContent = held.problem ?? ''
    body.replaceChildren(
      ...(groups.length === 0
        ? [h('p', { class: 'muted' }, asked ? `No setting has “${asked}” in it.` : '')]
        : groups.map((group) => {
            const section = h(
              'details',
              { class: 'group', open: asked !== '' || opened.has(group.id) },
              h(
                'summary',
                {},
                h('span', { class: 'what' }, group.title),
                h('span', { class: 'n' }, ` ${group.settings.length}`),
              ),
              h('p', { class: 'muted' }, group.about),
              ...group.settings.map((row) => rowOf(row, held.held)),
            )
            section.addEventListener('toggle', () => {
              if (asked !== '') return
              if (section.open) opened.add(group.id)
              else opened.delete(group.id)
            })
            return section
          })),
    )
  }

  async function load() {
    try {
      const now = await read()
      if (now === null) throw new Error('The server did not answer with its settings.')
      held = now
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
        void load()
      }
      return view
    },
  }
}
