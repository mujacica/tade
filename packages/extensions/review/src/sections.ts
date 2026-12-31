// One section of a review's description that an extension keeps
// (`extensions/core/src/describe.ts`), put between two marks and nowhere else:
// what a person or an agent wrote around it is never touched, whatever they
// edited since. Pure.
//
// The marks are comments, so nobody reading the page sees them, and they name
// the section rather than who keeps it: a project may keep Tade's name out.

const begin = (id: string) => `<!-- ${id}:begin -->`
const end = (id: string) => `<!-- ${id}:end -->`

/** Trailers alone, as git reads a message's last paragraph: what has to stay last. */
const TRAILERS = /^(?:[A-Za-z][A-Za-z0-9-]*: \S.*(?:\r?\n|$))+\s*$/

/**
 * A description with one section put in, brought up to date or, with nothing
 * to say, taken out. A new one goes at the end, above the trailers. One whose
 * marks somebody broke is left as it is: where it ends would be a guess, and a
 * guess takes away their words.
 */
export function withSection(body: string, id: string, markdown: string): string {
  const from = body.indexOf(begin(id))
  const to = body.indexOf(end(id), Math.max(0, from))
  if (from < 0 !== to < 0) return body
  const said = markdown.trim()
  const block = `${begin(id)}\n${said}\n${end(id)}`
  if (from >= 0) {
    const after = body.slice(to + end(id).length)
    if (said !== '') return body.slice(0, from) + block + after
    return body.slice(0, from).replace(/(?:\r?\n){1,2}$/, '') + after
  }
  if (said === '') return body
  if (body.trim() === '') return block
  const gap = [...body.trimEnd().matchAll(/\r?\n\r?\n/g)].at(-1)
  const at = gap ? gap.index + gap[0].length : 0
  const tail = body.slice(at)
  if (TRAILERS.test(tail)) return `${body.slice(0, at)}${block}\n\n${tail}`
  return `${body.replace(/\s+$/, '')}\n\n${block}`
}
