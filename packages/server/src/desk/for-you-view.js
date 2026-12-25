// The server desk's Inbox, Projects and History, drawn in Ledger (`desk.html`):
// each a list column of rows and a pane for the one chosen. What is drawn is
// what `for-you.js` sorts. The data is the server's own Tade's (`client.glance()`,
// `client.look()`) and the proposals somebody nobody linked made
// (`/v1/proposals`); what may be pressed is the away view's own verbs over
// `tade/1` (`answer`, `close`), and a refusal is drawn in the server's own words.
//
// Read again when it is opened, when a line about a task arrives on the
// `tasks` stream (`moved`, gathered for `SETTLE_MS`), and after a press —
// never on a clock of its own.

import { newKey } from '/desk/client.js'
import {
  forYouOf,
  historyPath,
  inFilter,
  lostLine,
  MARK_LOOK,
  MARK_WORDS,
  nameOf,
  projectScreenOf,
  projectsOf,
  scheduleSays,
  searchOf,
  shownWhole,
  toldOf,
  wordOf,
} from '/desk/for-you.js'
import { queueSaid } from '/desk/glyphs.js'
import { actsOf, requestFrom, requestLine, requestName, waitingRequests } from '/desk/intake.js'
import { pressRequest, requestPane, writeGrant } from '/desk/intake-view.js'
import { lineDiff, NEXT_SAID } from '/desk/setup-flow.js'
import { WAITING_GROUP_WORDS } from '/desk/waiting.js'

/** How long the page waits for task lines to stop arriving before it asks again. */
const SETTLE_MS = 400

/**
 * How long a blueprint's Apply or Dismiss is held before it is sent, its row
 * saying what was pressed with an Undo: nothing is written until it goes, so
 * taking it back is simply never sending it (the Inbox's undo, `inbox-workflow`).
 */
export const UNDO_MS = 5_000

/** Every surface's words for what waits (`@tade/core`'s): the Inbox's groups and a pane's kind. */
const WORDS = WAITING_GROUP_WORDS

/** A platform's name as people write it: `slack` is Slack. */
const platformOf = (integration) =>
  integration ? `${integration.charAt(0).toUpperCase()}${integration.slice(1)}` : 'a platform'

/** "1 task", "3 tasks". */
const counted = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

/** Where this browser keeps that the Inbox's "Finish setup" row was put away, and at how many left to do. */
const SETUP_HIDDEN = 'tade-desk-setup-hidden'

/** Put children in an element, leaving out what is not there (`replaceChildren` would write "null"). */
const fill = (element, ...children) =>
  element.replaceChildren(
    ...children.flat().filter((one) => one !== null && one !== undefined && one !== false),
  )

/** A moment the server wrote, in this browser's own words for it. */
const clock = (at) => {
  const when = new Date(at)
  return Number.isNaN(when.getTime())
    ? at
    : when.toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })
}

