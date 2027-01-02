// The five screens of one tree's work, under one head and one row of links. Each
// is drawn from its own reader (`trees.js`), and everything picked is in the address.

import { classOn, el, into, keyed, textIn } from '../dom.js'
import { standing } from './acts.js'
import { nameOf } from './folds.js'
import { button, markIn, markOf } from './make.js'
import { HOME, machineOf, pathOf, TREE_VIEWS, TREE_WORDS, treePlace } from './place.js'
import { checksPart, runPress, standPart } from './tree-checks.js'
import { filesPart, textPart } from './tree-files.js'
import { findingsPart } from './tree-findings.js'
import { mergeBand, reviewsPart } from './tree-reviews.js'
import {
  changesSaid,
  checkGroup,
  checkSaid,
  commitSaid,
  crumbsOf,
  linesSaid,
  listReader,
  overruledSaid,
  RUNNING_MS,
  reviewFor,
  sameTree,
  shortSha,
  standSaid,
  treeOf,
  whySaid,
} from './trees.js'
import { hostsOf } from './work.js'
import { standingOn } from './work-acts.js'

export function treeScreen(ctx, shell) {
  treeSheet()
  const agent = el('a', { class: 'btn', text: 'Open its work' })
  const project = el('a', { class: 'btn', text: 'Open its project' })
  into(shell.acts, agent, project)
  const nav = el('nav', { class: 'tree-nav', attrs: { 'aria-label': 'What to look at' } })
  const links = new Map(
    TREE_VIEWS.map((key) => [key, el('a', { class: 'tree-tab', text: TREE_WORDS[key] })]),
  )
  into(nav, ...links.values())
  shell.head.after(nav)

  const checks = listReader(ctx, 'checks', 'checks', () => ctx.paint())
  const parts = {
    changes: changesPart(ctx, checks),
    commits: commitsPart(ctx),
    checks: checksPart(ctx, checks),
    reviews: reviewsPart(ctx),
    files: folderPart(ctx),
  }
  into(shell.col, ...TREE_VIEWS.map((key) => parts[key].node))
  /** What presses a line, read once there is one to press; and whom it would tell. */
  let lines = null
  let who = null
  /** The agent whose work this is, whose comments on it are drawn over it. */
  let owner = null
  let reading = false
  const unread = el('p', { class: 'quiet', attrs: { role: 'status' } })
  const again = button('Try again', { does: () => readLines() })
  const noLines = into(el('div', { class: 'piece-foot' }), unread, again)
  noLines.hidden = true
  shell.col.prepend(noLines)
  function see(node, path) {
    if (lines !== null) lines.see(node, path, who)
    else if ((who !== null || owner !== null) && !reading) void readLines()
  }
  async function readLines() {
    reading = true
    noLines.hidden = true
    try {
      const { linesOf } = await import('./tree-line.js')
      lines ??= linesOf(ctx)
      into(shell.node, lines.node)
      if (lines.bar.parentNode === null) noLines.after(lines.bar)
      ctx.paint()
    } catch (err) {
      const why = err instanceof Error ? err.message : String(err)
      textIn(unread, `You cannot press a line here: part of this page did not load. ${why}`)
      noLines.hidden = false
    }
  }
  /** The file editor, read once a file is to be edited; and whether Save is pressed here. */
  let editor = null
  let saves = false
  async function edit(tree, path) {
    try {
      const { editorOf } = await import('./tree-edit.js')
      editor ??= editorOf(ctx)
      if (editor.node.parentNode === null) into(shell.node, editor.node)
      editor.open({ tree, path, saves })
    } catch (err) {
      const why = err instanceof Error ? err.message : String(err)
      textIn(unread, `You cannot edit a file here: part of this page did not load. ${why}`)
      noLines.hidden = false
    }
  }
  let was = null
  let now = null

  return {
    node: shell.node,
    title: shell.title,
    /** The key that merges, runs or sends what this screen is for. */
    press: () => parts[now?.view]?.press?.(),
    close() {
      if (was === null) return
      for (const part of Object.values(parts)) part.close()
      checks.close()
      lines?.close()
      editor?.close()
      noLines.hidden = true
      reading = false
      was = null
    },
    update({ store, rows, place, now: at }) {
      now = place
      const tree = treeOf(place)
      const on = machineOf(ctx)
      if (was === null || was.on !== on || !sameTree(was.tree, tree)) {
        for (const part of Object.values(parts)) part.close()
        checks.close()
        lines?.close()
        editor?.close()
      }
      if (was === null || was.path !== pathOf(place)) shell.scroll.scrollTop = 0
      was = { on, tree, path: pathOf(place) }
      const host = hostsOf(store, HOME).find((one) => one.project === tree.project) ?? null
      const row = tree.of === '' ? null : (rows.find((one) => one.id === tree.of) ?? null)
      const name = tree.of === '' ? tree.project : (row?.name ?? nameOf(tree.of))
      textIn(shell.title, name)
      agent.hidden = tree.of === ''
      agent.setAttribute('href', pathOf({ ...HOME, task: tree.of }))
      project.setAttribute('href', pathOf({ ...HOME, view: 'project', project: tree.project }))
      for (const [key, link] of links) {
        const on = key === place.view
        link.setAttribute('href', pathOf(treePlace(place, tree, key)))
        link.classList.toggle('on', on)
        if (on) link.setAttribute('aria-current', 'page')
        else link.removeAttribute('aria-current')
      }
      for (const key of TREE_VIEWS) parts[key].node.hidden = key !== place.view
      const reads = ['changes', 'checks'].includes(place.view)
      if (reads) {
        checks.open(tree)
        const page = checks.held()
        const going = page !== null && (page.running !== null || page.waiting !== '')
        checks.fresh(at, going ? RUNNING_MS : undefined)
      }
      // Only its own agent, and only where this page may message it.
      who =
        row?.kind === 'task' && standing(row, 'steer', ctx.session()).kind === 'yes'
          ? { row, sha: place.view === 'commits' ? place.at : '' }
          : null
      owner = row?.kind === 'task' ? row : null
      lines?.comments(owner)
      // A file is saved where this device may change the project's files.
      saves = host !== null && standingOn(host, 'save', ctx.session()).kind === 'yes'
      const said = parts[place.view].update({
        see,
        // Only where this device may save: there is nothing else to do in the editor.
        edit: saves ? (path) => void edit(tree, path) : undefined,
        tree,
        place,
        host,
        row,
        now: at,
        page: reads ? checks.held() : null,
        failed: checks.failed(),
      })
      const head = said?.tree ?? checks.held()?.tree ?? null
      textIn(
        shell.sub,
        [tree.of === '' ? '' : tree.project, head?.branch ?? '']
          .filter((one) => one !== '')
          .join(', '),
      )
    },
  }
}

