import type { ConversationRef, Envelope } from '@tade/integrations-core'
import { mentions, wordsOf } from './adf.ts'
import { type Json, obj } from './api.ts'

// What Jira delivers, read into envelopes (`@tade/integrations-core`): the
// webhooks a site's admin points at the server's door (Jira › System ›
// WebHooks, events `comment_created` and `jira:issue_updated`, with a secret).
//
// **A conversation is an issue**: its place is the site, its thread the
// issue's id — never its key, which changes when the issue moves project.
//
// - **A comment** is somebody's words on it: said to Tade where it mentions
//   Tade's account (`direct`), a reply in the thread where it does not.
// - **Assigning the issue to Tade's account** is giving it the work, as
//   delegating is in Linear: a message with no words of its own, the issue
//   beside it as what it is about.
// - **Assigning it away from Tade** is taking the work back: a stop.
//
// **The author is Jira's**: the comment's `author`, or the webhook's `user`
// who changed the assignee — `<site host>:<accountId>`, never anything the
// words say. Tade's own comments and changes are never heard as somebody's.
//
// **What it is about is material, beside the words** (`Envelope.about`): the
// issue's key, summary, link and description, bounded.
//
// **Unproven, because only a real site can show it** (`ASSUMED`): whether a
// webhook's comment body is ADF or wiki markup (both are read); that the
// assignee's change item carries account ids in `from`/`to`; that the
// webhook's `changelog.id` is the id `GET …/changelog` lists it under.

/** The most of an issue's description that is carried. */
export const ABOUT_MOST = 8_000

const str = (value: unknown): string | null =>
  typeof value === 'string' && value !== ''
    ? value
    : typeof value === 'number'
      ? String(value)
      : null

const bounded = (text: string) =>
  text.length > ABOUT_MOST ? `${text.slice(0, ABOUT_MOST - 1)}…` : text

/** Where Tade is on a site: its host, and the account it comments as. */
export interface Here {
  host: string
  site: string
  me: string
}

/** What an issue is, for the person's orchestrator to read beside their words. */
export function aboutOf(issue: Json | null, here: Here): string | undefined {
  if (issue === null) return undefined
  const fields = obj(issue.fields)
  const key = str(issue.key)
  const head = [key, str(fields?.summary)].filter(Boolean).join(' ')
  const link = key ? ` — ${here.site}/browse/${key}` : ''
  const description = fields ? wordsOf(fields.description ?? '', here.me) : ''
  const about = [head ? `Jira issue ${head}${link}` : '', description ? bounded(description) : '']
    .filter(Boolean)
    .join('\n\n')
  return about === '' ? undefined : about
}

/** A comment on an issue as the message it is, or null where it is Tade's own or not a comment. */
export function commentEnvelope(
  comment: Json | null,
  issue: Json | null,
  here: Here,
): Extract<Envelope, { kind: 'message' }> | null {
  const id = str(comment?.id)
  const issueId = str(issue?.id)
  const author = str(obj(comment?.author)?.accountId)
  if (comment === null || id === null || issueId === null || author === null) return null
  if (author === here.me) return null
  const direct = mentions(comment.body, here.me)
  const about = direct ? aboutOf(issue, here) : undefined
  return {
    kind: 'message',
    id: `comment:${id}`,
    at: conversation(here, issueId),
    author: { id: `${here.host}:${author}` },
    text: wordsOf(comment.body, here.me),
    external: id,
    direct,
    ...(about === undefined ? {} : { about }),
  }
}

export function conversation(here: Here, issue: string): ConversationRef {
  return { integration: 'jira', place: here.host, thread: issue }
}

/** An assignee change, as the work given to Tade or taken back; null for any other change. */
export function assignedEnvelope(
  issue: Json | null,
  changelog: Json | null,
  by: string | null,
  here: Here,
): Envelope | null {
  const issueId = str(issue?.id)
  const history = str(changelog?.id)
  if (issueId === null || history === null || by === null || by === here.me) return null
  const items = Array.isArray(changelog?.items) ? changelog.items : []
  const change = items
    .map((one) => obj(one))
    .find((one) => one?.fieldId === 'assignee' || one?.field === 'assignee')
  if (!change) return null
  const from = str(change.from)
  const to = str(change.to)
  const at = conversation(here, issueId)
  const author = { id: `${here.host}:${by}` }
  if (to === here.me && from !== here.me) {
    const about = aboutOf(issue, here)
    const id = `assigned:${issueId}:${history}`
    return {
      kind: 'message',
      id,
      at,
      author,
      text: '',
      external: id,
      direct: true,
      ...(about === undefined ? {} : { about }),
    }
  }
  if (from === here.me && to !== here.me)
    return { kind: 'stop', id: `unassigned:${issueId}:${history}`, at, author }
  return null
}

/** One webhook delivery, read: the envelope it is, or null for anything that is not one. */
export function deliveryEnvelope(payload: Json, here: Here): Envelope | null {
  const event = payload.webhookEvent
  if (event === 'comment_created')
    return commentEnvelope(obj(payload.comment), obj(payload.issue), here)
  if (event === 'jira:issue_updated')
    return assignedEnvelope(
      obj(payload.issue),
      obj(payload.changelog),
      str(obj(payload.user)?.accountId),
      here,
    )
  return null
}
