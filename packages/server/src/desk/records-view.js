// The server desk's Records (the Server spike's §3.4), drawn in Ledger: what
// `tade server audit | retention | export | erase` do, on one page for whoever
// manages the server — the audit newest first, filtered by kind, a page at a
// time, with the hash chain's state at the top; Keeping, the setting that says
// how long a finished task's words stay; Export & erase; and Who may read what,
// `knowledge-access.ts`'s rule for everybody using the server now.
//
// What is drawn is `GET /v1/records` and `/v1/records/chain`
// (`desk-records.ts`), put in words by `records.js`. **Every line is the
// server's**, and so is every refusal: who may be erased, why a press was
// refused. The server checks each press whatever the page offered.
//
// **Erasing cannot be undone**, so it gets the confirm sheet; Keeping and an
// export are presses of the session. The chain is walked once when the page is
// opened, and again when Read again is pressed — never on a clock of its own.

import {
  chainSaid,
  erasableOf,
  exportFile,
  KEEP_CHOICES,
  keepPressed,
  keepSaid,
  nobodySaid,
  personSaid,
  RECORD_KINDS,
  readsSaid,
  recordsPath,
  sweptSaid,
  whatSaid,
  whenSaid,
  whoSaid,
} from '/desk/records.js'

/** Put children in an element, leaving out what is not there. */
const fill = (element, ...children) =>
  element.replaceChildren(
    ...children.flat().filter((one) => one !== null && one !== undefined && one !== false),
  )

/** A press on Records, as the signed-in session: the server's answer, or why not. */
export async function pressRecords(authed, route, body) {
  const done = await authed.post(`/v1/records/${route}`, body)
  if (done.status !== 200) throw new Error(done.json?.why ?? `the server answered ${done.status}`)
  return done.json
}

/** A file handed to the browser to save, from text made here: Records' export, and You's own. */
export function save(name, text) {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }))
  const link = document.createElement('a')
  link.href = url
  link.download = name
  document.body.append(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
}

/**
 * The Records screen. `authed` is the desk's own HTTP routes with the session;
 * `confirm` is the desk's sheet for what cannot be undone.
 */