/** The line that says why there is nothing, and the press that asks again. */
function noneLine(reader) {
  const node = el('div', { class: 'piece-foot' })
  const said = el('p', { class: 'quiet', attrs: { role: 'status' } })
  const retry = button('Try again', { does: () => reader.again() })
  into(node, said, retry)
  return {
    node,
    /** `words` is what an answer with nothing in it says. */
    update(words) {
      const page = reader.held()
      const why = reader.failed()
        ? 'The machine did not answer.'
        : page === null
          ? 'Loading…'
          : page.why === null
            ? words
            : whySaid(page.why)
      textIn(said, why)
      classOn(said, 'ld-s', page === null && !reader.failed())
      node.hidden = why === ''
      retry.hidden = !(reader.failed() || (page?.why ?? null) !== null)
    },
  }
}

function changesPart(ctx, checks) {
  const node = el('div', { class: 'tree-changes' })
  const changes = listReader(ctx, 'changes', 'files', () => ctx.paint())
  const reviews = listReader(ctx, 'reviews', 'reviews', () => ctx.paint())
  const review = listReader(ctx, 'review', 'threads', () => ctx.paint())
  const band = mergeBand(ctx, () => {
    review.again()
    reviews.again()
  })
  const out = el('a', { class: 'review-link' })
  const aside = el('div', { class: 'aside-checks' })
  const top = el('div', { class: 'stand-row' })
  const stand = standPart()
  const run = runPress(ctx, () => checks.again())
  const list = el('ul', { class: 'checks-short' })
  const all = el('a', { class: 'more', text: 'Every check and its log' })
  into(aside, el('h3', { text: 'Checks' }), into(top, stand.node, run.node), list, all)
  const head = el('p', { class: 'changes-said' })
  const ask = el('a', { class: 'btn', text: 'Ask for a change' })
  // Share from the changes: a link that opens them — changes are what is shared from here.
  let sharing = null
  const made = el('div', { class: 'share-made', attrs: { role: 'region', 'aria-label': 'Shared' } })
  made.hidden = true
  const share = button('Share', {
    does: () => sharing && import('./shares.js').then((m) => m.share(ctx, sharing, made)),
  })
  const none = noneLine(changes)
  const files = filesPart(ctx, () => changes.more(changes.held()?.files.length ?? 0))
  const raised = findingsPart(ctx)
  into(
    node,
    band.node,
    out,
    aside,
    raised.node,
    into(el('div', { class: 'stand-row' }), head, ask, share),
    made,
    none.node,
  )
  into(node, files.node)

  return {
    node,
    press: () => band.press(),
    close() {
      changes.close()
      reviews.close()
      review.close()
      raised.close()
    },
    update(view) {
      const { tree, place, host, row, now, page } = view
      // Nothing reads a project's checkout but as the work of its agents.
      raised.node.hidden = tree.of === ''
      if (tree.of === '') raised.close()
      else raised.update(view)
      changes.open(tree)
      changes.fresh(now)
      reviews.open(tree)
      reviews.fresh(now)
      const held = changes.held()
      const branch = held?.tree?.branch ?? ''
      // The project's own branch is out for nothing: its reviews are their own screen.
      const found = tree.of === '' ? null : reviewFor(reviews.held(), tree, branch)
      if (found === null) review.close()
      else {
        review.open(tree, { number: String(found.number) })
        review.fresh(now)
      }
      band.update({
        tree,
        host,
        page: found === null ? null : review.held(),
        checks: page,
        read: page !== null || view.failed,
      })
      out.hidden = found === null
      if (found !== null) {
        textIn(out, `${found.said} ${found.title}`)
        out.setAttribute('href', pathOf(treePlace(place, tree, 'reviews', `${found.number}`)))
      }
      stand.update(page, now)
      run.update({ tree, host, page })
      all.setAttribute('href', pathOf(treePlace(place, tree, 'checks')))
      keyed(
        list,
        page?.checks ?? [],
        (one) => one.id,
        () => into(el('li'), markOf('idle'), el('span'), el('span', { class: 'quiet' })),
        (item, one) => {
          markIn(item.children[0], checkGroup(one.state))
          textIn(item.children[0].firstChild, '')
          textIn(item.children[1], one.title)
          const said = one.skip === '' ? checkSaid(one, now) : `Does not run here: ${one.skip}`
          textIn(item.children[2], said)
        },
      )
      aside.hidden = view.failed && page === null
      const shared = held?.tree?.shared === true
      none.update(
        shared
          ? 'It works in the project’s own checkout, beside other agents. What is not committed there is nobody’s alone, so only its commits are shown as its own.'
          : '',
      )
      textIn(head, held === null || held.why !== null || shared ? '' : changesSaid(held))
      head.hidden = head.textContent === ''
      ask.hidden = row === null
      ask.setAttribute('href', pathOf({ ...HOME, task: tree.of }))
      // Changes are what is shared from here, on by default; a project's own checkout is no task's.
      share.hidden = tree.of === ''
      sharing = tree.of === '' ? null : { task: tree.of, document: null, changes: true }
      files.update({
        tree,
        kind: 'diff',
        asked: {},
        // The one chosen in the Agents side's CHANGES: opened, and brought into view.
        wanted: place.at,
        files: held?.files ?? [],
        next: held === null ? 0 : held.all - held.files.length,
        key: held?.tree?.head ?? '',
        see: view.see,
        edit: view.edit,
      })
      return held
    },
  }
}

