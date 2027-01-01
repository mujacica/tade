// Copy link: `@tade/core`'s `addressPath` again (`desk-links.test.ts`), at the
// linked Server's address where the machine says one (`you.link`), else here.

import { itemIdOf } from './inbox.js'
import { docOf } from './place.js'

const part = encodeURIComponent
const LETTER = { task: 't', document: 'd', inbox: 'i', finding: 'f', thread: 'c' }

export function addressOf(of) {
  const task = (of.task ?? '').split('/').map(part).join('/')
  const said =
    of.kind === 'task' ? task : of.kind === 'document' ? `${task}/${part(of.name)}` : part(of.key)
  return `/${LETTER[of.kind]}/${said}`
}

export function linkOf(store, of, origin = location.origin) {
  const at = store?.you?.link
  return `${at?.base ?? origin}${addressOf(of)}${at?.m ? `?m=${part(at.m)}` : ''}`
}

/** `of` is an address, or `{ row }` for an Inbox row (`itemOf`); another machine's has none here. */
export async function copyLink(ctx, of) {
  if (of.row && itemIdOf(of.row).startsWith('there:'))
    return ctx.announce('Its link is on the machine it is on: open it there.')
  const link = linkOf(ctx.store(), of.row ? itemOf(of.row) : of)
  try {
    await navigator.clipboard.writeText(link)
    ctx.announce('Link copied.')
  } catch (refused) {
    ctx.announce(`This browser did not let it be copied: ${refused?.message}. It is ${link}.`)
  }
}

/** An Inbox row's: a document's own, else the fold's key (`waitingAddressed`). */
export function itemOf(row) {
  const doc = docOf(row.id)
  return doc
    ? { kind: 'document', ...doc }
    : { kind: 'inbox', key: row.waiting?.key ?? itemIdOf(row) }
}
