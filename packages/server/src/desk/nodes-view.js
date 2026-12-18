// The server desk's Boxes & nodes (the Server spike's §3.3), drawn in Ledger:
// the nodes in a list column — a lost one first, in red — and each project's
// environment under them; in the pane a node's figures, the boxes on it with
// whose task each is, what it is doing and the lost node it moved from, and
// Drain; or a lost node's boxes and where each went; or an environment.
//
// What is drawn is `GET /v1/nodes` (`desk-nodes.ts`), put in words by
// `nodes.js`. **A member sees the nodes and their own boxes**, another
// person's counted and never named; Drain and the month's spend are for
// whoever manages the server, and the server refuses Drain to anybody else
// whatever the page offered.
//
// **A drain is a press.** It is undone by the same press, so it asks for
// nothing beyond the door's passkey login.
//
// Read when it is opened, after every press and when Read again is pressed,
// never on a clock of its own.

import { lostLine } from '/desk/for-you.js'
import {
  agoSaid,
  boxLine,
  boxMark,
  bytesSaid,
  counted,
  environmentSaid,
  fleetLine,
  loadShare,
  lostCount,
  nodeLine,
  nodeState,
  providerSaid,
  slotsOf,
  spentSaid,
} from '/desk/nodes.js'

/** A moment the server wrote, in this browser's own words for it. */
const clock = (at) => {
  const when = new Date(at)
  return Number.isNaN(when.getTime())
    ? at
    : when.toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })
}

/** Where a lost node's boxes went, as far as the reader may see, and how many of other people's it held besides. */
const lostSaid = (node) => {
  const others =
    node.lostOthers > 0 ? `${counted(node.lostOthers, 'box', 'boxes')} of other people’s` : null
  if (node.lost.length === 0 && others !== null) return others
  return [lostLine({ boxes: node.lost }), others].filter(Boolean).join(' · ')
}

/** Who builds a failed environment again, as the server's rule says it (`desk-nodes.ts`'s `rebuildWrite`). */
const BUILD_AGAIN_IS = 'Building it again is for the owner or an admin.'

/** Put children in an element, leaving out what is not there. */
const fill = (element, ...children) =>
  element.replaceChildren(
    ...children.flat().filter((one) => one !== null && one !== undefined && one !== false),
  )

/** A failed environment built again now, as the signed-in session: what the server said, or why not. */
export async function pressBuild(authed, project) {
  const done = await authed.post('/v1/nodes/build', { project })
  if (done.status !== 200) throw new Error(done.json?.why ?? `the server answered ${done.status}`)
  return done.json?.said ?? 'Building it again.'
}

/** A node drained or taken back into use, as the signed-in session: what the server said, or why not. */
export async function pressDrain(authed, node, draining) {
  const done = await authed.post('/v1/nodes/drain', { node, draining })
  if (done.status !== 200) throw new Error(done.json?.why ?? `the server answered ${done.status}`)
  return done.json?.said ?? 'Done.'
}

/**
 * The Boxes & nodes screen. `authed` is the desk's own HTTP routes with the
 * session; `go` opens another view (the Inbox, Setup); `link` opens Setup's
 * node step, the one way a node is linked; `openTask` opens a task's agent,
 * its Screen and previews; `count` is handed how many nodes are lost, for the
 * sidebar's mark and the phone's More.
 */