function commitsPart(ctx) {
  const node = el('div', { class: 'tree-commits' })
  const commits = listReader(ctx, 'commits', 'commits', () => ctx.paint())
  const one = listReader(ctx, 'commit', 'files', () => ctx.paint())
  const all = el('div')
  const none = noneLine(commits)
  const list = el('ul', { class: 'cks' })
  const more = button('Show older ones', { does: () => commits.more(commits.held()?.next ?? 0) })
  into(all, none.node, list, more)
  const open = el('div', { class: 'commit' })
  const back = el('a', { class: 'btn', text: 'All its commits' })
  const title = el('h3')
  const meta = el('p', { class: 'quiet' })
  const said = el('p')
  const why = noneLine(one)
  const files = filesPart(ctx, () => one.more(one.held()?.files.length ?? 0))
  into(open, back, title, meta, said, why.node, files.node)
  into(node, all, open)

  return {
    node,
    close() {
      commits.close()
      one.close()
    },
    update({ tree, place, now, see }) {
      commits.open(tree)
      const page = commits.held()
      const sha = /^[0-9a-f]{40}$/.test(place.at) ? place.at : ''
      all.hidden = sha !== ''
      open.hidden = sha === ''
      if (sha === '') {
        one.close()
        commits.fresh(now)
        const rows = page?.commits ?? []
        none.update(rows.length === 0 ? 'There are none.' : '')
        keyed(
          list,
          rows,
          (row) => row.sha,
          () => {
            const item = el('li', { class: 'ck' })
            const words = el('div')
            into(words, into(el('b'), el('a')), el('span', { class: 'q2' }))
            into(item, el('code', { class: 'sha' }), words)
            return into(item, el('span', { class: 'k-add' }), el('span', { class: 'k-del' }))
          },
          (item, row) => {
            const [short, words, add, del] = item.children
            textIn(short, shortSha(row.sha))
            const link = words.firstChild.firstChild
            textIn(link, row.subject)
            link.setAttribute('href', pathOf(treePlace(place, tree, 'commits', row.sha)))
            textIn(words.lastChild, commitSaid(row, now))
            textIn(add, linesSaid(row.added, '+'))
            textIn(del, linesSaid(row.removed, '−'))
          },
        )
        more.hidden = (page?.next ?? null) === null
        more.disabled = commits.reading()
        return page
      }
      one.open(tree, { sha })
      const held = one.held()
      const row = held?.commit ?? null
      back.setAttribute('href', pathOf(treePlace(place, tree, 'commits')))
      textIn(title, row?.subject ?? shortSha(sha))
      textIn(meta, row === null ? '' : `${shortSha(sha)}, ${commitSaid(row, now)}`)
      meta.hidden = row === null
      textIn(said, row === null ? '' : changesSaid({ ...held, tree: null }))
      said.hidden = row === null
      why.update('')
      files.update({
        tree,
        kind: 'diff',
        asked: { sha },
        files: held?.files ?? [],
        next: held === null ? 0 : held.all - held.files.length,
        key: sha,
        see,
      })
      return page
    },
  }
}