export function recordsScreen({ h, authed, confirm }) {
  let data = null
  let problem = null
  let kind = 'all'
  /** Every line read so far for this kind, newest first. */
  let lines = []
  let older = null
  let chain = null
  let told = ''
  let busy = false

  const chainAt = h('span', { class: 'pill quiet', role: 'status' }, 'Walking the chain…')
  const body = h('div', { class: 'pane-body' })
  const element = h(
    'div',
    { class: 'pane solo records' },
    h(
      'div',
      { class: 'pane-head' },
      h('h2', {}, 'Records'),
      chainAt,
      h('span', { class: 'grow' }),
      h(
        'button',
        {
          type: 'button',
          class: 'bare small',
          'data-act': 'again',
          onclick: () => {
            told = ''
            void walk()
            void read()
          },
        },
        'Read again',
      ),
    ),
    body,
  )

  /** The first page of the kind chosen, and Keeping and who may be written out with it. */
  async function read() {
    try {
      const got = await authed.read(recordsPath(kind, null))
      if (got.status !== 200) throw new Error(got.json?.why ?? 'The records could not be read.')
      data = got.json
      lines = data.lines
      older = data.older
      problem = null
    } catch (error) {
      problem = error.message
    }
    draw()
  }

  /** The next page back, put under what is shown. */
  async function more() {
    if (older === null || busy) return
    busy = true
    try {
      const got = await authed.read(recordsPath(kind, older))
      if (got.status !== 200) throw new Error(got.json?.why ?? 'The older lines could not be read.')
      lines = [...lines, ...got.json.lines]
      older = got.json.older
    } catch (error) {
      told = error.message
    }
    busy = false
    draw()
  }

  async function walk() {
    chain = null
    drawChain()
    try {
      const got = await authed.read('/v1/records/chain')
      chain =
        got.status === 200
          ? got.json
          : { why: got.json?.why ?? `the server answered ${got.status}` }
    } catch (error) {
      chain = { why: error.message }
    }
    drawChain()
  }

  function drawChain() {
    const said = chainSaid(chain)
    chainAt.className = `pill ${said ? said.tone : 'quiet'}`
    chainAt.textContent = said ? said.word : 'Walking the chain…'
    chainAt.title = said?.line ?? ''
  }

  async function press(route, payload, doing) {
    told = doing
    draw()
    try {
      const done = await pressRecords(authed, route, payload)
      told = done.told ?? done.said ?? 'Done.'
      return done
    } catch (error) {
      told = error.message
      return null
    } finally {
      await read()
    }
  }

  function chips() {
    return h(
      'div',
      { class: 'chips', role: 'group', 'aria-label': 'Which lines' },
      ...RECORD_KINDS.map(([id, word]) =>
        h(
          'button',
          {
            type: 'button',
            class: id === kind ? 'chip on' : 'chip',
            'aria-pressed': String(id === kind),
            'data-kind': id,
            onclick: () => {
              if (id === kind) return
              kind = id
              lines = []
              older = null
              data = data === null ? null : { ...data, lines: [] }
              void read()
            },
          },
          word,
        ),
      ),
    )
  }

  function auditTable(now) {
    if (data === null) return null
    if (lines.length === 0)
      return h(
        'p',
        { class: 'nothing' },
        kind === 'all' ? 'Nothing in the audit yet.' : 'No line of this kind.',
      )
    return h(
      'table',
      { class: 'audit' },
      h('thead', {}, h('tr', {}, h('th', {}, 'When'), h('th', {}, 'Who'), h('th', {}, 'What'))),
      h(
        'tbody',
        {},
        ...lines.map((line) =>
          h(
            'tr',
            { 'data-seq': line.seq, 'data-type': line.type },
            h('td', { class: 'when', title: line.ts }, whenSaid(line.ts, now)),
            h('td', { class: 'who' }, whoSaid(line)),
            h(
              'td',
              { class: line.refused ? 'act refused' : 'act' },
              whatSaid(line),
              line.task ? h('span', { class: 'mono task' }, ` ${line.task}`) : null,
            ),
          ),
        ),
      ),
    )
  }

  function keeping(now) {
    const keep = data.keeping
    const pressed = keepPressed(keep)
    const swept = sweptSaid(keep.swept, now)
    return [
      h('div', { class: 'sec-h' }, 'Keeping'),
      h(
        'div',
        { class: 'kv setting', 'data-keep': keep.days ?? '' },
        h(
          'div',
          { class: 'name' },
          h('span', {}, 'Conversations and transcripts'),
          h('code', {}, keep.path),
        ),
        h(
          'div',
          { class: 'row-split' },
          h('p', { class: 'now' }, keepSaid(keep)),
          h(
            'div',
            { class: 'seg', role: 'group', 'aria-label': 'Keep a finished task’s words for' },
            ...KEEP_CHOICES.map(([days, word]) =>
              h(
                'button',
                {
                  type: 'button',
                  'aria-pressed': String(pressed === days),
                  'data-days': days,
                  disabled: !keep.write,
                  onclick: () =>
                    pressed === days
                      ? undefined
                      : press('keep', { days }, `Keeping finished tasks’ words for ${days} days…`),
                },
                word,
              ),
            ),
          ),
        ),
        pressed === null && keep.days !== null
          ? h(
              'p',
              { class: 'reason' },
              `${keep.days} days, as config.yaml says; a press sets one of these.`,
            )
          : null,
        swept ? h('p', { class: 'reason' }, swept) : null,
        keep.problem ? h('p', { class: 'reason' }, keep.problem) : null,
      ),
    ]
  }

  function exportAndErase() {
    const people = data.people
    const pickExport = h(
      'select',
      { 'aria-label': 'Whose records' },
      ...people.map((one) => h('option', { value: one.id }, personSaid(one))),
    )
    const erasable = erasableOf(people)
    const pickErase =
      erasable.length > 0
        ? h(
            'select',
            { 'aria-label': 'Whom to erase' },
            ...erasable.map((one) => h('option', { value: one.id }, personSaid(one))),
          )
        : null
    return [
      h('div', { class: 'sec-h' }, 'Export & erase'),
      h(
        'div',
        { class: 'kv setting', 'data-export': '' },
        h('div', { class: 'name' }, h('span', {}, 'Export somebody’s')),
        h(
          'p',
          { class: 'reason' },
          'Everything that is theirs, as one file: their entry, every journal line by or about them, their own folder, and their tasks’ files.',
        ),
        h(
          'div',
          { class: 'set' },
          pickExport,
          h(
            'button',
            {
              type: 'button',
              class: 'quiet small',
              'data-act': 'export',
              onclick: async () => {
                const done = await press(
                  'export',
                  { user: pickExport.value },
                  'Writing their records out…',
                )
                if (done === null) return
                const file = exportFile(done, Date.now())
                save(file.name, file.text)
                told = `${file.name}: ${done.lines} journal lines and ${done.files} files.`
                draw()
              },
            },
            'Export',
          ),
        ),
      ),
      h(
        'div',
        { class: 'kv setting', 'data-erase': '' },
        h('div', { class: 'name' }, h('span', {}, 'Erase somebody')),
        h(
          'p',
          { class: 'reason' },
          'Only somebody already taken off · their words blanked, the chain kept.',
        ),
        h(
          'div',
          { class: 'set' },
          pickErase,
          h(
            'button',
            {
              type: 'button',
              class: 'danger small',
              'data-act': 'erase',
              disabled: pickErase === null,
              onclick: async () => {
                if (pickErase === null) return
                const who = erasable.find((one) => one.id === pickErase.value)
                const name = who?.name ?? pickErase.value
                const sure = await confirm({
                  title: `Erase ${name}?`,
                  from: personSaid(who ?? { id: pickErase.value, role: 'person', off: true }),
                  to: 'Erased',
                  note: 'this cannot be undone',
                  bullets: [
                    'Their words are blanked in the journal and in every task’s thread and conversation; the lines and every total stay.',
                    'Their own folder and their entry in people.yaml go, and their devices are signed out.',
                    'Every copy of the journal starts its streams again.',
                  ],
                  yes: `Erase ${name}`,
                  no: 'Keep their records',
                })
                if (sure) await press('erase', { user: pickErase.value }, `Erasing ${name}…`)
              },
            },
            pickErase === null ? nobodySaid(data) : 'Erase',
          ),
        ),
      ),
    ]
  }

  function whoReads() {
    const rows = data.reads ?? []
    return [
      h('div', { class: 'sec-h' }, 'Who may read what'),
      h(
        'p',
        { class: 'reason' },
        'What each person’s questions may be answered from. A repository is read as GitHub says their linked account may; somebody taken off reads nothing.',
      ),
      rows.length === 0
        ? h('p', { class: 'nothing' }, 'Nobody uses the server now.')
        : h(
            'table',
            { class: 'audit reads' },
            h(
              'thead',
              {},
              h(
                'tr',
                {},
                h('th', {}, 'Who'),
                h('th', {}, 'Projects'),
                h('th', {}, 'Repositories'),
                h('th', {}, 'Documents'),
              ),
            ),
            h(
              'tbody',
              {},
              ...rows.map((row) => {
                const said = readsSaid(row)
                return h(
                  'tr',
                  { 'data-user': row.id },
                  h(
                    'td',
                    { class: 'who' },
                    said.who,
                    h('span', { class: 'dim' }, ` · ${row.role}`),
                  ),
                  h(
                    'td',
                    { title: said.why ?? '' },
                    said.projects,
                    said.why ? h('div', { class: 'dim' }, said.why) : null,
                  ),
                  h('td', {}, said.repos),
                  h('td', {}, said.documents),
                )
              }),
            ),
          ),
    ]
  }

  function draw() {
    const now = Date.now()
    fill(
      body,
      told ? h('p', { class: 'said', role: 'status' }, told) : null,
      problem ? h('p', { class: 'said is-error', role: 'alert' }, problem) : null,
      data === null && problem === null
        ? h('p', { class: 'loading', role: 'status' }, 'Reading the records…')
        : null,
      h('div', { class: 'sec-h' }, 'Audit'),
      chips(),
      auditTable(now),
      older !== null
        ? h(
            'div',
            { class: 'acts' },
            h(
              'button',
              {
                type: 'button',
                class: 'quiet small',
                'data-act': 'older',
                onclick: () => void more(),
              },
              busy ? 'Reading…' : 'Older',
            ),
          )
        : null,
      data !== null ? keeping(now) : null,
      data !== null ? exportAndErase() : null,
      data !== null ? whoReads() : null,
    )
  }

  return {
    open() {
      told = ''
      void walk()
      void read()
      draw()
      return element
    },
  }
}
