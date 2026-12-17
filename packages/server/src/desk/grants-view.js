// The server desk's Grants (the Server spike's §3.2), drawn in Ledger: each
// project and channel in a list column, and in the pane who may read or start
// there, the channels that may start work there, and Could … start here? —
// the server's own refusal rule asked as a read, with the grant that fixes it.
//
// What is drawn is `GET /v1/grants` (`desk-grants.ts`), put in words by
// `grants.js`. **Every sentence about whether work starts is the server's**:
// Could … start here?'s answer, why a fix cannot be made, why a change was
// refused. The page writes none of them, and the server checks every press
// whatever the page offered.
//
// **A change is a press.** The page is behind its door's passkey login, so a
// grant asks for nothing more; opening a project to everybody again forgets who
// it named, so it gets the confirm sheet.
//
// Read when it is opened and after every press, never on a clock of its own.

import {
  calledOf,
  channelLine,
  couldPath,
  LEVEL_WORDS,
  personNote,
  pressedOf,
  projectLine,
  projectsTyped,
  sinceSaid,
  whenSaid,
  whoSaid,
} from '/desk/grants.js'

/** Put children in an element, leaving out what is not there. */
const fill = (element, ...children) =>
  element.replaceChildren(
    ...children.flat().filter((one) => one !== null && one !== undefined && one !== false),
  )

/** A change to the grants, as the signed-in session: what the server said it came to, or why not. */
export async function pressGrant(authed, route, body) {
  const done = await authed.post(`/v1/grants/${route}`, body)
  if (done.status !== 200) throw new Error(done.json?.why ?? `the server answered ${done.status}`)
  return done.json?.said ?? 'Done.'
}

/**
 * The Grants screen. `authed` is the desk's own HTTP routes with the session
 * (`read` answers the status and body, so a refusal is said); `confirm` is the
 * sheet for a press that forgets something.
 */