function folderPart(ctx) {
  const node = el('div', { class: 'tree-files' })
  const folder = listReader(ctx, 'folder', 'entries', () => ctx.paint())
  const crumbs = el('p', { class: 'crumbs' })
  const none = noneLine(folder)
  const list = el('ul', { class: 'entries' })
  const more = button('', { does: () => folder.more(folder.held()?.entries.length ?? 0) })
  const text = textPart(ctx, () => ctx.paint(), 'It is empty.', true)
  const again = button('Read it again', { does: () => text.reader.again() })
  let editing = null
  const edit = button('Edit', { does: () => editing?.() })
  const acts = into(el('div', { class: 'stand-row' }), again, edit)
  into(node, crumbs, none.node, list, more, acts, text.node)

  const sizeSaid = (n) =>
    n === null
      ? ''
      : n < 1_000
        ? `${n} bytes`
        : n < 1_000_000
          ? `${Math.round(n / 1_000)} KB`
          : `${(n / 1_000_000).toFixed(1)} MB`

  return {
    node,
    close() {
      folder.close()
      text.reader.close()
    },
    update({ tree, place, now, see, edit: editIt }) {
      const { at } = place
      const isFile = at !== '' && !at.endsWith('/')
      editing = editIt === undefined ? null : () => editIt(at)
      edit.hidden = editing === null
      const linkTo = (to) => pathOf(treePlace(place, tree, 'files', to))
      keyed(
        crumbs,
        [{ name: tree.project, at: '' }, ...crumbsOf(at)],
        (one) => one.at,
        () => el('a'),
        (link, one) => {
          textIn(link, one.name)
          link.setAttribute('href', linkTo(one.at))
          if (one.at === at) link.setAttribute('aria-current', 'page')
          else link.removeAttribute('aria-current')
        },
      )
      text.node.hidden = !isFile
      acts.hidden = !isFile
      list.hidden = isFile
      if (isFile) {
        folder.close()
        none.node.hidden = true
        more.hidden = true
        text.reader.open({ tree, kind: 'file', asked: { path: at }, end: false })
        text.update()
        see(text.body, at)
        return null
      }
      text.reader.close()
      folder.open(tree, { path: at.replace(/\/$/, '') })
      folder.fresh(now)
      const page = folder.held()
      const rows = page?.entries ?? []
      none.update(rows.length === 0 ? 'It is empty.' : '')
      keyed(
        list,
        rows,
        (one) => `${at}${one.name}`,
        () => into(el('li'), el('span', { class: 'entry' }), el('span', { class: 'quiet' })),
        (item, one) => {
          const [name, said] = item.children
          const opens = one.what === 'folder' || one.what === 'file'
          if (opens && name.firstElementChild === null) name.replaceChildren(el('a'))
          if (!opens && name.firstElementChild !== null) name.replaceChildren()
          const shown = one.what === 'folder' ? `${one.name}/` : one.name
          textIn(opens ? name.firstElementChild : name, shown)
          if (opens) name.firstElementChild.setAttribute('href', linkTo(`${at}${shown}`))
          const word = { link: 'a link, not followed', other: 'not a file' }[one.what]
          textIn(said, word ?? sizeSaid(one.size))
        },
      )
      const rest = (page?.all ?? 0) - rows.length
      more.hidden = rest <= 0
      more.disabled = folder.reading()
      textIn(more.querySelector('.btn-words'), `Show ${rest} more`)
      return null
    },
  }
}