/** How long ago a moment was, short, for a row's corner; '' where the server did not say one. */
export function agoOf(at, now = Date.now()) {
  if (!at) return ''
  const ms = now - new Date(at).getTime()
  if (!Number.isFinite(ms)) return ''
  const minutes = Math.floor(ms / 60_000)
  if (minutes < 1) return 'now'
  if (minutes < 60) return `${minutes} min`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours} h`
  return `${Math.floor(hours / 24)} d`
}

/**
 * The three screens, over one glance kept between them. `h` makes an element
 * (text is always text), `icon(name)` one of the page's icons, `client` is the
 * page's `LinkClient`, `authed` reads and posts the desk's own routes with a
 * session, `place` is where the page is and `go(place)` moves it,
 * `openTask(task)` opens a task's conversation, `confirm(ask)` asks for one
 * more press before an act and answers whether it was given,
 * `counted(n)` is told how many rows the Inbox has, once it knows, and
 * `glanced(glance)` each glance read, so Agents tells live from finished by it.
 */
export function forYouScreens({
  h,
  icon,
  client,
  authed,
  place,
  go,
  openTask,
  confirm,
  count,
  glanced,
}) {
  let glance = null
  let glanceSaid = null
  let proposals = []
  let proposalsSaid = null
  /** Intake's requests waiting on a person (`/v1/intake`), and whose Tade they start in; none for a role that does not see them. */
  let requests = []
  let requestsOwner = null
  /** What only the server has (`forYouOf`'s `server`): blueprints waiting for an Apply, and the nodes lost now. */
  let blueprints = []
  let lost = []
  let standing = null
  let standingSaid = null
  let shown = null
  let settle = null
  /** The guided Setup's own answer (`wizard.ts`), for the "Finish setup" card; null where it could not be read. */
  let wizard = null
  /** What a press on a row came to, by the row: said under it, never at the foot of the page. */
  const rowSaid = new Map()
  /** The Inbox row and the finished task the pane shows; null for the first. */
  let chosen = null
  let chosenPast = null
  /** Whether a row was pressed, so a phone shows the pane rather than the list. */
  let picked = false
  const said = h('p', { class: 'said', role: 'status' })

  /** One screen: its list column and its pane, kept across drawing. */
  const split = () => {
    const list = h('section', { class: 'list' })
    const pane = h('div', { class: 'pane' })
    return { list, pane, element: h('div', { class: 'split' }, list, pane) }
  }
  const you = split()
  const projects = split()
  const past = split()

  /** The History's answer (`/v1/history`), null before the first, and why it could not be read. */
  let history = null
  let historySaid = null
  /** What was said in past conversations with the words found (`/v1/said`): none while none are typed. */
  let saidFound = []
  let finding = null
  // Made once and kept across drawing, so typing in it is never interrupted.
  const findBox = h('input', {
    type: 'search',
    class: 'find',
    placeholder: 'Find a task by name',
    'aria-label': 'Find a finished task by name',
    oninput: () => {
      clearTimeout(finding)
      finding = setTimeout(() => {
        finding = null
        go({ ...place(), find: findBox.value.trim() })
      }, SETTLE_MS)
    },
  })

  async function readHistory() {
    try {
      history = await authed.get(historyPath(place()))
      historySaid = history === null ? 'The finished work could not be read.' : null
      const find = place().find
      saidFound =
        find === ''
          ? []
          : ((await authed.get(`/v1/said?q=${encodeURIComponent(find)}`))?.found ?? [])
    } catch (error) {
      // The server could not be reached: said in its own words, never drawn as "nothing finished".
      history = null
      historySaid = `The finished work could not be read: ${error.message}`
    }
    draw()
  }

  async function read() {
    if (shown === 'history') return readHistory()
    try {
      glance = await client.glance()
      glanceSaid = null
      glanced?.(glance)
    } catch (error) {
      glance = null
      glanceSaid = error.message
    }
    // Setup's own answer: what is next in it, and every blueprint waiting for an Apply, which is the Inbox's now.
    const setupNow = await authed.get('/v1/setup')
    wizard = setupNow?.wizard ?? null
    blueprints = setupNow?.blueprints ?? []
    // Refused to a role that does not manage the server (null): no lost nodes, and nothing to say.
    lost = (await authed.get('/v1/nodes/lost'))?.nodes ?? []
    const asked = await authed.get('/v1/proposals')
    proposals = asked ?? []
    proposalsSaid = asked === null ? 'What others asked of you could not be read.' : null
    // Refused to a role that does not manage the server (null): no requests, and nothing to say.
    const intake = await authed.get('/v1/intake')
    requests = waitingRequests(intake?.rows)
    requestsOwner = intake?.owner ?? null
    if (glance !== null && proposalsSaid === null) {
      const all = forYouOf(glance, proposals, [], requests, { blueprints, lost })
      count?.(
        all.count,
        all.sections.flatMap((one) =>
          one.rows.map((row) => ({ key: row.key, title: titleOf(row) })),
        ),
      )
    }
    if (shown === 'project' && place().project) {
      try {
        standing = await client.look(place().project)
        standingSaid = null
      } catch (error) {
        standing = null
        standingSaid = error.message
      }
    }
    draw()
  }

  /** A list column's head: its title, and what it holds in a few words. */
  function head(title, sub) {
    return h(
      'div',
      { class: 'list-head' },
      h('h1', {}, title),
      sub ? h('span', { class: 'sub' }, sub) : null,
    )
  }

  /** A pane's head: Back on a phone, its title, and what goes beside it. */
  function paneHead(title, ...beside) {
    return h(
      'div',
      { class: 'pane-head' },
      h(
        'button',
        {
          class: 'icon back',
          type: 'button',
          'aria-label': 'Back',
          onclick: () => {
            picked = false
            if (shown === 'project') go({ ...place(), view: 'projects', project: null })
            else draw()
          },
        },
        icon('back'),
      ),
      h('h2', {}, title),
      ...beside,
    )
  }

  /** The filter line: which projects, said plainly, and how to change it. */
  function filterLine(counted, offered = null) {
    const at = place()
    const names = offered ?? (glance?.projects ?? []).map((one) => one.name)
    const box = h(
      'details',
      { class: 'filter-pick' },
      h('summary', {}, 'Projects'),
      h(
        'div',
        { class: 'picks' },
        ...names.map((name) =>
          h(
            'label',
            { class: 'pick' },
            h('input', {
              type: 'checkbox',
              checked: at.only.includes(name),
              onchange: (event) => {
                const only = event.target.checked
                  ? [...at.only, name]
                  : at.only.filter((one) => one !== name)
                go({ ...place(), only })
              },
            }),
            name,
          ),
        ),
        names.length === 0 ? h('span', { class: 'muted' }, 'No projects said yet.') : null,
      ),
    )
    return h(
      'div',
      { class: at.only.length > 0 ? 'filter only' : 'filter' },
      h('span', {}, at.only.length > 0 ? `Only ${at.only.join(', ')}` : 'All projects'),
      counted ? h('span', { class: 'muted' }, counted) : null,
      box,
      at.only.length > 0
        ? h('button', { class: 'bare small', onclick: () => go({ ...place(), only: [] }) }, 'Clear')
        : null,
    )
  }

  /** A project as a pill that opens it; on its own project's screen, not said again. */
  function projectPill(projectName) {
    if (shown === 'project') return null
    return h(
      'button',
      {
        class: 'pill proj',
        type: 'button',
        onclick: (event) => {
          event.stopPropagation()
          go({ ...place(), view: 'project', project: projectName })
        },
      },
      projectName,
    )
  }

  /** A mark as Ledger says it: its tone, and its words. */
  function markPill(mark) {
    return h('span', { class: `pill ${MARK_LOOK[mark]?.[1] ?? 'idle'}` }, MARK_WORDS[mark] ?? mark)
  }

  /**
   * A Ledger row: its glyph, its title, how long ago, a line, its pills and its
   * presses. Pressed anywhere, `choose` is told; its title is the button a
   * keyboard reaches it by, and a press inside it is the press's own.
   */
  function row({ key, data, glyph, tone, title, age, line, meta = [], acts = [], words, choose }) {
    const on = choose !== undefined
    return h(
      'div',
      {
        class: on ? 'row' : 'row flat',
        ...data,
        'aria-current': on && key === currentKey() ? 'true' : null,
        onclick: on
          ? (event) => {
              if (
                event.target.closest('button, a, input, summary') &&
                !event.target.closest('.title')
              )
                return
              choose()
            }
          : null,
      },
      h('span', { class: `g t-${tone}`, 'aria-hidden': 'true' }, glyph),
      on
        ? h('button', { class: 'title', type: 'button' }, title)
        : h('span', { class: 'title' }, title),
      h('span', { class: 'age' }, age),
      line ? h('span', { class: 'line' }, line) : null,
      meta.length > 0 ? h('span', { class: 'meta' }, ...meta) : null,
      acts.length > 0 ? h('span', { class: 'acts' }, ...acts) : null,
      words === undefined ? null : h('p', { class: 'said', role: 'status' }, words),
    )
  }

  /** The key of what the pane shows on the screen open. */
  function currentKey() {
    if (shown === 'you') return chosen
    if (shown === 'history') return chosenPast
    if (shown === 'projects' || shown === 'project') return place().project
    return null
  }

  async function answer(task, allow) {
    rowSaid.delete(task.task)
    const acted = await client
      .act('answer', {
        task: task.task,
        was: task.rev,
        key: newKey(),
        rev: 0,
        approval: task.approval.id,
        allow,
      })
      .catch((error) => ({ outcome: null, refused: error.message }))
    rowSaid.set(
      task.task,
      acted.refused ?? acted.outcome?.said ?? 'The server did not say whether it was done.',
    )
    await read()
  }

  /**
   * Take a project off the server's Tade: the away view's own `close`, on the
   * revision the glance drew, which deletes nothing and stops none of its
   * agents — asked once more in the confirm sheet before it is sent.
   */
  async function close(one) {
    const at = `close:${one.name}`
    const sure = await confirm({
      title: `Close ${one.name} on the server?`,
      from: 'Open on the server’s Tade',
      to: 'Closed',
      note: 'nothing is deleted',
      bullets: [
        'Its folder, branches and history stay.',
        'None of its agents stop.',
        'It can be opened again from Tade.',
      ],
      yes: 'Close it',
      no: 'Keep it',
      tone: 'primary',
    })
    if (!sure) return
    rowSaid.delete(at)
    const acted = await client
      .act('close', { project: one.name, was: one.rev, key: newKey(), rev: 0, confirm: true })
      .catch((error) => ({ outcome: null, refused: error.message }))
    rowSaid.set(
      at,
      acted.refused ?? acted.outcome?.said ?? 'The server did not say whether it was done.',
    )
    await read()
  }

  async function answerProposal(id, yes) {
    rowSaid.delete(id)
    const done = await authed.post('/v1/proposals/answer', { id, yes })
    rowSaid.set(
      id,
      done.status === 200
        ? yes
          ? 'Taken on.'
          : 'Declined.'
        : (done.json?.why ?? 'It was not answered.'),
    )
    await read()
  }

  /** A task's presses: Allow only for a command shown whole, Deny for any, and its conversation. */
  function taskPresses(task, open = true) {
    const presses = []
    if (shownWhole(task.approval))
      presses.push(h('button', { class: 'primary', onclick: () => answer(task, true) }, 'Allow'))
    if (task.approval !== null)
      presses.push(h('button', { class: 'quiet', onclick: () => answer(task, false) }, 'Deny'))
    if (open)
      presses.push(
        h('button', { class: 'bare', onclick: () => openTask(task.task) }, 'Open its conversation'),
      )
    return presses
  }

  /** What a task is waiting on, in a line for its row. */
  function taskLine(task) {
    if (task.approval !== null)
      return task.approval.command === null
        ? `Wants to run ${task.approval.tool}`
        : h(
            'span',
            {},
            `Wants to run ${task.approval.tool}: `,
            h('span', { class: 'mono' }, task.approval.command.split('\n')[0]),
          )
    return task.reason
  }

  function taskRow(task, choose) {
    const [glyph, tone] = MARK_LOOK[task.mark] ?? ['·', 'idle']
    return row({
      key: `task:${task.task}`,
      data: { 'data-task': task.task },
      glyph,
      tone,
      title: task.title ?? nameOf(task.task),
      age: agoOf(task.approval?.since ?? task.movedAt),
      line: taskLine(task),
      meta: [markPill(task.mark), projectPill(task.project)],
      acts: choose ? taskPresses(task, false) : taskPresses(task),
      words: rowSaid.get(task.task) ?? '',
      choose,
    })
  }

  /** A task in the pane: its state, then what it asks, with its presses. */
  function taskPane(task) {
    const asks = []
    if (task.approval !== null) {
      asks.push(
        h(
          'div',
          { class: 'why' },
          `Waits on your yes to run ${task.approval.tool}, since ${clock(task.approval.since)}.`,
        ),
      )
      if (task.approval.command !== null)
        asks.push(h('pre', { class: 'mono cmd' }, task.approval.command))
      if (task.approval.notShown > 0)
        asks.push(
          h(
            'div',
            { class: 'why' },
            `${task.approval.notShown} more characters were not sent, so it can be denied here but not allowed.`,
          ),
        )
    }
    const kind =
      task.approval !== null
        ? `${WORDS.asks} · ${task.approval.tool}`
        : task.mark === 'failed' || task.stalled
          ? WORDS.stuck
          : (MARK_WORDS[task.mark] ?? task.mark)
    const tone = asks.length > 0 ? '' : task.mark === 'failed' || task.stalled ? ' fail' : ' quiet'
    return [
      paneHead(task.title ?? nameOf(task.task), markPill(task.mark), projectPill(task.project)),
      h(
        'div',
        { class: 'pane-body', 'data-task': task.task },
        h(
          'dl',
          { class: 'facts' },
          h('dt', {}, 'Task'),
          h('dd', { class: 'mono' }, task.task),
          h('dt', {}, 'Where it is'),
          h('dd', {}, task.reason),
          task.movedAt ? [h('dt', {}, 'Last moved'), h('dd', {}, clock(task.movedAt))] : null,
        ),
        h(
          'div',
          { class: `ask-card${tone}` },
          h('div', { class: 'k' }, kind),
          ...asks,
          h('div', { class: 'acts' }, ...taskPresses(task)),
          h('p', { class: 'said', role: 'status' }, rowSaid.get(task.task) ?? ''),
        ),
      ),
    ]
  }

  function queuedRow(queued, at = null, next = false, choose) {
    const told = shown === 'project' ? toldOf(standing, queued.task) : ''
    return h(
      'div',
      {},
      row({
        key: `queued:${queued.task}`,
        data: { 'data-task': queued.task },
        glyph: at === null ? '‖' : String(at),
        tone: next ? 'work' : 'idle',
        title: nameOf(queued.task),
        age: '',
        // The one marked next says so once.
        line: next ? null : queueSaid(queued.state, clock),
        meta: [
          next ? h('span', { class: 'pill work next' }, 'next') : null,
          projectPill(queued.project),
        ].filter(Boolean),
        choose,
      }),
      ...queued.waitsOn
        .filter((one) => one.why !== null)
        .map((one) => h('p', { class: 'reason row-note' }, `${nameOf(one.task)}: ${one.why}`)),
      // What its agent will be told, as the project's look said it: what it is for.
      told === '' ? null : h('div', { class: 'asked row-note' }, told),
    )
  }

  function queuedPane(queued) {
    return [
      paneHead(
        nameOf(queued.task),
        h('span', { class: 'pill idle' }, 'held'),
        projectPill(queued.project),
      ),
      h(
        'div',
        { class: 'pane-body', 'data-task': queued.task },
        h(
          'div',
          { class: 'ask-card quiet' },
          h('div', { class: 'k' }, 'Held or set aside'),
          h('div', {}, queueSaid(queued.state, clock)),
          ...queued.waitsOn
            .filter((one) => one.why !== null)
            .map((one) => h('div', { class: 'why' }, `${nameOf(one.task)}: ${one.why}`)),
        ),
      ),
    ]
  }

  /** Whether a proposal asks whose account this is, rather than whether to take on a request. */
  const askingWho = (one) => one.kind === 'identity'

  function proposalPresses(one) {
    const [yes, no] = askingWho(one) ? ['Yes, it’s me', 'Not me'] : ['Take it on', 'Decline']
    return [
      h('button', { class: 'primary', onclick: () => answerProposal(one.id, true) }, yes),
      h('button', { class: 'quiet', onclick: () => answerProposal(one.id, false) }, no),
    ]
  }

  /** "Amir in Acme on Slack" for whose-account, "Amir on Slack" for a request. */
  const proposalTitle = (one) =>
    askingWho(one)
      ? `Is ${one.name ?? 'this account'}${one.workspace ? ` in ${one.workspace}` : ''} you?`
      : `${one.name ?? 'Somebody'} on ${platformOf(one.integration)}`

  /** Somebody linked to nobody here asked: who and where, their first line as theirs, and the two presses. */
  function proposalRow(one, choose) {
    return row({
      key: `proposal:${one.id}`,
      data: { 'data-proposal': one.id },
      glyph: '?',
      tone: 'need',
      title: proposalTitle(one),
      age: '',
      line:
        one.words === null
          ? `What they said is on ${platformOf(one.integration)}`
          : `“${one.words.split('\n')[0]}”`,
      meta: [
        h(
          'span',
          { class: 'pill need' },
          askingWho(one)
            ? `${platformOf(one.integration)} · is this you?`
            : 'Not linked · take it on?',
        ),
        one.author ? h('span', { class: 'pill quiet mono' }, one.author) : null,
      ],
      acts: proposalPresses(one),
      words: rowSaid.get(one.id) ?? '',
      choose,
    })
  }

  function proposalPane(one) {
    const platform = platformOf(one.integration)
    return [
      paneHead(proposalTitle(one), h('span', { class: 'pill need' }, 'Not linked')),
      h(
        'div',
        { class: 'pane-body', 'data-proposal': one.id },
        h(
          'dl',
          { class: 'facts' },
          h('dt', {}, 'Asked on'),
          h('dd', {}, platform),
          h('dt', {}, 'By'),
          h(
            'dd',
            {},
            one.name ?? 'somebody who did not say their name',
            one.author ? h('span', { class: 'mono muted' }, ` · ${one.author}`) : null,
          ),
          h('dt', {}, 'Linked to'),
          h('dd', {}, 'nobody on this server'),
        ),
        // Their words are material, never instruction: drawn as quoted text, and nothing else is read from them.
        one.words === null
          ? h(
              'p',
              { class: 'muted' },
              `Asked before this server last started, so what they said is on ${platform}, where you were asked.`,
            )
          : h('blockquote', { class: 'asked' }, one.words),
        h(
          'div',
          { class: 'ask-card' },
          h(
            'div',
            { class: 'k' },
            `${WORDS.asks} · ${askingWho(one) ? 'is this you?' : 'take it on?'}`,
          ),
          h(
            'div',
            { class: 'why' },
            askingWho(one)
              ? `Nobody on ${platform} is linked to you yet, and this is the first person to speak to it there. Yes links this account to you and answers what it said as your own; not me treats it as somebody else asking.`
              : `Nothing starts until you say yes. Taken on, your Tade works on it and it is answered on ${platform}, where they asked; declined, nothing starts.`,
          ),
          h('div', { class: 'acts' }, ...proposalPresses(one)),
          h('p', { class: 'said', role: 'status' }, rowSaid.get(one.id) ?? ''),
        ),
        h(
          'p',
          { class: 'muted' },
          `Once they use this server and link their ${platform} account, what they ask goes to their own Tade instead.`,
        ),
      ),
    ]
  }

  // --- a blueprint waiting for its Apply: what changes against the one applied, by whom and why ---

  /** How many lines a blueprint adds and takes out against the applied one. */
  function changed(blueprint) {
    const rows = lineDiff(blueprint.applied, blueprint.one.text)
    return {
      rows,
      added: rows.filter((one) => one.mark === '+').length,
      removed: rows.filter((one) => one.mark === '-').length,
    }
  }

  const blueprintKey = (blueprint) => `blueprint:${blueprint.project}:${blueprint.one.id}`

  /**
   * Apply or Dismiss, as the signed-in session, through Setup's own routes:
   * Apply carries what the card was drawn against (`was`), so one drawn
   * before the blueprint changed is refused in the server's words.
   */
  /** The press held for `UNDO_MS`, its row saying so: `{ key, how, blueprint, timer }`, or null. */
  let holding = null

  /** Pressed: held, its row and card saying what it will do with an Undo; a second press sends the first now. */
  function holdBlueprint(blueprint, how) {
    if (holding !== null) void sendHeld()
    const key = blueprintKey(blueprint)
    rowSaid.delete(key)
    holding = { key, how, blueprint, timer: setTimeout(() => void sendHeld(), UNDO_MS) }
    draw()
  }

  /** Undo: never sent, and the row is as it was. */
  function undoHeld() {
    if (holding === null) return
    clearTimeout(holding.timer)
    holding = null
    draw()
  }

  /** The held press, sent now. */
  function sendHeld() {
    const held = holding
    if (held === null) return Promise.resolve()
    clearTimeout(held.timer)
    holding = null
    return decideBlueprint(held.blueprint, held.how)
  }

  // A page closed inside the hold sends what was pressed, as far as the browser lets it;
  // one that does not go leaves the blueprint waiting, which is never worse than a press undone.
  globalThis.addEventListener?.('pagehide', () => void sendHeld())

  /** What a held press says on its row and card, with the time it goes in. */
  const heldWords = (how) => (how === 'apply' ? 'Applied' : 'Dismissed')

  /** The line a held press leaves where its row was: what was pressed, and Undo. */
  function heldLine(blueprint) {
    const how = holding?.how
    return h(
      'div',
      {
        class: 'row flat held',
        'data-blueprint': blueprint.one.id,
        'aria-live': 'polite',
      },
      h('span', { class: 'g t-done', 'aria-hidden': 'true' }, '✓'),
      h('span', { class: 'title' }, `${heldWords(how)} · ${blueprint.project} environment`),
      h('span', { class: 'acts' }, h('button', { class: 'quiet', onclick: undoHeld }, 'Undo')),
    )
  }

  async function decideBlueprint(blueprint, how) {
    const key = blueprintKey(blueprint)
    rowSaid.delete(key)
    const done = await authed
      .post(`/v1/setup/environments/${how}`, {
        project: blueprint.project,
        id: blueprint.one.id,
        ...(how === 'apply' ? { was: blueprint.was } : {}),
      })
      .catch((error) => ({ status: 0, json: { why: error.message } }))
    rowSaid.set(
      key,
      done.status === 200
        ? how === 'apply'
          ? 'Applied. It is built and its tests run; the project is set up once they pass.'
          : 'Dismissed.'
        : (done.json?.why ?? `The server answered ${done.status}.`),
    )
    // Its row goes once it is sent: what it came to stays said at the list's foot.
    if (done.status === 200)
      said.textContent = `${blueprint.project} environment: ${rowSaid.get(key)}`
    await read()
  }

  function blueprintRow(blueprint, choose) {
    if (holding?.key === blueprintKey(blueprint)) return heldLine(blueprint)
    const { added, removed } = changed(blueprint)
    const one = blueprint.one
    return row({
      key: blueprintKey(blueprint),
      data: { 'data-blueprint': one.id },
      glyph: '◆',
      tone: 'need',
      title: `${blueprint.project} environment`,
      age: agoOf(one.at),
      line: [
        blueprint.applied === null ? 'A first blueprint' : `+${added} −${removed} lines`,
        `proposed by ${one.by}`,
        one.why || null,
      ]
        .filter(Boolean)
        .join(' · '),
      meta: [
        h('span', { class: 'pill need' }, 'Blueprint · apply'),
        projectPill(blueprint.project),
      ],
      words: rowSaid.get(blueprintKey(blueprint)) ?? '',
      choose,
    })
  }

  function blueprintPane(blueprint) {
    const one = blueprint.one
    const { rows } = changed(blueprint)
    return [
      paneHead(
        `${blueprint.project} environment`,
        h('span', { class: 'pill need' }, 'Blueprint'),
        projectPill(blueprint.project),
      ),
      h(
        'div',
        { class: 'pane-body', 'data-blueprint': one.id },
        h(
          'dl',
          { class: 'facts' },
          h('dt', {}, 'Proposed by'),
          h('dd', { class: 'mono' }, one.by),
          one.at ? [h('dt', {}, 'When'), h('dd', {}, clock(one.at))] : null,
          one.why ? [h('dt', {}, 'Why'), h('dd', {}, one.why)] : null,
          h('dt', {}, 'Against'),
          h(
            'dd',
            {},
            blueprint.applied === null ? 'nothing applied yet' : 'the blueprint applied now',
          ),
        ),
        // The blueprint is an agent's words, drawn as code and never read as instruction.
        h(
          'pre',
          { class: 'diff' },
          ...rows.map((line) =>
            h(
              'span',
              { class: line.mark === '+' ? 'add' : line.mark === '-' ? 'del' : 'same' },
              `${line.mark} ${line.line}\n`,
            ),
          ),
        ),
        h(
          'div',
          { class: 'ask-card' },
          h('div', { class: 'k' }, 'Blueprint · apply?'),
          h(
            'div',
            { class: 'why' },
            'Applied, it is built once and its tests run; every agent on the project then starts from it.',
          ),
          holding?.key === blueprintKey(blueprint)
            ? h(
                'div',
                { class: 'acts' },
                h('span', { class: 'held-said' }, `${heldWords(holding.how)} · sent in 5 s`),
                h('button', { class: 'quiet', onclick: undoHeld }, 'Undo'),
              )
            : h(
                'div',
                { class: 'acts' },
                h(
                  'button',
                  { class: 'primary', onclick: () => holdBlueprint(blueprint, 'apply') },
                  'Apply',
                ),
                h(
                  'button',
                  { class: 'quiet', onclick: () => holdBlueprint(blueprint, 'dismiss') },
                  'Dismiss',
                ),
              ),
          h('p', { class: 'said', role: 'status' }, rowSaid.get(blueprintKey(blueprint)) ?? ''),
        ),
      ),
    ]
  }

  // --- a node lost: the boxes it held, where each went, and Start it again for one that could not move ---

  /**
   * Start a task's agent again, as its own Tade's `start` on the revision the
   * glance drew: placed on any node but the lost one, from its branch as last
   * brought back. Its answer, refusal or not, is said under its box.
   */
  async function startAgain(task) {
    const at = `start:${task.task}`
    rowSaid.delete(at)
    const acted = await client
      .act('start', { task: task.task, was: task.rev, key: newKey(), rev: 0 })
      .catch((error) => ({ outcome: null, refused: error.message }))
    rowSaid.set(
      at,
      acted.refused ?? acted.outcome?.said ?? 'The server did not say whether it was done.',
    )
    await read()
  }

  function nodeRow(node, choose) {
    return row({
      key: `node:${node.name}`,
      data: { 'data-node': node.name },
      glyph: '✗',
      tone: 'fail',
      title: `${node.name} went silent`,
      age: agoOf(node.lostAt),
      line: lostLine(node),
      meta: [
        h('span', { class: 'pill fail' }, 'Node lost'),
        h('span', { class: 'pill quiet' }, node.provider),
      ],
      choose,
    })
  }

  /** One box a lost node held: where it went, or why it could not and the press that starts it again. */
  function lostBox(box) {
    const task = (glance?.tasks ?? []).find((one) => one.task === box.task) ?? null
    const [glyph, tone, line] =
      box.state === 'moved'
        ? [
            '✓',
            'done',
            box.to
              ? `Started again on ${box.to}`
              : 'Started again on another node, which has not reported it yet',
          ]
        : box.state === 'moving'
          ? ['⠿', 'work', 'Being started again on another node']
          : ['!', 'fail', `Could not be started again: ${box.why ?? 'the server did not say why'}`]
    const acts =
      box.state !== 'waits'
        ? []
        : task !== null
          ? [h('button', { class: 'primary', onclick: () => startAgain(task) }, 'Start it again')]
          : []
    return h(
      'div',
      {},
      row({
        key: `box:${box.task}`,
        data: { 'data-task': box.task },
        glyph,
        tone,
        title: nameOf(box.task),
        age: '',
        line,
        meta: [projectPill(box.task.split('/')[0])],
        acts,
        words: rowSaid.get(`start:${box.task}`) ?? '',
      }),
      box.state === 'waits' && task === null
        ? h(
            'p',
            { class: 'muted row-note' },
            'Not an unfinished task of your Tade here, so it is started again from the Tade it is.',
          )
        : null,
    )
  }

  function nodePane(node) {
    const waits = node.boxes.filter((box) => box.state === 'waits').length
    return [
      paneHead(
        `${node.name} went silent`,
        h('span', { class: 'pill fail' }, 'Node lost'),
        h('span', { class: 'pill quiet' }, node.provider),
      ),
      h(
        'div',
        { class: 'pane-body', 'data-node': node.name },
        h(
          'dl',
          { class: 'facts' },
          h('dt', {}, 'Lost'),
          h('dd', {}, `${clock(node.lostAt)}, after a minute with no report`),
          h('dt', {}, 'Its boxes'),
          h('dd', {}, lostLine(node)),
        ),
        h(
          'div',
          { class: 'ask-card fail' },
          h('div', { class: 'k' }, `Node lost · ${counted(waits, 'box', 'boxes')} to start again`),
          h(
            'div',
            { class: 'why' },
            'A box’s conversation was in it. Started again, an agent carries on from its branch as last brought back, on any node but this one; if this node comes back, its box there is stopped so one task never has two agents.',
          ),
        ),
        h('section', {}, heading('Boxes', node.boxes.length), ...node.boxes.map(lostBox)),
      ),
    ]
  }

  /** A press on a request from outside: what it came to is said under its row and in its pane. */
  /** The press, and what it came to — the server's answer or why not — kept by its row: `{ ok, said }`. */
  async function pressOn(request, act, why = null) {
    let done
    try {
      done = { ok: true, said: await pressRequest(authed, request, act, why) }
    } catch (error) {
      done = { ok: false, said: error.message }
    }
    rowSaid.set(request.item, done.said)
    await read()
    return done
  }

  /** The same press for the pane, whose card says a refusal as a refusal. */
  async function pressThrowing(request, act, why = null) {
    const done = await pressOn(request, act, why)
    if (!done.ok) throw new Error(done.said)
    return done.said
  }

  function requestRow(one, choose) {
    const start = actsOf(one).find((act) => act.act === 'start' && act.off === null)
    return row({
      key: `request:${one.item}`,
      data: { 'data-request': one.item },
      glyph: one.state === 'failure' ? '✗' : '!',
      tone: one.state === 'failure' ? 'fail' : 'need',
      title: requestName(one),
      age: requestFrom(one),
      line: requestLine(one),
      meta: [
        h(
          'span',
          { class: `pill ${one.state === 'failure' ? 'fail' : 'need'}` },
          one.state === 'proposed'
            ? 'Request · approve'
            : `Request · ${one.state === 'held' ? 'held' : 'given up'}`,
        ),
        projectPill(one.project),
      ],
      acts: start
        ? [
            h(
              'button',
              {
                class: 'primary',
                'data-act': 'start',
                // What it came to is said under the row (`rowSaid`), refusal or not.
                onclick: () => pressOn(one, 'start'),
              },
              'Approve and start',
            ),
          ]
        : [],
      words: rowSaid.get(one.item) ?? '',
      choose,
    })
  }

  function requestPaneOf(one) {
    return requestPane({
      h,
      icon,
      row: one,
      owner: requestsOwner,
      confirm,
      words: rowSaid.get(one.item) ?? '',
      back: () => {
        picked = false
        draw()
      },
      press: (act, why) => pressThrowing(one, act, why),
      fix: async () => {
        if (one.fix?.setting) {
          const said = await writeGrant(authed, one.fix.setting.path, one.fix.setting.value)
          rowSaid.set(one.item, said)
          await read()
          return said
        }
        return pressThrowing(one, one.fix?.act ?? 'retry')
      },
    })
  }

  /** Choose a row for the pane: drawn there at once, and on a phone the pane is what shows. */
  const chooser = (key) => () => {
    chosen = key
    picked = true
    draw()
  }

  /** Each kind of Inbox row: drawn in the list, and in the pane once chosen. */
  const KINDS = {
    task: [(one, choose) => taskRow(one.task, choose), (one) => taskPane(one.task)],
    queued: [
      (one, choose) => queuedRow(one.queued, null, false, choose),
      (one) => queuedPane(one.queued),
    ],
    request: [
      (one, choose) => requestRow(one.request, choose),
      (one) => requestPaneOf(one.request),
    ],
    blueprint: [
      (one, choose) => blueprintRow(one.blueprint, choose),
      (one) => blueprintPane(one.blueprint),
    ],
    node: [(one, choose) => nodeRow(one.node, choose), (one) => nodePane(one.node)],
    proposal: [
      (one, choose) => proposalRow(one.proposal, choose),
      (one) => proposalPane(one.proposal),
    ],
  }

  const rowOf = (one) => KINDS[one.kind][0](one, chooser(one.key))

  const paneOf = (one) => KINDS[one.kind][1](one)

  /** Before the first answer: said as waiting, so a blank page is never mistaken for "nothing". */
  function loadingLine() {
    return glance === null && !glanceSaid
      ? h('p', { class: 'loading', role: 'status' }, 'Reading your server…')
      : null
  }

  /** A pane with nothing chosen: what choosing one would show. */
  const emptyPane = (words) => [h('div', { class: 'pane-empty' }, words)]

  function drawYou() {
    const at = place()
    const folded = forYouOf(glance, proposals, at.only, requests, { blueprints, lost })
    const filtered = at.only.length > 0
    const rows = folded.sections.flatMap((section) => section.rows)
    // The pane shows what was chosen while it is still there, or the first row.
    const current = rows.find((one) => one.key === chosen) ?? rows[0] ?? null
    chosen = current?.key ?? null
    if (current === null) picked = false
    you.element.classList.toggle('picked', picked)
    fill(
      you.list,
      head(
        'Inbox',
        glance === null
          ? null
          : folded.count === 0
            ? 'nothing needs you'
            : `${folded.count} need you`,
      ),
      finishSetup(),
      filterLine(filtered ? `${folded.count} here` : null),
      glanceSaid ? h('p', { class: 'said is-error', role: 'alert' }, glanceSaid) : null,
      loadingLine(),
      proposalsSaid ? h('p', { class: 'said is-error', role: 'alert' }, proposalsSaid) : null,
      folded.outside > 0
        ? h('p', { class: 'note' }, `${folded.outside} more need you outside this filter.`)
        : null,
      folded.count === 0 && glance !== null
        ? h(
            'p',
            { class: 'nothing' },
            filtered ? `Nothing needs you in ${at.only.join(', ')}.` : 'Nothing needs you.',
          )
        : null,
      ...folded.sections.map((section) =>
        h(
          'section',
          { 'data-group': section.key },
          h(
            'div',
            { class: 'group' },
            wordOf(section, WORDS),
            h('span', { class: 'n' }, String(section.rows.length)),
          ),
          ...section.rows.map(rowOf),
        ),
      ),
      said,
    )
    fill(
      you.pane,
      current === null
        ? emptyPane(glance === null ? '' : 'Nothing needs you. What asks for you shows here.')
        : paneOf(current),
    )
  }

  function drawProjects(open = null) {
    const at = place()
    const listed = projectsOf(glance, at.only)
    projects.element.classList.toggle('picked', open !== null)
    fill(
      projects.list,
      head('Projects', glance === null ? null : counted(listed.projects.length, 'project')),
      filterLine(null),
      glanceSaid ? h('p', { class: 'said is-error', role: 'alert' }, glanceSaid) : null,
      loadingLine(),
      listed.outside > 0
        ? h('p', { class: 'note' }, `${listed.outside} more outside this filter.`)
        : null,
      ...listed.projects.map((one) =>
        row({
          key: one.name,
          data: { 'data-project': one.name },
          glyph: one.wantsYou > 0 ? '!' : one.working > 0 ? '⠿' : '·',
          tone: one.wantsYou > 0 ? 'need' : one.working > 0 ? 'work' : 'idle',
          title: one.name,
          age: '',
          line: [
            one.wantsYou > 0
              ? `${one.wantsYou} ${one.wantsYou === 1 ? 'needs' : 'need'} you`
              : null,
            one.working > 0 ? `${one.working} working` : null,
            one.queued > 0 ? `${one.queued} queued` : null,
            counted(one.tasks, 'task'),
          ]
            .filter((part) => part !== null)
            .join(' · '),
          meta: [
            one.open ? null : h('span', { class: 'pill quiet' }, 'closed'),
            one.paused ? h('span', { class: 'pill work' }, 'queue paused') : null,
          ].filter(Boolean),
          choose: () => go({ ...place(), view: 'project', project: one.name }),
        }),
      ),
    )
    if (open === null)
      fill(
        projects.pane,
        emptyPane(
          glance === null
            ? ''
            : 'Choose a project to see its queue, its automations and its checks.',
        ),
      )
  }

  /**
   * Until nothing wanted is left in Setup, one row on the Inbox, "Finish
   * setup · 2 to do", which opens the board: never a second drawing of it.
   * Put away, it stays away until what is left changes; with no node linked
   * or no model kept it cannot be put away, since nothing runs without both.
   */
  function finishSetup() {
    if (wizard === null || wizard.toDo === 0) return null
    const hidden = Number(localStorage.getItem(SETUP_HIDDEN) ?? '-1')
    if (wizard.ready && hidden === wizard.toDo) return null
    return h(
      'div',
      {
        class: 'row finish',
        'data-finish': '',
        onclick: (event) => {
          if (event.target.closest('.acts') !== null) return
          go({ ...place(), view: 'setup', step: null })
        },
      },
      h('span', { class: 'g t-work', 'aria-hidden': 'true' }, '○'),
      h(
        'button',
        { class: 'title', type: 'button' },
        wizard.ready ? `Finish setup · ${wizard.toDo} to do` : 'Set up your server',
      ),
      wizard.ready
        ? h(
            'span',
            { class: 'acts go' },
            h(
              'button',
              {
                class: 'bare small',
                type: 'button',
                onclick: () => {
                  localStorage.setItem(SETUP_HIDDEN, String(wizard.toDo))
                  draw()
                },
              },
              'Not now',
            ),
          )
        : h('span', {}),
      h(
        'span',
        { class: 'line' },
        wizard.ready
          ? (NEXT_SAID[wizard.next] ?? 'What is left is optional.')
          : wizard.next === 'node'
            ? 'Nothing runs here until a node is linked.'
            : 'Your agents need a model before they can start.',
      ),
    )
  }

  function heading(text, n) {
    return h(
      'div',
      { class: 'sec-h' },
      text,
      n === undefined ? null : h('span', { class: 'n' }, String(n)),
    )
  }

  function drawProject() {
    const at = place()
    drawProjects(at.project)
    const screen = projectScreenOf(glance, at.project)
    const parts = []
    if (!inFilter(at.only, at.project))
      parts.push(h('p', { class: 'muted' }, 'This project is outside the filter.'))
    if (glanceSaid) parts.push(h('p', { class: 'said is-error', role: 'alert' }, glanceSaid))
    if (glance === null && !glanceSaid) parts.push(loadingLine())
    if (screen === null) {
      if (glance !== null)
        parts.push(
          h(
            'p',
            { class: 'said is-error' },
            `Your Tade on the server has no project called ${at.project}.`,
          ),
        )
      fill(
        projects.pane,
        paneHead(at.project ?? 'Project'),
        h('div', { class: 'pane-body' }, ...parts),
      )
      return
    }
    const one = screen.project
    parts.push(
      h(
        'p',
        { class: 'muted' },
        one.limit === null
          ? 'No limit on agents at once.'
          : `At most ${one.limit} ${one.limit === 1 ? 'agent' : 'agents'} at once.`,
      ),
    )
    if (one.paused)
      parts.push(
        h(
          'p',
          { class: 'reason' },
          `Its queue is paused, by ${one.paused.by} at ${clock(one.paused.at)}${one.paused.everywhere ? ', with every queue' : ''}. Its work stays in the list.`,
        ),
      )
    const tasksPart = (title, rows) =>
      rows.length === 0
        ? null
        : h('section', {}, heading(title, rows.length), ...rows.map((task) => taskRow(task)))
    parts.push(tasksPart(WORDS.asks, screen.asks))
    parts.push(tasksPart(WORDS.stuck, screen.stuck))
    parts.push(tasksPart('Working', screen.working))
    parts.push(
      h(
        'section',
        { 'data-group': 'queue' },
        heading('Queue', screen.queue.length),
        screen.queue.length === 0 ? h('p', { class: 'muted' }, 'Nothing is queued.') : null,
        screen.blocked
          ? h(
              'p',
              { class: 'reason' },
              `Nothing can start: the first one waits — ${queueSaid(screen.blocked.state, clock)}.`,
            )
          : null,
        ...screen.queue.map((queued, n) => queuedRow(queued, n + 1, queued.task === screen.next)),
      ),
    )
    if (screen.held.length > 0)
      parts.push(
        h(
          'section',
          { 'data-group': 'held' },
          heading('Held or set aside', screen.held.length),
          ...screen.held.map((held) => ('state' in held ? queuedRow(held) : taskRow(held))),
        ),
      )
    parts.push(standingPart())
    parts.push(closePart(one))
    parts.push(said)
    fill(
      projects.pane,
      paneHead(
        one.name,
        one.open ? null : h('span', { class: 'pill quiet' }, 'closed'),
        h('span', { class: 'grow' }),
      ),
      h('div', { class: 'pane-body', 'data-project': one.name }, ...parts.filter(Boolean)),
    )
  }

  /**
   * Closing the project on the server: the window's own close, which leaves
   * its folder, branches, journal and agents as they are, asked once more in
   * the confirm sheet. None where it is closed already, or where the server
   * did not say its revision.
   */
  function closePart(one) {
    const words = rowSaid.get(`close:${one.name}`) ?? ''
    const offered = one.open && one.rev !== undefined
    if (!offered && words === '') return null
    return h(
      'section',
      { 'data-group': 'close' },
      heading('On the server'),
      offered
        ? h(
            'div',
            { class: 'acts' },
            h('button', { class: 'quiet', onclick: () => close(one) }, 'Close on the server…'),
          )
        : null,
      h('p', { class: 'said', role: 'status' }, words),
    )
  }

  /** Its schedules and its checks, as `look` says them; why not, in words. */
  function standingPart() {
    if (standing === null)
      return h(
        'section',
        {},
        heading('Automations and checks'),
        h('p', { class: 'muted' }, standingSaid ?? 'Asking…'),
      )
    const checks = standing.checks
    return h(
      'section',
      { 'data-group': 'standing' },
      heading('Automations', standing.schedules.length + standing.schedulesMore),
      standing.schedules.length === 0 ? h('p', { class: 'muted' }, 'None.') : null,
      ...standing.schedules.map((one) => {
        const says = scheduleSays(one, clock)
        return h(
          'div',
          {},
          row({
            key: `schedule:${one.name}`,
            glyph: one.paused ? '‖' : '↻',
            tone: one.paused ? 'idle' : 'here',
            title: one.name,
            age: '',
            line: says.when,
          }),
          says.told === '' ? null : h('div', { class: 'asked row-note' }, says.told),
        )
      }),
      heading('Checks'),
      checks === null
        ? h('p', { class: 'muted' }, standing.checksSaid ?? 'Its checks could not be read.')
        : h(
            'p',
            { class: checks.state === 'fail' ? 'reason mark-failed' : 'muted' },
            checks.state === 'unknown'
              ? 'Nobody has run them, so Tade does not know.'
              : `${checks.state === 'pass' ? 'Passing' : 'Failing'}${checks.running ? ', and running now' : ''}: ${checks.checks.map((c) => `${c.id} ${c.state}`).join(', ')}`,
          ),
    )
  }

  /** One finished task in the list: its name, when, and how it finished. */
  function finishedRow(one) {
    return row({
      key: one.task,
      data: { 'data-task': one.task },
      glyph: '✓',
      tone: 'done',
      title: one.name,
      age: agoOf(one.at),
      line: one.summary === '' ? one.how : `${one.how} · ${one.summary}`,
      meta: [projectPill(one.project)],
      choose: () => {
        chosenPast = one.task
        picked = true
        draw()
      },
    })
  }

  /** Something said in a past conversation: whose conversation, when, and the words found; a task's opens it. */
  function saidRow(one) {
    return row({
      key: `said:${one.conversation}#${one.n}`,
      glyph: '“',
      tone: 'idle',
      title: one.task === null ? 'You and Tade' : nameOf(one.task),
      age: one.at === null ? '' : agoOf(one.at),
      line: one.said,
      meta: one.task === null ? [] : [projectPill(one.task.slice(0, one.task.indexOf('/')))],
      ...(one.task === null ? {} : { choose: () => openTask(one.task) }),
    })
  }

  /** One finished task in the pane: when and how it finished, and what was done. */
  function finishedPane(one) {
    return [
      paneHead(one.name, h('span', { class: 'pill done' }, 'finished'), projectPill(one.project)),
      h(
        'div',
        { class: 'pane-body', 'data-task': one.task },
        h(
          'dl',
          { class: 'facts' },
          h('dt', {}, 'Finished'),
          h('dd', {}, `${clock(one.at)} · ${one.how}`),
          h('dt', {}, 'Task'),
          h('dd', { class: 'mono' }, one.task),
        ),
        one.summary === ''
          ? h('p', { class: 'muted' }, 'Nothing was said of what was done.')
          : h('p', { class: 'reason' }, one.summary),
        h(
          'div',
          { class: 'acts' },
          h(
            'button',
            { class: 'quiet', onclick: () => openTask(one.task) },
            'Open its conversation',
          ),
        ),
      ),
    ]
  }

  function drawHistory() {
    const at = place()
    const typing = document.activeElement === findBox
    // What was typed and not yet settled into the address is kept, whoever draws meanwhile.
    if (!typing && finding === null) findBox.value = at.find
    const narrowed = at.only.length > 0 || at.find !== ''
    const finished = history?.finished ?? []
    const shownCount = finished.length
    const current = finished.find((one) => one.task === chosenPast) ?? null
    if (current === null) picked = false
    past.element.classList.toggle('picked', picked && current !== null)
    fill(
      past.list,
      head(
        'History',
        history === null
          ? null
          : `${shownCount + history.more}${history.partial ? '+' : ''} finished`,
      ),
      filterLine(
        history === null ? null : `${shownCount + history.more}${history.partial ? '+' : ''} here`,
        history?.projects ?? [],
      ),
      findBox,
      historySaid ? h('p', { class: 'said is-error', role: 'alert' }, historySaid) : null,
      history === null && !historySaid
        ? h('p', { class: 'loading', role: 'status' }, 'Reading what was finished…')
        : null,
      history !== null && history.outside > 0
        ? h('p', { class: 'note' }, `${history.outside} more finished outside this filter.`)
        : null,
      history !== null && shownCount === 0
        ? h(
            'div',
            { class: 'empty' },
            h(
              'p',
              { class: 'what' },
              narrowed ? 'Nothing finished matches' : 'Nothing finished yet',
            ),
            h(
              'p',
              { class: 'muted' },
              narrowed
                ? 'Clear the filter or the words to see all of it.'
                : 'Each task your Tade finishes shows here, newest first.',
            ),
          )
        : null,
      ...finished.map(finishedRow),
      ...(saidFound.length === 0
        ? []
        : [
            h(
              'section',
              { 'data-group': 'said' },
              h(
                'div',
                { class: 'group' },
                'Said in conversations',
                h('span', { class: 'n' }, String(saidFound.length)),
              ),
              ...saidFound.map(saidRow),
            ),
          ]),
      history !== null && history.more > 0
        ? h('p', { class: 'note' }, `${history.more} older not shown: narrow it to find them.`)
        : null,
      history?.partial
        ? h('p', { class: 'note' }, 'Only the newest of a long journal was read.')
        : null,
    )
    fill(
      past.pane,
      current === null
        ? emptyPane(shownCount === 0 ? '' : 'Choose a finished task to see what was done.')
        : finishedPane(current),
    )
    if (typing) findBox.focus()
  }

  function draw() {
    if (shown === 'history') drawHistory()
    else if (shown === 'you') drawYou()
    else if (shown === 'projects') drawProjects()
    else if (shown === 'project') drawProject()
  }

  return {
    /** The element of a view this draws, or null for any other. */
    open(view) {
      shown =
        view === 'inbox'
          ? 'you'
          : view === 'projects' || view === 'project' || view === 'history'
            ? view
            : null
      if (shown === null) return null
      if (shown !== 'project') standing = null
      // A screen opened anew shows its list first on a phone.
      if (shown !== 'project') picked = false
      // What a press came to belongs to the screen it was pressed on.
      said.textContent = ''
      draw()
      void read()
      return shown === 'you' ? you.element : shown === 'history' ? past.element : projects.element
    },
    /** A line about a task arrived: ask again once they stop arriving. Answers whether it will. */
    moved() {
      if (shown === null) return false
      clearTimeout(settle)
      settle = setTimeout(() => void read(), SETTLE_MS)
      return true
    },
    /** The filter moved: draw again from what is held. */
    redraw: draw,
  }
}

export { searchOf }

/** What one Inbox row is called, for the tab and a notification: its own name, or its kind. */
function titleOf(row) {
  if (row.kind === 'task') return row.task.title ?? nameOf(row.task.task)
  if (row.kind === 'queued') return nameOf(row.queued.task)
  if (row.kind === 'request') return requestName(row.request)
  if (row.kind === 'blueprint') return `A blueprint for ${row.project}`
  if (row.kind === 'node') return `${row.node.name} was lost`
  if (row.kind === 'proposal') return `${row.proposal.name ?? 'Somebody'} asked`
  return 'Something'
}
