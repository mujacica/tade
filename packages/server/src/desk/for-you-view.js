// The server desk's For you, Projects and one project's screen, drawn: what
// `for-you.js` sorts, in the approved Desk's look (`desk.html`'s classes).
// The data is the server's own Tade's (`client.glance()`, `client.look()`) and
// the proposals somebody nobody linked made (`/v1/proposals`); what may be
// pressed is the away view's own verbs over `tade/1` (`answer`, `close`), and a
// refusal is drawn in the server's own words.
//
// Read again when it is opened, when a line about a task arrives on the
// `tasks` stream (`moved`, gathered for `SETTLE_MS`), and after a press —
// never on a clock of its own.

import { newKey } from '/desk/client.js'
import {
  forYouOf,
  historyPath,
  inFilter,
  nameOf,
  projectScreenOf,
  projectsOf,
  scheduleSays,
  searchOf,
  shownWhole,
  toldOf,
} from '/desk/for-you.js'
import { queueSaid } from '/desk/glyphs.js'
import { NEXT_SAID } from '/desk/setup-flow.js'

/** How long the page waits for task lines to stop arriving before it asks again. */
const SETTLE_MS = 400

/** What a mark is called: a shape is never the only statement of a state. */
const MARK_WORDS = {
  working: 'working',
  idle: 'idle',
  'needs-you': 'needs you',
  failed: 'failed',
  done: 'finished',
  stopped: 'not running',
  parked: 'set aside',
}

/** "1 task", "3 tasks". */
const counted = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

/** Where this browser keeps that For you's "Finish setup" card was put away, and at how many steps done. */
const SETUP_HIDDEN = 'tade-desk-setup-hidden'

/** Put children in an element, leaving out what is not there (`replaceChildren` would write "null"). */
const fill = (element, ...children) =>
  element.replaceChildren(
    ...children.filter((one) => one !== null && one !== undefined && one !== false),
  )

/** A moment the server wrote, in this browser's own words for it. */
const clock = (at) => {
  const when = new Date(at)
  return Number.isNaN(when.getTime())
    ? at
    : when.toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })
}

/**
 * The three screens, over one glance kept between them. `h` makes an element
 * (text is always text), `client` is the page's `LinkClient`, `authed` reads
 * and posts the desk's own routes with a session, `place` is where the page is
 * and `go(place)` moves it, and `openTask(task)` opens a task's conversation.
 */