/** `tree.css`, linked once by the first of its screens to open: never with the page. */
export function treeSheet() {
  if (globalThis.document?.querySelector('.tree-sheet') !== null) return
  const attrs = { rel: 'stylesheet', href: '/assets/next/tree.css' }
  into(document.head, el('link', { class: 'tree-sheet', attrs }))
}

/** The links to a tree's screens on a project's page; its checks' own line has theirs. */
export function treeLinks() {
  const node = el('p', { class: 'tree-links' })
  const links = new Map(
    TREE_VIEWS.filter((key) => key !== 'checks').map((key) => [
      key,
      el('a', { class: 'btn', text: TREE_WORDS[key] }),
    ]),
  )
  into(node, ...links.values())
  return {
    node,
    update(place, tree) {
      for (const [key, link] of links)
        link.setAttribute('href', pathOf(treePlace(place, tree, key)))
    },
  }
}

/**
 * A project's own checks on its page (`project-screen.js`), in `fold`: how they stand on its one
 * line, and opened, each one that runs here, then those that do not, a reason said once.
 */
export function projectChecks(ctx, fold) {
  treeSheet()
  const checks = listReader(ctx, 'checks', 'checks', () => ctx.paint())
  const note = el('p', { class: 'quiet' })
  const list = el('ul', { class: 'cks' })
  const skipped = el('div', { class: 'cks-off' })
  const run = runPress(ctx, () => checks.again())
  const all = el('a', { class: 'btn', text: 'Logs' })
  into(fold.body, note, list, skipped, into(el('div', { class: 'pf-acts' }), run.node, all))
  return {
    update(host, place, now) {
      const tree = { project: host.project, of: '' }
      checks.open(tree)
      const held = checks.held()
      const going = held !== null && (held.running !== null || held.waiting !== '')
      checks.fresh(now, going ? RUNNING_MS : undefined)
      const page = checks.held()
      const is = page === null ? null : standSaid(page)
      // What is red is named on the line itself; anything else it says waits for the press.
      const red = is?.group === 'fail'
      const line = is === null ? (checks.failed() ? 'No answer' : 'Loading…') : is.word
      fold.say(red && is.said !== '' ? is.said.replace(/\.$/, '') : line, is?.group ?? 'idle')
      const said = [
        page === null && checks.failed() ? 'The machine did not answer.' : '',
        is === null || red || is.group === 'pass' ? '' : is.said,
        page === null || page.waiting === '' ? '' : whySaid(page.waiting),
        page === null || page.trouble === '' ? '' : `It did not run: ${page.trouble}`,
        overruledSaid(page?.overruled ?? null, now),
      ]
      textIn(note, said.filter(Boolean).join(' '))
      note.hidden = note.textContent === ''
      run.update({ tree, host, page })
      const rows = page?.checks ?? []
      keyed(
        list,
        rows.filter((one) => one.skip === ''),
        (one) => one.id,
        () => {
          const words = el('div')
          into(words, el('b'), el('span', { class: 'q2' }))
          return into(el('li', { class: 'ck' }), markOf('idle'), words)
        },
        (item, one) => {
          const [mark, words] = item.children
          markIn(mark, checkGroup(one.state))
          textIn(mark.firstChild, '')
          textIn(words.children[0], one.title)
          textIn(words.children[1], checkSaid(one, now))
          classOn(words.children[1], 'is-bad', one.required && checkGroup(one.state) === 'fail')
        },
      )
      const off = new Map()
      for (const one of rows)
        if (one.skip !== '') off.set(one.skip, [...(off.get(one.skip) ?? []), one.title])
      keyed(
        skipped,
        [...off],
        ([why]) => why,
        () => into(el('p', { class: 'quiet' }), el('b'), el('span')),
        (item, [why, names]) => {
          textIn(item.firstChild, names.join(', '))
          textIn(item.lastChild, ` not run here: ${why.replace(/[.\s]+$/, '')}.`)
        },
      )
      all.setAttribute('href', pathOf(treePlace(place, tree, 'checks')))
    },
  }
}
