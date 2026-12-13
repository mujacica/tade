import type { Button, PlanStep } from '@tade/integrations-core'
import { type Json, obj } from './api.ts'

// What a Jira comment says, both ways. Jira Cloud's v3 API keeps a comment's
// body as the Atlassian Document Format (ADF), a tree of nodes; its webhooks
// have been seen to carry the older wiki markup, a string, instead
// (`ASSUMED` which one a site's webhook sends — both are read).
//
// **In**: the words, plain, with Tade's own mention taken out (it is how the
// person spoke to Tade, not what they said to it), and whether Tade was
// mentioned at all — an ADF `mention` node naming its account, or `[~accountid:…]`
// in wiki markup. Never anything a person's words *say* they are: a mention is
// a node Jira made, carrying an account id.
//
// **Out**: Tade's words as paragraphs; a plan as Jira's own task list, ticked
// where done; a link as a link; and options — a question's, or a message's
// buttons — as a numbered list, with "reply with one of these", since a Jira
// comment holds no button. The reply naming one is the press (`index.ts`).

/** The plain words of a comment body, ADF or wiki markup, with `me`'s mentions taken out. */
export function wordsOf(body: unknown, me: string): string {
  if (typeof body === 'string') return wikiWords(body, me)
  const lines: string[] = []
  walk(obj(body), me, lines)
  return lines
    .join('')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

/** Whether a comment body mentions `me`. */
export function mentions(body: unknown, me: string): boolean {
  if (typeof body === 'string') return body.includes(`[~accountid:${me}]`)
  const seen: Json[] = []
  collect(obj(body), seen)
  return seen.some((node) => node.type === 'mention' && obj(node.attrs)?.id === me)
}

function wikiWords(text: string, me: string): string {
  return text
    .replaceAll(`[~accountid:${me}]`, '')
    .replace(/\[~accountid:([^\]]+)\]/g, '@$1')
    .replace(/[ \t]{2,}/g, ' ')
    .trim()
}

/** Every node of a tree, depth first. */
function collect(node: Json | null, into: Json[]): void {
  if (node === null) return
  into.push(node)
  for (const child of Array.isArray(node.content) ? node.content : []) collect(obj(child), into)
}

const BLOCKS = new Set([
  'paragraph',
  'heading',
  'blockquote',
  'codeBlock',
  'panel',
  'rule',
  'taskItem',
  'decisionItem',
])

function walk(node: Json | null, me: string, out: string[]): void {
  if (node === null) return
  const type = node.type
  if (type === 'text') {
    if (typeof node.text === 'string') out.push(node.text)
    return
  }
  if (type === 'hardBreak') {
    out.push('\n')
    return
  }
  if (type === 'mention') {
    const attrs = obj(node.attrs)
    if (attrs?.id === me) return
    const text = typeof attrs?.text === 'string' ? attrs.text : `@${String(attrs?.id ?? '')}`
    out.push(text.startsWith('@') ? text : `@${text}`)
    return
  }
  if (type === 'emoji') {
    const attrs = obj(node.attrs)
    const said = typeof attrs?.text === 'string' ? attrs.text : attrs?.shortName
    if (typeof said === 'string') out.push(said)
    return
  }
  if (type === 'inlineCard' || type === 'blockCard') {
    const url = obj(node.attrs)?.url
    if (typeof url === 'string') out.push(url)
    if (type === 'blockCard') out.push('\n\n')
    return
  }
  if (type === 'listItem') {
    const inner: string[] = []
    for (const child of Array.isArray(node.content) ? node.content : []) walk(obj(child), me, inner)
    out.push(`- ${inner.join('').trim().replace(/\n+/g, '\n  ')}\n`)
    return
  }
  for (const child of Array.isArray(node.content) ? node.content : []) walk(obj(child), me, out)
  if (typeof type === 'string' && BLOCKS.has(type)) out.push('\n\n')
  else if (type === 'bulletList' || type === 'orderedList' || type === 'taskList') out.push('\n')
}

/** What Tade says, as one ADF document. */
export interface Writing {
  text: string
  /** Somebody to let know, by their account id: a mention at its start. */
  mention?: string
  plan?: readonly PlanStep[]
  /** Links: a button's `url`. */
  links?: readonly { label: string; url: string }[]
  /** What a reply may pick: a question's options, or buttons that press something. */
  options?: readonly { label: string }[]
}

let localIds = 0
const localId = (): string => `tade-${(++localIds).toString(36)}`

/** Text as ADF paragraphs: a blank line between two, a line break inside one. */
function paragraphs(text: string): Json[] {
  return text
    .split(/\n{2,}/)
    .filter((one) => one.trim() !== '')
    .map((one) => ({
      type: 'paragraph',
      content: one
        .split('\n')
        .flatMap((line, at) => [
          ...(at > 0 ? [{ type: 'hardBreak' }] : []),
          ...(line === '' ? [] : [{ type: 'text', text: line }]),
        ]),
    }))
}

/** One ADF document saying what Tade says. */
export function documentOf(writing: Writing): Json {
  const content: Json[] = paragraphs(writing.text)
  if (writing.mention) {
    const mention = { type: 'mention', attrs: { id: writing.mention } }
    const first = content[0]
    if (first && Array.isArray(first.content))
      first.content = [mention, { type: 'text', text: ' ' }, ...first.content]
    else content.unshift({ type: 'paragraph', content: [mention] })
  }
  if (writing.plan && writing.plan.length > 0) {
    content.push({
      type: 'taskList',
      attrs: { localId: localId() },
      content: writing.plan.map((step) => ({
        type: 'taskItem',
        attrs: { localId: localId(), state: step.state === 'done' ? 'DONE' : 'TODO' },
        content: [
          {
            type: 'text',
            text: step.content,
            ...(step.state === 'dropped' ? { marks: [{ type: 'strike' }] } : {}),
          },
          ...(step.state === 'doing' ? [{ type: 'text', text: ' (doing now)' }] : []),
        ],
      })),
    })
  }
  if (writing.options && writing.options.length > 0) {
    content.push({
      type: 'orderedList',
      content: writing.options.map((one) => ({
        type: 'listItem',
        content: [{ type: 'paragraph', content: [{ type: 'text', text: one.label }] }],
      })),
    })
    content.push({
      type: 'paragraph',
      content: [{ type: 'text', text: 'Reply with one of these.', marks: [{ type: 'em' }] }],
    })
  }
  if (writing.links && writing.links.length > 0) {
    content.push({
      type: 'paragraph',
      content: writing.links.flatMap((one, at) => [
        ...(at > 0 ? [{ type: 'text', text: ' · ' }] : []),
        { type: 'text', text: one.label, marks: [{ type: 'link', attrs: { href: one.url } }] },
      ]),
    })
  }
  if (content.length === 0) content.push({ type: 'paragraph', content: [] })
  return { type: 'doc', version: 1, content }
}

/** A message's buttons, split: the ones that open a page, and the ones a reply picks. */
export function buttonsOf(buttons: readonly Button[] | undefined): {
  links: { label: string; url: string }[]
  options: { label: string; value: string; action: string }[]
} {
  const links: { label: string; url: string }[] = []
  const options: { label: string; value: string; action: string }[] = []
  for (const one of buttons ?? []) {
    if (one.url !== undefined) {
      if (!links.some((have) => have.url === one.url))
        links.push({ label: one.label, url: one.url })
    } else options.push({ label: one.label, value: one.value, action: one.action })
  }
  return { links, options }
}