export function nodesScreen({ h, icon, authed, go, link, openTask, count }) {
  let data = null
  let problem = null
  /** What is chosen: `node:<name>` or `env:<project>`. */
  let chosen = null
  let picked = false
  /** What the last press came to, drawn in the pane until it is read again. */
  let told = ''
  const list = h('section', { class: 'list' })
  const pane = h('div', { class: 'pane' })
  const element = h('div', { class: 'split nodes' }, list, pane)

  async function read() {
    try {
      const got = await authed.read('/v1/nodes')
      if (got.status !== 200) throw new Error(got.json?.why ?? 'The nodes could not be read.')
      data = got.json
      problem = null
      count?.(lostCount(data))
    } catch (error) {
      problem = error.message
    }
    draw()
  }

  const back = () => {
    picked = false
    draw()
  }

  async function drain(node, draining) {
    told = draining ? `Draining ${node.name}…` : `Taking ${node.name} back into use…`
    draw()
    try {
      told = await pressDrain(authed, node.name, draining)
    } catch (error) {
      told = error.message
    }
    await read()
  }

  async function buildAgain(project) {
    told = `Asking for ${project}’s environment to be built again…`
    draw()
    try {
      told = await pressBuild(authed, project)
    } catch (error) {
      told = error.message
    }
    await read()
  }

  function listRow(key, mark, title, age, line, meta = []) {
    return h(
      'div',
      {
        class: 'row',
        'data-nodes': key,
        'aria-current': key === chosen ? 'true' : null,
        onclick: () => {
          chosen = key
          picked = true
          told = ''
          draw()
        },
      },
      h('span', { class: `g t-${mark.tone}`, 'aria-hidden': 'true' }, mark.glyph),
      h('button', { class: 'title', type: 'button' }, title),
      h('span', { class: 'age' }, age),
      h('span', { class: 'line' }, line),
      meta.length > 0 ? h('span', { class: 'meta' }, ...meta) : null,
    )
  }

  function nodeRow(node) {
    const state = nodeState(node)
    return listRow(
      `node:${node.name}`,
      state,
      node.name,
      agoSaid(node.heardMs),
      node.lost !== null ? `Lost · ${lostSaid(node)}` : nodeLine(node),
      [
        h('span', { class: `pill ${state.tone}` }, state.word),
        h('span', { class: 'pill quiet' }, providerSaid(node)),
      ],
    )
  }

  function environmentRow(one) {
    const said = environmentSaid(one)
    return listRow(`env:${one.project}`, said, one.project, '', said.line)
  }

  function drawList() {
    const nodes = data?.nodes ?? []
    const environments = data?.environments ?? []
    fill(
      list,
      h(
        'div',
        { class: 'list-head' },
        h('h1', {}, 'Boxes & nodes'),
        h('span', { class: 'grow' }),
        // Linking is Setup's node step, for whoever sets the server up: this press leads there, never a second way.
        data?.manage && link
          ? h(
              'button',
              { type: 'button', class: 'quiet small', 'data-act': 'link', onclick: () => link() },
              'Link a node',
            )
          : null,
        h(
          'button',
          {
            type: 'button',
            class: 'bare small',
            'data-act': 'again',
            onclick: () => {
              told = ''
              void read()
            },
          },
          'Read again',
        ),
      ),
      problem ? h('p', { class: 'said is-error', role: 'alert' }, problem) : null,
      data === null && problem === null
        ? h('p', { class: 'loading', role: 'status' }, 'Reading the nodes…')
        : null,
      h(
        'div',
        { class: 'group' },
        data ? `Nodes · ${fleetLine(data)}` : 'Nodes',
        h('span', { class: 'n' }, String(nodes.length)),
      ),
      data !== null && nodes.length === 0
        ? h(
            'p',
            { class: 'nothing' },
            'No node has reported to this server: nothing runs here until one is linked, in Setup.',
          )
        : null,
      ...nodes.map(nodeRow),
      h(
        'div',
        { class: 'group' },
        'Environments',
        h('span', { class: 'n' }, String(environments.length)),
      ),
      data !== null && environments.length === 0
        ? h('p', { class: 'nothing' }, 'No project here you may read.')
        : null,
      ...environments.map(environmentRow),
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

  function gauge(label, big, small, bar) {
    return h(
      'div',
      { class: 'gauge' },
      h('span', { class: 'lab' }, label),
      h('span', { class: 'big' }, big, small ? h('small', {}, ` ${small}`) : null),
      bar,
    )
  }

  const meter = (share) =>
    h(
      'div',
      { class: 'meter-bar', 'aria-hidden': 'true' },
      h('i', { style: `width:${Math.round(share * 100)}%` }),
    )

  /** A box on a node: its task, whose it is and what it is doing, and its agent where it is yours. */
  function boxRow(box) {
    const mark = boxMark(box)
    return h(
      'div',
      { class: 'row flat', 'data-box': box.task },
      h('span', { class: `g t-${mark.tone}`, 'aria-hidden': 'true' }, mark.glyph),
      h('span', { class: 'title' }, box.task.split('/').slice(1).join('/') || box.task),
      h('span', { class: 'age' }, ''),
      h('span', { class: 'line' }, boxLine(box)),
      box.yours
        ? h(
            'span',
            { class: 'acts' },
            h(
              'button',
              { type: 'button', class: 'quiet', onclick: () => openTask(box.task) },
              'Screen and previews',
            ),
          )
        : null,
    )
  }

  function livePane(node) {
    const state = nodeState(node)
    const slots = slotsOf(node)
    const spent = spentSaid(node.spent)
    return [
      head(
        node.name,
        h('span', { class: `pill ${state.tone}` }, state.word),
        h('span', { class: 'grow' }),
        data?.manage && node.linked
          ? h(
              'button',
              {
                type: 'button',
                class: 'quiet small',
                'data-act': node.draining ? 'undrain' : 'drain',
                onclick: () => drain(node, !node.draining),
              },
              node.draining ? 'Take it back into use' : 'Drain',
            )
          : null,
      ),
      h(
        'div',
        { class: 'pane-body', 'data-node': node.name },
        toldLine(),
        h(
          'div',
          { class: 'gauges' },
          gauge(
            'Boxes',
            String(node.held),
            `of ${node.maxBoxes}`,
            slots === null
              ? meter(node.maxBoxes > 0 ? Math.min(1, node.held / node.maxBoxes) : 0)
              : h(
                  'div',
                  { class: 'slots', 'aria-hidden': 'true' },
                  ...slots.map((one) => h('i', { class: one || null })),
                ),
          ),
          gauge(
            'Load',
            node.load.toFixed(1),
            `of ${counted(node.cpus, 'CPU', 'CPUs')}`,
            meter(loadShare(node)),
          ),
          gauge('Memory free', bytesSaid(node.memoryFree), null, null),
          gauge('Disk free', bytesSaid(node.diskFree), null, null),
        ),
        h('div', { class: 'sec-h' }, 'Boxes', h('span', { class: 'n' }, String(node.held))),
        node.boxes.length === 0 && node.others === 0
          ? h('p', { class: 'nothing' }, 'No box on it now.')
          : h('section', { class: 'boxes' }, ...node.boxes.map(boxRow)),
        node.others > 0
          ? h(
              'p',
              { class: 'muted' },
              `${counted(node.others, 'box', 'boxes')} of other people’s: their work is theirs, and only counted here.`,
            )
          : null,
        h(
          'dl',
          { class: 'facts' },
          h('dt', {}, 'Heard'),
          h('dd', {}, `${agoSaid(node.heardMs)} ago`),
          h('dt', {}, 'Provider'),
          h('dd', {}, `${node.provider.name} · ${providerSaid(node)}`),
          h('dt', {}, 'Version'),
          h('dd', {}, node.version),
          node.labels.length > 0
            ? [h('dt', {}, 'Labels'), h('dd', {}, node.labels.join(', '))]
            : null,
          h('dt', {}, 'Machine'),
          h(
            'dd',
            {},
            node.local === true
              ? 'this server’s own'
              : node.local === false
                ? 'another machine: a project’s repository is handed to it as bundles'
                : 'cannot tell',
          ),
          spent ? [h('dt', {}, 'Spent'), h('dd', {}, spent)] : null,
          node.linked
            ? null
            : [
                h('dt', {}, 'Link'),
                h('dd', {}, 'not linked now: it is heard again when it dials back'),
              ],
        ),
        data?.manage
          ? h(
              'p',
              { class: 'muted' },
              'Draining puts no new box here, and the boxes on it carry on working.',
            )
          : null,
      ),
    ]
  }

  /** One box a lost node held: where it went, or why it could not. */
  function lostBox(box) {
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
    return h(
      'div',
      { class: 'row flat', 'data-box': box.task },
      h('span', { class: `g t-${tone}`, 'aria-hidden': 'true' }, glyph),
      h('span', { class: 'title' }, box.task),
      h('span', { class: 'age' }, ''),
      h('span', { class: 'line' }, line),
    )
  }

  function lostPane(node) {
    const waits = node.lost.filter((box) => box.state === 'waits').length
    return [
      head(`${node.name} went silent`, h('span', { class: 'pill fail' }, 'Lost')),
      h(
        'div',
        { class: 'pane-body', 'data-node': node.name },
        h(
          'dl',
          { class: 'facts' },
          h('dt', {}, 'Last seen'),
          h('dd', {}, `${clock(node.heardAt)}, ${agoSaid(node.heardMs)} ago`),
          h('dt', {}, 'Lost'),
          h('dd', {}, `${clock(node.lostAt)}, after a minute with no report`),
          h('dt', {}, 'Its boxes'),
          h('dd', {}, lostSaid(node)),
          h('dt', {}, 'Provider'),
          h('dd', {}, `${node.provider.name} · ${providerSaid(node)}`),
        ),
        h(
          'div',
          { class: `ask-card ${waits > 0 ? 'fail' : 'quiet'}` },
          h(
            'div',
            { class: 'k' },
            waits > 0
              ? `${counted(waits, 'box', 'boxes')} to start again`
              : node.lostOthers > 0
                ? 'None of your boxes waits on it'
                : 'Every box it held was started again',
          ),
          h(
            'div',
            { class: 'why' },
            'A box’s conversation was in it. Started again, an agent carries on from its branch as last brought back, on any node but this one; if this node comes back, its box there is stopped so one task never has two agents.',
          ),
          waits > 0
            ? h(
                'div',
                { class: 'acts' },
                h(
                  'button',
                  { type: 'button', class: 'primary', onclick: () => go('inbox') },
                  'Start them again from the Inbox',
                ),
              )
            : null,
        ),
        h(
          'div',
          { class: 'sec-h' },
          'Boxes it held',
          h('span', { class: 'n' }, String(node.lost.length + node.lostOthers)),
        ),
        node.lost.length > 0 ? h('section', {}, ...node.lost.map(lostBox)) : null,
        node.lostOthers > 0
          ? h(
              'p',
              { class: 'muted' },
              `${counted(node.lostOthers, 'box', 'boxes')} of other people’s, only counted here.`,
            )
          : null,
      ),
    ]
  }

  function environmentPane(one) {
    const said = environmentSaid(one)
    return [
      head(one.project, h('span', { class: `pill ${said.tone}` }, said.word)),
      h(
        'div',
        { class: 'pane-body', 'data-environment': one.project },
        toldLine(),
        h('p', { class: 'muted' }, said.line),
        h(
          'dl',
          { class: 'facts' },
          one.at
            ? [
                h('dt', {}, one.state === 'failed' ? 'Failed' : 'Built'),
                h('dd', {}, one.at.slice(0, 16).replace('T', ' ')),
              ]
            : null,
          one.state === 'ready'
            ? [
                h('dt', {}, 'Held on'),
                h('dd', {}, one.on.length > 0 ? one.on.join(', ') : 'no node up now'),
              ]
            : null,
          h('dt', {}, 'Blueprints'),
          h('dd', {}, one.proposals > 0 ? `${one.proposals} waiting for Apply` : 'none waiting'),
        ),
        h(
          'p',
          { class: 'muted' },
          'A box is made from its project’s environment where one passed its tests at that commit, and starts plain where none did.',
        ),
        // A failed build waits on nobody: whoever manages the server builds it again now, and the server refuses anybody else.
        one.state === 'failed'
          ? data?.manage
            ? h(
                'div',
                { class: 'acts' },
                h(
                  'button',
                  {
                    type: 'button',
                    class: one.proposals > 0 ? 'quiet' : 'primary',
                    'data-act': 'build',
                    onclick: () => buildAgain(one.project),
                  },
                  'Build again',
                ),
              )
            : h('p', { class: 'muted' }, BUILD_AGAIN_IS)
          : null,
        one.proposals > 0
          ? h(
              'div',
              { class: 'acts' },
              h(
                'button',
                { type: 'button', class: 'primary', onclick: () => go('inbox') },
                'Open the blueprint in the Inbox',
              ),
            )
          : one.state === 'none' && data?.manage
            ? h(
                'div',
                { class: 'acts' },
                h(
                  'button',
                  { type: 'button', class: 'quiet', onclick: () => go('setup') },
                  'Work one out in Setup',
                ),
              )
            : null,
      ),
    ]
  }

  function drawPane() {
    const nodes = data?.nodes ?? []
    const environments = data?.environments ?? []
    if (chosen === null && nodes.length > 0) chosen = `node:${nodes[0].name}`
    const node = nodes.find((one) => `node:${one.name}` === chosen) ?? null
    const environment = environments.find((one) => `env:${one.project}` === chosen) ?? null
    if (node !== null) return fill(pane, node.lost !== null ? lostPane(node) : livePane(node))
    if (environment !== null) return fill(pane, environmentPane(environment))
    chosen = nodes[0] ? `node:${nodes[0].name}` : null
    picked = false
    fill(
      pane,
      nodes[0]
        ? nodes[0].lost !== null
          ? lostPane(nodes[0])
          : livePane(nodes[0])
        : [h('div', { class: 'pane-empty' }, 'Choose a node or an environment.')],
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
    /** Read once, for the sidebar's mark, before the screen is ever opened. */
    peek: () => void read(),
  }
}
