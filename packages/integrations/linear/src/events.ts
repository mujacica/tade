import type { ConversationRef, Envelope } from '@tade/integrations-core'

// What Linear delivers to an agent, read into envelopes
// (`@tade/integrations-core`): an `AgentSessionEvent` webhook (Linear's schema,
// `AgentSessionEventWebhookPayload`, read 2026-12-10) — `created` when somebody
// delegates an issue to Tade or mentions it, `prompted` when they say more in
// the session, with a `stop` signal on the prompt when they press Stop.
//
// **A conversation is an agent session**: its place is the session's issue
// (what the issue is moved on), its thread the session. **The author is
// Linear's**: the session's `creatorId` — "the human user responsible", the
// delegating person even where an automation did the delegating for them — or
// the prompt's `userId`, as `<organization>:<user>`. A session nobody is
// responsible for (an automation's, for nobody) has no author and is never
// heard: work is never started on nobody's word.
//
// **What it is about is material, beside the words** (`Envelope.about`):
// Linear's own `promptContext` — the issue, its comments and the team's
// guidance, formatted for an agent — or, where it sent none, the issue's
// identifier, title, link and description. Bounded, like everything a stranger
// can write.
//
// Anything else that reaches `/hooks/linear` (an `Issue` or a `Comment` for
// intake's watch) is not a conversation, and reads as nothing here. **That is
// how a label or a state transition starts work** (design §8.2): the delivery
// rings intake's Linear watch (`extensions/intake/src/linear.ts`), which reads
// who applied the label or made the move out of the issue's history, and the
// owner's grant decides — a transition, never a state, deduplicated by
// `intakeKey`.
//
// **Unproven, because only a real workspace can show it**: which field holds
// the words of a mention made in a reply — `agentActivity` on `created` where
// Linear sends one, else the session's root `comment` (`ASSUMED`); and what a
// prompt carries when the person picks one of an elicitation's options (its
// label, `ASSUMED`, which `index.ts` matches against what it asked).

/** The most of an issue's description, or of Linear's prompt context, that is carried. */
export const ABOUT_MOST = 8_000

type Json = Record<string, unknown>

const str = (value: unknown): string | null =>
  typeof value === 'string' && value !== '' ? value : null

const obj = (value: unknown): Json | null =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Json) : null

const bounded = (text: string) =>
  text.length > ABOUT_MOST ? `${text.slice(0, ABOUT_MOST - 1)}…` : text

/** The issue an event's session is on: its id and its team's, where it is on one. */
export interface IssueOf {
  id: string
  team: string | null
}

/** One event read: its envelope, and the issue its session is on. */
export interface SessionRead {
  envelope: Envelope
  issue: IssueOf | null
}

/** What a session is about, for the person's orchestrator to read beside their words. */
export function aboutOf(payload: Json, session: Json): string | undefined {
  const issue = obj(session.issue)
  const named = [str(issue?.identifier), str(issue?.title)].filter(Boolean).join(' ')
  const head = named
    ? `Linear issue ${named}${str(issue?.url) ? ` — ${str(issue?.url)}` : ''}`
    : null
  const context = str(payload.promptContext)
  const description = str(issue?.description)
  const body = context ?? description
  const about = [head, body ? bounded(body) : null].filter(Boolean).join('\n\n')
  return about === '' ? undefined : about
}

/**
 * An `AgentSessionEvent`, read; null for anything that is not a person
 * speaking to Tade in a session.
 */
export function sessionEnvelope(payload: Json): SessionRead | null {
  if (payload.type !== 'AgentSessionEvent') return null
  const session = obj(payload.agentSession)
  const id = str(session?.id)
  const organization = str(payload.organizationId) ?? str(session?.organizationId)
  if (session === null || id === null || organization === null) return null
  const issueId = str(session.issueId) ?? str(obj(session.issue)?.id)
  const issue = issueId
    ? {
        id: issueId,
        team: str(obj(session.issue)?.teamId) ?? str(obj(obj(session.issue)?.team)?.id),
      }
    : null
  const at: ConversationRef = { integration: 'linear', place: issueId ?? id, thread: id }
  const author = (user: string) => ({ id: `${organization}:${user}` })
  const app = str(payload.appUserId)
  const action = str(payload.action)
  const activity = obj(payload.agentActivity)
  if (action === 'created') {
    const creator = str(session.creatorId) ?? str(obj(session.creator)?.id)
    if (creator === null || creator === app) return null
    const prompt = obj(activity?.content)
    const text = str(prompt?.body) ?? str(obj(session.comment)?.body) ?? ''
    const about = aboutOf(payload, session)
    return {
      envelope: {
        kind: 'message',
        id: `${id}/created`,
        at,
        author: author(creator),
        text,
        external: str(activity?.id) ?? str(session.commentId) ?? id,
        direct: true,
        ...(about === undefined ? {} : { about }),
      },
      issue,
    }
  }
  if (action !== 'prompted' || activity === null) return null
  const activityId = str(activity.id)
  const user = str(activity.userId) ?? str(obj(activity.user)?.id)
  if (activityId === null || user === null || user === app) return null
  if (activity.signal === 'stop')
    return { envelope: { kind: 'stop', id: activityId, at, author: author(user) }, issue }
  const body = obj(activity.content)?.body
  if (typeof body !== 'string') return null
  return {
    envelope: {
      kind: 'message',
      id: activityId,
      at,
      author: author(user),
      text: body,
      external: activityId,
      direct: true,
    },
    issue,
  }
}
