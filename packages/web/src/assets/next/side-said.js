// What a closed section of a project's side says is in it, where the rows do not already carry it:
// its newest document, how many lines its changes come to, and how many folders it has. Read from
// the same answers the open sections are, the first time the side shows a project, and again only
// every `SAID_MS` while it does. Never on the first visit's own read.

import { docPath } from './docs.js'
import { machineOf } from './place.js'
import { treePath } from './tree-words.js'
import { linesSaid } from './trees.js'

/** How old a closed section's words may be: an open one reads its own, more often. */
const SAID_MS = 60_000

/** A project's documents: how many, and the newest by name. */
export function docsSaid(body) {
  if (!Array.isArray(body?.documents) || body.why !== null) return null
  const [first] = body.documents
  const n = body.all ?? body.documents.length
  if (n === 0 || first === undefined) return { n: 0, said: 'None yet', none: true }
  return { n, said: `Newest: ${first.title?.words || first.name}`, none: false }
}

/** Its changes: how many files, and the lines over all of them. */
export function changesSaid(body, base) {
  if (!Array.isArray(body?.files) || body.why !== null) return null
  if (body.all === 0) return { n: 0, said: 'None', none: true }
  const lines = [linesSaid(body.added, '+'), linesSaid(body.removed, '−')].filter(Boolean)
  return { n: body.all, said: [...lines, base].filter(Boolean).join(' '), none: false }
}

/** What is at its top: how many folders, or files where it has none. */
export function filesSaid(body) {
  if (!Array.isArray(body?.entries) || body.why !== null) return null
  if (body.all === 0) return { n: null, said: 'Empty', none: true }
  // Only a part of it came: how many folders are in the rest is not known.
  if (body.all > body.entries.length) return { n: null, said: `${body.all} in it`, none: false }
  const folders = body.entries.filter((one) => one.what === 'folder').length
  const [n, word] = folders > 0 ? [folders, 'folder'] : [body.all, 'file']
  return { n: null, said: `${n} ${word}${n === 1 ? '' : 's'}`, none: false }
}

/** Said where the read came to nothing, so that a silent section is never taken for an empty one. */
const UNREAD = { n: null, said: 'Could not be read', none: false, unread: true }

/** The words for the project shown; `drawn` is called as each comes. */
export function sideSaid(ctx, drawn) {
  let project = null
  let on = ''
  let at = 0
  let said = {}

  async function read(key, path, words) {
    const asked = `${on} ${project}`
    let came = null
    let why = ''
    try {
      const answer = await ctx.ask('GET', path)
      if (answer?.status === 200) came = words(answer.body)
      else why = `The machine answered ${answer?.status ?? 'nothing'}.`
    } catch (err) {
      why = err instanceof Error ? err.message : String(err)
    }
    if (asked !== `${on} ${project}`) return
    // One that could not be read leaves what was last said of it.
    said[key] = came ?? said[key] ?? { ...UNREAD, why }
    drawn()
  }

  return {
    /** What one section says, or null where nobody knows yet. */
    of: (key) => said[key] ?? null,
    update(view) {
      if (view.project !== project || on !== machineOf(ctx)) {
        project = view.project
        on = machineOf(ctx)
        said = {}
      } else if (Date.now() - at < SAID_MS) return
      at = Date.now()
      const base = view.branch?.base ? `vs ${view.branch.base.replace(/^origin\//, '')}` : ''
      // Opening one that could not be read says what went wrong.
      void read('docs', docPath('list', { from: '0', of: `p:${project}` }), docsSaid)
      void read('changes', treePath(view.tree, 'changes', { from: '' }), (body) =>
        changesSaid(body, base),
      )
      void read('files', treePath(view.tree, 'folder', { path: '', from: '' }), filesSaid)
    },
  }
}