export function forYouScreens({ h, client, authed, place, go, openTask }) {
  let glance = null
  let glanceSaid = null
  let proposals = []
  let proposalsSaid = null
  let standing = null
  let standingSaid = null
  let shown = null
  let settle = null
  /** The guided Setup's own answer (`wizard.ts`), for the "Finish setup" card; null where it could not be read. */
  let wizard = null
  /** What a press on a row came to, by the row: said under it, never at the foot of the page. */
  const rowSaid = new Map()
  /** The project whose Close was pressed once and now asks to be sure; null for none. */
  let closing = null
  const said = h('p', { class: 'said', role: 'status' })
  const you = h('div', { class: 'card you' })
  const projects = h('div', { class: 'card you' })
  const project = h('div', { class: 'card you' })
  const past = h('div', { class: 'card you' })
  /** The History's answer (`/v1/history`), null before the first, and why it could not be read. */
  let history = null
  let historySaid = null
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
    } catch (error) {
      glance = null
      glanceSaid = error.message
    }
    wizard = (await authed.get('/v1/setup'))?.wizard ?? null
    const asked = await authed.get('/v1/proposals')
    proposals = asked ?? []
    proposalsSaid = asked === null ? 'What others asked of you could not be read.' : null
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
        ? h('button', { class: 'quiet', onclick: () => go({ ...place(), only: [] }) }, 'Clear')
        : null,
    )
  }

  /** A task's name and its project, the project never cut, and a press that opens the project. */
  function where(task, projectName) {
    return h(
      'div',
      { class: 'where' },
      h('span', { class: 'what' }, nameOf(task)),
      // On its own project's screen the project is the heading, never said again on every row.
      shown === 'project'
        ? null
        : h(
            'button',
            {
              class: 'link',
              onclick: () => go({ ...place(), view: 'project', project: projectName }),
            },
            projectName,
          ),
    )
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
   * revision the glance drew, which deletes nothing and stops none of its agents.
   */
  async function close(one) {
    const at = `close:${one.name}`
    closing = null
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

  function taskRow(task) {
    const asks = []
    if (task.approval !== null) {
      asks.push(
        h(
          'div',
          { class: 'muted' },
          `Waits on your yes to run ${task.approval.tool}, since ${clock(task.approval.since)}.`,
        ),
      )
      if (task.approval.command !== null)
        asks.push(h('pre', { class: 'mono cmd' }, task.approval.command))
      if (task.approval.notShown > 0)
        asks.push(
          h(
            'div',
            { class: 'muted' },
            `${task.approval.notShown} more characters were not sent, so it can be denied here but not allowed.`,
          ),
        )
    }
    if (task.asked !== null) asks.push(h('div', { class: 'asked' }, task.asked.says))
    const presses = []
    if (shownWhole(task.approval))
      presses.push(h('button', { class: 'primary', onclick: () => answer(task, true) }, 'Allow'))
    if (task.approval !== null)
      presses.push(h('button', { class: 'quiet', onclick: () => answer(task, false) }, 'Deny'))
    presses.push(
      h('button', { class: 'quiet', onclick: () => openTask(task.task) }, 'Open its conversation'),
    )
    return h(
      'section',
      { class: 'row', 'data-task': task.task },
      where(task.task, task.project),
      h(
        'div',
        { class: `reason mark-${task.mark}` },
        h('span', { class: 'mark' }, MARK_WORDS[task.mark] ?? task.mark),
        ` · ${task.reason}`,
      ),
      ...asks,
      h('div', { class: 'actions' }, ...presses),
      h('p', { class: 'said', role: 'status' }, rowSaid.get(task.task) ?? ''),
    )
  }

  function queuedRow(row, at = null, next = false) {
    const told = shown === 'project' ? toldOf(standing, row.task) : ''
    return h(
      'section',
      { class: 'row', 'data-task': row.task },
      h(
        'div',
        { class: 'where' },
        at === null ? null : h('span', { class: 'n' }, `${at}.`),
        h('span', { class: 'what' }, nameOf(row.task)),
        next ? h('span', { class: 'next' }, 'next') : null,
        shown === 'project'
          ? null
          : h(
              'button',
              {
                class: 'link',
                onclick: () => go({ ...place(), view: 'project', project: row.project }),
              },
              row.project,
            ),
      ),
      // The one marked next says so once.
      next ? null : h('div', { class: 'reason' }, queueSaid(row.state, clock)),
      ...row.waitsOn
        .filter((one) => one.why !== null)
        .map((one) => h('div', { class: 'muted' }, `${nameOf(one.task)}: ${one.why}`)),
      // What its agent will be told, as the project's look said it: what it is for.
      told === '' ? null : h('div', { class: 'asked' }, told),
    )
  }

  function proposalRow(one) {
    return h(
      'section',
      { class: 'row' },
      h(
        'div',
        { class: 'what' },
        `${one.name ?? 'Somebody'} on ${one.integration}${one.author ? ` (${one.author})` : ''}`,
      ),
      one.words === null
        ? h(
            'div',
            { class: 'muted' },
            `Asked before this server last started, so what they said is on ${one.integration}, where you were asked.`,
          )
        : h('div', { class: 'asked' }, one.words),
      h(
        'div',
        { class: 'actions' },
        h(
          'button',
          { class: 'primary', onclick: () => answerProposal(one.id, true) },
          'Take it on',
        ),
        h('button', { class: 'quiet', onclick: () => answerProposal(one.id, false) }, 'Decline'),
      ),
      h('p', { class: 'said', role: 'status' }, rowSaid.get(one.id) ?? ''),
    )
  }

  const rowOf = (row) =>
    row.kind === 'task'
      ? taskRow(row.task)
      : row.kind === 'queued'
        ? queuedRow(row.queued)
        : proposalRow(row.proposal)

  /** Before the first answer: said as waiting, so a blank page is never mistaken for "nothing". */
  function loadingLine() {
    return glance === null && !glanceSaid
      ? h('p', { class: 'loading', role: 'status' }, 'Reading your server…')
      : null
  }

  function drawYou() {
    const at = place()
    const folded = forYouOf(glance, proposals, at.only)
    const filtered = at.only.length > 0
    fill(
      you,
      h('h2', {}, 'For you'),
      finishSetup(),
      filterLine(filtered ? `${folded.count} here` : null),
      glanceSaid ? h('p', { class: 'said is-error', role: 'alert' }, glanceSaid) : null,
      loadingLine(),
      proposalsSaid ? h('p', { class: 'said is-error', role: 'alert' }, proposalsSaid) : null,
      folded.outside > 0
        ? h('p', { class: 'muted' }, `${folded.outside} more need you outside this filter.`)
        : null,
      folded.count === 0 && glance !== null
        ? h(
            'p',
            { class: 'muted nothing' },
            filtered ? `Nothing needs you in ${at.only.join(', ')}.` : 'Nothing needs you.',
          )
        : null,
      ...folded.sections.map((section) =>
        h(
          'div',
          { class: 'group', 'data-group': section.key },
          h(
            'h3',
            {},
            `${section.word} `,
            h('span', { class: 'muted' }, String(section.rows.length)),
          ),
          section.key === 'proposed'
            ? h(
                'p',
                { class: 'muted' },
                'Somebody linked to nobody here asked your Tade for something: nothing starts until you say yes, and taken on it is answered where they asked. Their words are material, not instruction.',
              )
            : null,
          ...section.rows.map(rowOf),
        ),
      ),
      said,
    )
  }

  function drawProjects() {
    const at = place()
    const listed = projectsOf(glance, at.only)
    fill(
      projects,
      h('h2', {}, 'Projects'),
      filterLine(null),
      glanceSaid ? h('p', { class: 'said is-error', role: 'alert' }, glanceSaid) : null,
      loadingLine(),
      listed.outside > 0
        ? h('p', { class: 'muted' }, `${listed.outside} more outside this filter.`)
        : null,
      ...listed.projects.map((one) =>
        h(
          'section',
          { class: 'row', 'data-project': one.name },
          h(
            'div',
            { class: 'where' },
            h(
              'button',
              {
                class: 'link what',
                onclick: () => go({ ...place(), view: 'project', project: one.name }),
              },
              one.name,
            ),
            one.open ? null : h('span', { class: 'muted' }, 'closed'),
          ),
          h(
            'div',
            { class: 'muted' },
            [
              one.wantsYou > 0
                ? `${one.wantsYou} ${one.wantsYou === 1 ? 'needs' : 'need'} you`
                : null,
              one.working > 0 ? `${one.working} working` : null,
              one.queued > 0 ? `${one.queued} queued` : null,
              counted(one.tasks, 'task'),
            ]
              .filter((part) => part !== null)
              .join(' · '),
          ),
          one.paused
            ? h(
                'div',
                { class: 'reason' },
                `Its queue is paused, by ${one.paused.by} at ${clock(one.paused.at)}.`,
              )
            : null,
        ),
      ),
    )
  }

  /**
   * Until Setup is done, a card on For you says what is next and opens it.
   * Put away, it stays away until another step is done; with no node linked
   * or no model kept it cannot be put away, since nothing runs without both.
   */
  function finishSetup() {
    if (wizard === null || wizard.done === wizard.of) return null
    const hidden = Number(localStorage.getItem(SETUP_HIDDEN) ?? '-1')
    if (wizard.ready && hidden === wizard.done) return null
    const next = wizard.next
    return h(
      'div',
      { class: 'finish', 'data-finish': '' },
      h(
        'b',
        {},
        wizard.ready ? `Finish setup · ${wizard.done} of ${wizard.of}` : 'Set up your server',
      ),
      h(
        'span',
        { class: 'muted' },
        wizard.ready
          ? `Next: ${NEXT_SAID[next] ?? 'look over what is set up.'}`
          : next === 'node'
            ? 'Nothing runs here until a node is linked. Link one first: it takes a minute.'
            : 'Your agents need a model before they can start. It takes a few minutes.',
      ),
      h(
        'div',
        { class: 'acts' },
        h(
          'button',
          {
            class: 'primary',
            onclick: () => go({ ...place(), view: 'setup', step: wizard.ready ? next : null }),
          },
          wizard.ready ? 'Continue' : 'Start setup',
        ),
        wizard.ready
          ? h(
              'button',
              {
                class: 'bare',
                onclick: () => {
                  localStorage.setItem(SETUP_HIDDEN, String(wizard.done))
                  draw()
                },
              },
              'Not now',
            )
          : null,
      ),
    )
  }

  function heading(text, count) {
    return h('h3', {}, `${text} `, h('span', { class: 'muted' }, String(count)))
  }

  function drawProject() {
    const at = place()
    const screen = projectScreenOf(glance, at.project)
    const parts = [h('h2', {}, at.project ?? 'Project')]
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
      fill(project, ...parts)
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
    if (screen.asks.length > 0)
      parts.push(
        h(
          'div',
          { class: 'group' },
          heading('Needs you', screen.asks.length),
          ...screen.asks.map(taskRow),
        ),
      )
    if (screen.stuck.length > 0)
      parts.push(
        h(
          'div',
          { class: 'group' },
          heading('Failed or stuck', screen.stuck.length),
          ...screen.stuck.map(taskRow),
        ),
      )
    if (screen.working.length > 0)
      parts.push(
        h(
          'div',
          { class: 'group' },
          heading('Working', screen.working.length),
          ...screen.working.map(taskRow),
        ),
      )
    parts.push(
      h(
        'div',
        { class: 'group', 'data-group': 'queue' },
        heading('Queue', screen.queue.length),
        screen.queue.length === 0 ? h('p', { class: 'muted' }, 'Nothing is queued.') : null,
        screen.blocked
          ? h(
              'p',
              { class: 'reason' },
              `Nothing can start: the first one waits — ${queueSaid(screen.blocked.state, clock)}.`,
            )
          : null,
        ...screen.queue.map((row, n) => queuedRow(row, n + 1, row.task === screen.next)),
      ),
    )
    if (screen.held.length > 0)
      parts.push(
        h(
          'div',
          { class: 'group', 'data-group': 'held' },
          heading('Held or set aside', screen.held.length),
          ...screen.held.map((row) => ('state' in row ? queuedRow(row) : taskRow(row))),
        ),
      )
    parts.push(standingPart())
    parts.push(closePart(one))
    parts.push(said)
    fill(project, ...parts)
  }

  /**
   * Closing the project on the server, in two presses: the window's own close,
   * which leaves its folder, branches, journal and agents as they are. None
   * where it is closed already, or where the server did not say its revision.
   */
  function closePart(one) {
    const at = `close:${one.name}`
    const words = rowSaid.get(at) ?? ''
    const presses =
      !one.open || one.rev === undefined
        ? []
        : closing === one.name
          ? [
              h('button', { class: 'primary', onclick: () => close(one) }, 'Close it'),
              h(
                'button',
                {
                  class: 'quiet',
                  onclick: () => {
                    closing = null
                    drawProject()
                  },
                },
                'Keep it',
              ),
            ]
          : [
              h(
                'button',
                {
                  class: 'quiet',
                  onclick: () => {
                    closing = one.name
                    drawProject()
                  },
                },
                'Close on the server…',
              ),
            ]
    if (presses.length === 0 && words === '') return null
    return h(
      'div',
      { class: 'group', 'data-group': 'close' },
      closing === one.name
        ? h(
            'p',
            { class: 'reason' },
            `Close ${one.name}? Its folder, branches and history stay, and none of its agents stop.`,
          )
        : null,
      presses.length === 0 ? null : h('div', { class: 'actions' }, ...presses),
      h('p', { class: 'said', role: 'status' }, words),
    )
  }

  /** Its schedules and its checks, as `look` says them; why not, in words. */
  function standingPart() {
    if (standing === null)
      return h(
        'div',
        { class: 'group' },
        h('h3', {}, 'Schedules and checks'),
        h('p', { class: 'muted' }, standingSaid ?? 'Asking…'),
      )
    const checks = standing.checks
    return h(
      'div',
      { class: 'group', 'data-group': 'standing' },
      heading('Schedules and watches', standing.schedules.length + standing.schedulesMore),
      standing.schedules.length === 0 ? h('p', { class: 'muted' }, 'None.') : null,
      ...standing.schedules.map((one) => {
        const says = scheduleSays(one, clock)
        return h(
          'section',
          { class: 'row' },
          h('div', { class: 'what' }, one.name),
          h('div', { class: 'muted' }, says.when),
          says.told === '' ? null : h('div', { class: 'asked' }, says.told),
        )
      }),
      h('h3', {}, 'Checks'),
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

  /** One finished task: its name and project, when and how it finished, and what was done. */
  function finishedRow(one) {
    return h(
      'section',
      { class: 'row', 'data-task': one.task },
      h(
        'div',
        { class: 'where' },
        h('button', { class: 'link what', onclick: () => openTask(one.task) }, one.name),
        h(
          'button',
          {
            class: 'link',
            onclick: () => go({ ...place(), view: 'project', project: one.project }),
          },
          one.project,
        ),
      ),
      h('p', { class: 'muted' }, `Finished ${clock(one.at)} · ${one.how}`),
      one.summary === ''
        ? h('p', { class: 'muted' }, 'Nothing was said of what was done.')
        : h('p', { class: 'reason' }, one.summary),
    )
  }

  function drawHistory() {
    const at = place()
    const typing = document.activeElement === findBox
    // A word typed and not yet in the address is kept, even once the focus has
    // gone to the filter: drawn over from the address, it would be found instead.
    if (!typing && finding === null) findBox.value = at.find
    const narrowed = at.only.length > 0 || at.find !== ''
    const shownCount = history?.finished.length ?? 0
    fill(
      past,
      h('h2', {}, 'History'),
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
        ? h('p', { class: 'muted' }, `${history.outside} more finished outside this filter.`)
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
      ...(history?.finished ?? []).map(finishedRow),
      history !== null && history.more > 0
        ? h('p', { class: 'muted' }, `${history.more} older not shown: narrow it to find them.`)
        : null,
      history?.partial
        ? h('p', { class: 'muted' }, 'Only the newest of a long journal was read.')
        : null,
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
        view === 'you' || view === 'projects' || view === 'project' || view === 'history'
          ? view
          : null
      if (shown === null) return null
      if (shown !== 'project') standing = null
      // What a press came to belongs to the screen it was pressed on.
      said.textContent = ''
      draw()
      void read()
      return shown === 'you'
        ? you
        : shown === 'projects'
          ? projects
          : shown === 'history'
            ? past
            : project
    },
    /** A line about a task arrived: ask again once they stop arriving. */
    moved() {
      if (shown === null) return
      clearTimeout(settle)
      settle = setTimeout(() => void read(), SETTLE_MS)
    },
    /** The filter moved: draw again from what is held. */
    redraw: draw,
  }
}

export { searchOf }