export function grantsScreen({ h, icon, authed, confirm }) {
  let data = null
  let problem = null
  /** What is chosen: `project:<name>`, `channel:<id>` or `new-channel`. */
  let chosen = null
  let picked = false
  /** What the last press came to, drawn in the pane until it is read again. */
  let told = ''
  /** Could … start here?'s question and its answer, kept across a redraw. */
  const could = { user: '', channel: '', answer: null, problem: null }
  const list = h('section', { class: 'list' })
  const pane = h('div', { class: 'pane' })
  const element = h('div', { class: 'split grants' }, list, pane)

  async function read() {
    try {
      const got = await authed.read('/v1/grants')
      if (got.status !== 200)
        throw new Error(got.json?.why ?? 'Who may work where could not be read.')
      data = got.json
      problem = null
    } catch (error) {
      problem = error.message
    }
    draw()
  }

  const back = () => {
    picked = false
    draw()
  }

  /**
   * Presses, in order, with what they came to said in the pane, stopping at the
   * first the server refuses; then everything is read again.
   */
  async function press(...changes) {
    told = 'Asking the server…'
    draw()
    const said = []
    try {
      for (const [route, body] of changes) said.push(await pressGrant(authed, route, body))
      told = said.join('. ')
    } catch (error) {
      told = [...said, error.message].join('. ')
    }
    if (could.answer !== null) await ask(could.answer.project)
    await read()
  }

  /** Could … start here?, asked of the server for the project in the pane. */
  async function ask(project) {
    could.problem = null
    if (could.user === '') {
      could.answer = null
      return
    }
    try {
      const got = await authed.read(couldPath(could.user, project, could.channel))
      if (got.status !== 200) throw new Error(got.json?.why ?? `the server answered ${got.status}`)
      could.answer = got.json
    } catch (error) {
      could.answer = null
      could.problem = error.message
    }
  }

  function listRow(key, glyph, title, line) {
    return h(
      'div',
      {
        class: 'row',
        'data-grants': key,
        'aria-current': key === chosen ? 'true' : null,
        onclick: () => {
          if (chosen !== key) {
            could.answer = null
            could.problem = null
          }
          chosen = key
          picked = true
          told = ''
          draw()
        },
      },
      h('span', { class: 'g t-idle', 'aria-hidden': 'true' }, glyph),
      h('button', { class: 'title', type: 'button' }, title),
      h('span', { class: 'line' }, line),
    )
  }

  function drawList() {
    const projects = data?.projects ?? []
    const channels = data?.channels ?? []
    fill(
      list,
      h(
        'div',
        { class: 'list-head' },
        h('h1', {}, 'Grants'),
        h('span', { class: 'sub' }, 'who may work where'),
      ),
      problem ? h('p', { class: 'said is-error', role: 'alert' }, problem) : null,
      data?.personal ? h('p', { class: 'note' }, data.personal) : null,
      data === null && problem === null
        ? h('p', { class: 'loading', role: 'status' }, 'Reading who may work where…')
        : null,
      h('div', { class: 'group' }, 'Projects', h('span', { class: 'n' }, String(projects.length))),
      data !== null && projects.length === 0
        ? h('p', { class: 'nothing' }, 'The owner’s Tade has no project, and no grant names one.')
        : null,
      ...projects.map((one) =>
        listRow(
          `project:${one.project}`,
          one.restricted ? '●' : '○',
          one.project,
          projectLine(one),
        ),
      ),
      h('div', { class: 'group' }, 'Channels', h('span', { class: 'n' }, String(channels.length))),
      ...channels.map((one) =>
        listRow(`channel:${one.channel}`, '#', one.channel, channelLine(one)),
      ),
      listRow(
        'new-channel',
        '+',
        'Narrow a channel',
        'Any channel with no entry starts work in any project its speaker may',
      ),
    )
  }

  const head = (title, ...rest) =>
    h(
      'div',
      { class: 'pane-head' },
      h(
        'button',
        { class: 'icon back', type: 'button', 'aria-label': 'Back', onclick: back },
        icon('back'),
      ),
      h('h2', {}, title),
      ...rest,
    )

  const toldLine = () => h('p', { class: 'said', role: 'status' }, told)

  /** One person's row on a project: who, their segment or why it is locked, and how they reach it. */
  function personRow(project, person) {
    const pressed = pressedOf(person, project)
    const control =
      person.locked !== null
        ? h('span', { class: 'lock' }, `by role · ${person.reaches ?? 'nothing'}`)
        : h(
            'div',
            {
              class: 'seg',
              role: 'group',
              'aria-label': `${calledOf(person)} on ${project.project}`,
            },
            ...['none', 'read', 'start'].map((level) =>
              h(
                'button',
                {
                  type: 'button',
                  'aria-pressed': String(pressed === level),
                  'data-level': level,
                  class: person.levels.includes(level) ? null : 'x-out',
                  disabled: !person.levels.includes(level) || data?.mode !== 'team',
                  onclick: () =>
                    pressed === level
                      ? undefined
                      : press(['grant', { project: project.project, user: person.id, level }]),
                },
                LEVEL_WORDS[level],
              ),
            ),
          )
    return h(
      'div',
      { class: 'who-row', 'data-user': person.id },
      h(
        'span',
        { class: 'who' },
        calledOf(person),
        // A nameless owner is called `owner` already, so the line under it says which id.
        h(
          'span',
          { class: 'sub' },
          person.name || person.role !== 'owner' ? person.role : person.id,
        ),
      ),
      control,
      h('span', { class: 'note' }, personNote(person, project)),
    )
  }

  /** Could … start here?: a person and a channel, the server's sentence, and the presses that fix it. */
  function couldCard(project) {
    const people = data?.people ?? []
    const who = h(
      'select',
      { 'aria-label': 'Who' },
      h('option', { value: '', selected: could.user === '' }, 'Somebody…'),
      ...people.map((one) =>
        h('option', { value: one.id, selected: one.id === could.user }, whoSaid(one)),
      ),
    )
    const where = h('input', {
      type: 'text',
      value: could.channel,
      placeholder: 'from anywhere, or a channel: slack:C0123',
      list: 'grant-channels',
      autocomplete: 'off',
      spellcheck: 'false',
      'aria-label': 'Begun in',
    })
    const known = h(
      'datalist',
      { id: 'grant-channels' },
      ...(data?.channels ?? []).map((one) => h('option', { value: one.channel })),
    )
    const form = h(
      'form',
      { class: 'could-ask' },
      who,
      h('span', { class: 'dim' }, 'from'),
      where,
      known,
      h('button', { class: 'quiet small', type: 'submit' }, 'Ask'),
    )
    form.addEventListener('submit', async (event) => {
      event.preventDefault()
      could.user = who.value
      could.channel = where.value.trim()
      await ask(project.project)
      draw()
    })
    const answer = could.answer
    return h(
      'div',
      { class: 'ask-card quiet could', 'data-could': project.project },
      h('div', { class: 'k' }, 'Could … start here?'),
      form,
      could.problem ? h('p', { class: 'said is-error', role: 'alert' }, could.problem) : null,
      answer
        ? h(
            'div',
            { class: 'checks' },
            h(
              'div',
              { 'data-ok': String(answer.refused === null) },
              h(
                'span',
                {
                  class: `m t-${answer.refused === null ? 'done' : 'fail'}`,
                  'aria-label': answer.refused === null ? 'it would start' : 'it would be refused',
                },
                answer.refused === null ? '✓' : '✗',
              ),
              h('span', { class: 'say' }, answer.said),
              h('span', { class: 'src' }, answer.by),
            ),
          )
        : null,
      answer && answer.fixes.length > 0
        ? h(
            'div',
            { class: 'acts' },
            h(
              'button',
              {
                type: 'button',
                class: 'primary',
                'data-fix': answer.fixes.map((one) => one.route).join(' '),
                onclick: () => press(...answer.fixes.map((one) => [one.route, one.body])),
              },
              answer.fixes.map((one) => one.press).join(', then '),
            ),
          )
        : null,
      answer?.unfixable ? h('div', { class: 'why' }, answer.unfixable) : null,
      answer?.then ? h('div', { class: 'why' }, answer.then) : null,
    )
  }

  function projectPane(project) {
    return [
      head(
        project.project,
        h('span', { class: 'pill proj' }, project.restricted ? 'restricted' : 'open'),
        project.changed
          ? h('span', { class: 'sub', 'data-since': '' }, `changed ${whenSaid(project.changed)}`)
          : null,
        h('span', { class: 'grow' }),
        project.restricted
          ? h(
              'button',
              {
                type: 'button',
                class: 'quiet small',
                'data-act': 'open',
                onclick: async () => {
                  const named = project.people.filter((one) => one.granted !== null)
                  const sure = await confirm({
                    title: `Open ${project.project} to everybody again?`,
                    from: 'Restricted',
                    to: 'Everybody, by their role',
                    note: 'its grants are forgotten',
                    bullets: [
                      named.length > 0
                        ? `Forgets who it named: ${named.map(calledOf).join(', ')}.`
                        : 'It names nobody now.',
                      'Every member may start work in it, and every viewer read it.',
                    ],
                    yes: 'Open it',
                    no: 'Keep it restricted',
                    tone: 'quiet',
                  })
                  if (sure) await press(['open', { project: project.project }])
                },
              },
              'Open it to everybody again',
            )
          : null,
      ),
      h(
        'div',
        { class: 'pane-body', 'data-project': project.project },
        toldLine(),
        h('p', { class: 'muted' }, project.said),
        h('div', { class: 'sec-h' }, 'Who may read or start here'),
        project.people.length === 0
          ? h('p', { class: 'nothing' }, 'Nobody uses this server but its owner.')
          : h(
              'div',
              { class: 'who-list' },
              ...project.people.map((one) => personRow(project, one)),
            ),
        h('div', { class: 'sec-h' }, 'Channels that may start work here'),
        project.channels.length === 0
          ? h(
              'p',
              { class: 'muted' },
              'No narrowed channel names it: work begun in a channel with no entry may go in, by whoever speaks there.',
            )
          : h(
              'div',
              { class: 'checks' },
              ...project.channels.map((channel) =>
                h(
                  'div',
                  {},
                  h('span', { class: 'm', 'aria-hidden': 'true' }, '#'),
                  h('span', {}, channel),
                  h(
                    'span',
                    {},
                    h(
                      'button',
                      {
                        type: 'button',
                        class: 'bare small',
                        onclick: () => {
                          chosen = `channel:${channel}`
                          told = ''
                          draw()
                        },
                      },
                      'Change',
                    ),
                  ),
                ),
              ),
            ),
        couldCard(project),
      ),
    ]
  }

  /** A channel's pane: the projects work begun there may go in, typed, or any its speaker may. */
  function channelPane(channel) {
    const fresh = channel === null
    const id = h('input', {
      type: 'text',
      value: '',
      placeholder: 'slack:C0123',
      autocomplete: 'off',
      spellcheck: 'false',
      'aria-label': 'The channel',
    })
    const projects = h('input', {
      type: 'text',
      value: fresh ? '' : channel.projects.join(', '),
      placeholder: (data?.projects ?? [])
        .slice(0, 3)
        .map((one) => one.project)
        .join(', '),
      autocomplete: 'off',
      spellcheck: 'false',
      'aria-label': 'Its projects',
    })
    const form = h(
      'form',
      { class: 'set' },
      fresh ? id : null,
      projects,
      h('button', { class: 'primary small', type: 'submit' }, 'Save'),
    )
    form.addEventListener('submit', async (event) => {
      event.preventDefault()
      const name = fresh ? id.value.trim() : channel.channel
      await press(['channel', { channel: name, projects: projectsTyped(projects.value) }])
      if (fresh && (data?.channels ?? []).some((one) => one.channel === name))
        chosen = `channel:${name}`
      draw()
    })
    return [
      head(fresh ? 'Narrow a channel' : channel.channel),
      h(
        'div',
        { class: 'pane-body', 'data-channel': fresh ? '' : channel.channel },
        toldLine(),
        h(
          'p',
          { class: 'muted' },
          'Work begun in a narrowed channel goes only into the projects it names, whoever speaks there. A channel with no entry starts work in any project its speaker may.',
        ),
        h(
          'div',
          { class: 'kv setting' },
          h('div', { class: 'name' }, h('span', {}, 'Projects work begun here may go in')),
          !fresh && channel.since
            ? h('p', { class: 'now', 'data-since': '' }, `Set ${sinceSaid(channel.since)}`)
            : null,
          h(
            'p',
            { class: 'reason' },
            fresh
              ? 'The channel as <integration>:<its place>, then its projects, separated by commas. None names no project.'
              : 'Separated by commas. None names no project, so nothing starts from here.',
          ),
          form,
        ),
        fresh
          ? null
          : h(
              'div',
              { class: 'acts' },
              h(
                'button',
                {
                  type: 'button',
                  class: 'quiet',
                  'data-act': 'any',
                  onclick: async () => {
                    await press(['channel', { channel: channel.channel, projects: null }])
                    chosen = 'new-channel'
                    draw()
                  },
                },
                'Any project its speaker may',
              ),
            ),
      ),
    ]
  }

  function drawPane() {
    const projects = data?.projects ?? []
    const channels = data?.channels ?? []
    if (chosen === null && projects.length > 0) chosen = `project:${projects[0].project}`
    const project = projects.find((one) => `project:${one.project}` === chosen) ?? null
    const channel = channels.find((one) => `channel:${one.channel}` === chosen) ?? null
    if (project === null && channel === null && chosen !== 'new-channel') {
      chosen = projects[0] ? `project:${projects[0].project}` : null
      picked = false
      fill(
        pane,
        projects[0]
          ? projectPane(projects[0])
          : [h('div', { class: 'pane-empty' }, 'Choose a project or a channel.')],
      )
      return
    }
    fill(
      pane,
      project !== null
        ? projectPane(project)
        : channelPane(chosen === 'new-channel' ? null : channel),
    )
  }

  function draw() {
    element.classList.toggle('picked', picked)
    drawList()
    drawPane()
  }

  return {
    open() {
      picked = false
      told = ''
      draw()
      void read()
      return element
    },
  }
}
