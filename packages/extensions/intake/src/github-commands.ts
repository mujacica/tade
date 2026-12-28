import { createHash } from 'node:crypto'
import {
  type IntakeCandidate,
  intakeHash,
  intakeKey,
  intakePrompt,
  intakeTitle,
  newerRevision,
} from '@tade/core'
import type { ExtensionWatch, WatchContext } from '@tade/extensions-core'
import { object, string, Unreachable } from '@tade/extensions-core'
import { ForgeError, type TicketRemark } from '@tade/forges-core'
import { type ForgePlace, forgeAt } from '@tade/status'

// `/tade <prompt>` written on an issue or a pull request, as work that arrives
// from outside this machine (Tade Server design §8.3).
//
// **The same door as a labelled issue, and nothing of its own past selecting.**
// A look on a clock, rung sooner by the repository's `issue_comment` webhook;
// each command a finding with the comment's own id; and then the owner's grant
// for `github`, `propose`, the queue and the approval that every source goes
// through (`add-intake-source`). What is here answers only what selects a
// comment, who asked, and whether it still stands.
//
// - **The project's own repository**, out of its checkout's `origin`, as the
//   labelled-issue watch reads it, and no input that could point elsewhere.
// - **The command, which must be said.** Required input, `/tade` the
//   suggestion: a watch that needed nothing could be turned on by pressing
//   enter, and this one reads every comment in a repository.
// - **A comment that begins with it**, as its first word — never one that
//   mentions it, which is what quoting somebody's command looks like.
// - **The commenter is the requester**, because writing the command is the act
//   that asked, and GitHub names the author of a comment. The grant's `from`
//   list decides; an app's comment is refused there by actor (`requester.bot`).
//
// **GitHub's word about the commenter's role is not read.** The design says the
// commenter needs write access; the owner's grant is the authority on this
// machine (`intakeDecision`), and a collaborator is not thereby allowed to start
// agents on somebody else's subscription. The grant names logins, so it is
// already at least that narrow — a second rule beside it would be two answers
// to one question.
//
// **What the agent is given is the prompt alone, verbatim**, in its context
// file under the material heading, with where it was written; the issue's own
// words are the agent's to read there, as anybody's.
//
// **A server answers where it was asked, and a laptop never does** (`reply`).
// Only as the server's GitHub App, alone (`Forge.answer`): where somebody is
// signed in the forge refuses, so a local Tade's GitHub door keeps no way back.
// Only past the owner's `reply` for `github`, only to a command whose author
// the grant allowed (a rule's refusal is never answered), and only Tade's four
// answers (`INTAKE_ANSWERED`): taken on, with the task's desk link where
// `names` allows it; the review when one opens; finished; declined. Never an
// agent's words. The answer is a new comment on the issue, so the command's
// own revision — the comment's `updated_at` — does not move, and it never
// begins with anything but Tade's sentence, written by an app the grant
// refuses by actor anyway.

/** What this suggests be typed, and nothing defaults to it. */
export const SUGGESTED_COMMAND = '/tade'

/** How many comments one look reads: the newest movement first, and the rest named. */
export const MOST_REMARKS = 100

const INPUT = object(
  {
    command: string(
      `the word a comment must begin with to be taken in — "${SUGGESTED_COMMAND}" is the suggestion. Required: there is no "any comment"`,
    ),
  },
  ['command'],
)

/** `acme/api#412/c901`: the comment, on the issue or review it was written on. */
function externalIdOf(remark: TicketRemark): string {
  return `${remark.on.repo}#${remark.on.number}/c${remark.id}`
}

/** `github:acme/api#412/c901:2026-…`, pulled apart again: by index, since a revision has colons. */
export function commandRefOf(
  key: string,
): { repo: string; number: number; id: string; revision: string } | null {
  const first = key.indexOf(':')
  const second = key.indexOf(':', first + 1)
  if (first < 0 || second < 0) return null
  const found = /^([^/\s]+\/[^#\s]+)#(\d+)\/c(\S+)$/.exec(key.slice(first + 1, second))
  const revision = key.slice(second + 1)
  return found?.[1] && found[2] && found[3] && revision
    ? { repo: found[1], number: Number(found[2]), id: found[3], revision }
    : null
}

/** The prompt a comment carries, or null where it does not begin with the command. */
export function promptOf(body: string, command: string): string | null {
  const text = body.trimStart()
  if (!text.startsWith(command)) return null
  const rest = text.slice(command.length)
  // The command as a word of its own: `/tadeX` is somebody else's.
  if (rest !== '' && !/^\s/.test(rest)) return null
  const prompt = rest.trim()
  return prompt === '' ? null : prompt
}

async function placeOf(ctx: WatchContext): Promise<ForgePlace> {
  const place = await forgeAt(ctx.watching.root, {
    exec: ctx.exec,
    fetch: ctx.fetch,
    env: ctx.env,
    apps: ctx.apps?.() ?? [],
    now: ctx.now,
  })
  if ('problem' in place) {
    throw new Error(
      `${ctx.watching.name} has no GitHub repository to read comments from: ${place.problem}`,
    )
  }
  if (!place.forge.capabilities.tickets) {
    throw new Error(
      `${place.repo} is served by ${place.forge.id}, which cannot be asked about comments`,
    )
  }
  return place
}

function asLookFailed(err: unknown, place: ForgePlace): unknown {
  return err instanceof ForgeError && err.trouble === 'network'
    ? new Unreachable(place.host, err.message)
    : err
}

const VALIDATOR = 'etag:'

export const githubCommands: ExtensionWatch = {
  id: 'github-commands',
  title: 'Commands somebody wrote on GitHub',
  means:
    'takes in each comment on an issue or a pull request in this project’s own repository that begins with the command you name, written by somebody on the list in surfaces.intake — as far as that grant allows it; on a server, where the grant allows replies, its GitHub App answers there that the request was taken on, is up for review, finished or was declined',
  every: '10m',
  about: 'repository',
  intake: 'github',
  network: true,
  doorbell: { source: 'github', events: ['issue_comment'] },
  most: 1,
  input: INPUT,

  async check(ctx) {
    const command = String(ctx.input.command ?? '').trim()
    if (!command) {
      throw new Error(
        'intake.github-commands needs the command a comment must begin with: turn it on with command, and there is no "any comment"',
      )
    }
    const place = await placeOf(ctx)
    const seenAt = new Date(ctx.now()).toISOString()
    const was = ctx.since?.startsWith(VALIDATOR) ? ctx.since.slice(VALIDATOR.length) : null
    let page: Awaited<ReturnType<typeof place.forge.ticketRemarks>>
    try {
      page = await place.forge.ticketRemarks({
        repo: place.repo,
        // What was written before the watch was turned on is not news, and a
        // fixed point keeps the question the same, so the validator matches.
        since: ctx.turnedOn,
        limit: MOST_REMARKS,
        ...(was ? { validator: was } : {}),
      })
    } catch (err) {
      throw asLookFailed(err, place)
    }
    const since = page.validator ? `${VALIDATOR}${page.validator}` : (ctx.since ?? undefined)
    if (page.unchanged) {
      return {
        found: [],
        ...(since ? { since } : {}),
        said: `nothing has been written in ${place.repo} since the last look`,
      }
    }
    const found: { key: string; title: string; intake: IntakeCandidate }[] = []
    for (const remark of page.items) {
      const prompt = promptOf(remark.body, command)
      if (prompt === null) continue
      const candidate = candidateOf(remark, prompt, { project: ctx.watching.name, seenAt })
      found.push({ key: intakeKey(candidate), title: intakeTitle(candidate), intake: candidate })
    }
    return {
      found,
      ...(since ? { since } : {}),
      ...(found.length === 0
        ? {
            said: `no comment in ${place.repo} begins with ${command}${page.more ? `; more was written than one look reads (${MOST_REMARKS})` : ''}`,
          }
        : {}),
    }
  },

  /**
   * Say one of Tade's answers on the issue or review the command was written
   * on, as the server's App (`Forge.answer`) — a transport and nothing else:
   * the sentence and the marker are the outbox's, and a laptop's forge, where
   * somebody is signed in, refuses it.
   */
  async reply(request, ctx) {
    const ref = commandRefOf(request.key)
    if (!ref) throw new Error(`${request.key} is not a comment this watch found`)
    const place = await placeOf(ctx)
    if (ref.repo !== place.repo) {
      throw new Error(`${ref.repo} is not ${place.repo}, which is what ${ctx.watching.name} reads`)
    }
    try {
      const answered = await place.forge.answer(
        { repo: ref.repo, number: ref.number, host: place.host },
        {
          body: request.say,
          // As stable, and says nothing: it is only ever compared with itself.
          mark: ctx.watching.noAttribution
            ? createHash('sha256').update(request.mark).digest('hex')
            : request.mark,
        },
      )
      return { posted: answered.posted, ...(answered.already ? { already: true } : {}) }
    } catch (err) {
      throw asLookFailed(err, place)
    }
  },

  // Tade's own words, neither of which can reach the comment: it is not in
  // the type they take.
  agent: (finding) => {
    const candidate = finding.intake as IntakeCandidate
    return { title: intakeTitle(candidate), prompt: intakePrompt(candidate) }
  },

  /**
   * Whether the comment is still the one the work was made for: there, and
   * not edited since. It may only ever hold, and a comment that cannot be
   * found again — deleted, or this sign-in can no longer see it — holds.
   */
  async recheck(finding, ctx) {
    const command = String(ctx.input.command ?? '').trim()
    const ref = commandRefOf(finding.key)
    if (!ref) return { still: false, because: `${finding.key} is not a comment this watch found` }
    if (!command) {
      return {
        still: false,
        because: `${ref.repo}#${ref.number} cannot be checked without the command the watch selects on`,
      }
    }
    const place = await placeOf(ctx)
    if (ref.repo !== place.repo) {
      return {
        still: false,
        because: `${ref.repo} is not ${place.repo}, which is what ${ctx.watching.name} reads`,
      }
    }
    let page: Awaited<ReturnType<typeof place.forge.ticketRemarks>>
    try {
      page = await place.forge.ticketRemarks({
        repo: place.repo,
        since: ref.revision,
        limit: MOST_REMARKS,
      })
    } catch (err) {
      throw asLookFailed(err, place)
    }
    const now = page.items.find((one) => one.id === ref.id)
    if (!now) {
      return {
        still: false,
        because: `the comment on ${ref.repo}#${ref.number} is not there to read any more, or this sign-in can no longer see it`,
      }
    }
    if (promptOf(now.body, command) === null) {
      return {
        still: false,
        because: `the comment on ${ref.repo}#${ref.number} no longer begins with ${command}`,
      }
    }
    const order = newerRevision('github', now.updatedAt, ref.revision)
    if (order === null) {
      return { still: false, because: `its revisions cannot be ordered: somebody has to say` }
    }
    if (order > 0) {
      return {
        still: false,
        because: `the comment on ${ref.repo}#${ref.number} was edited since the work was made`,
      }
    }
    return { still: true }
  },
}

function candidateOf(
  remark: TicketRemark,
  prompt: string,
  where: { project: string; seenAt: string },
): IntakeCandidate {
  const externalId = externalIdOf(remark)
  return {
    source: 'github',
    externalId,
    revision: remark.updatedAt,
    url: remark.url,
    requester: {
      id: remark.author.login,
      label: `wrote it on ${remark.review ? 'pull request' : 'issue'} ${remark.on.repo}#${remark.on.number}`,
      bot: remark.author.bot,
    },
    from: where.project,
    // The prompt after the command, verbatim: the words that asked, and only
    // those. Material, in the context file, and nowhere Tade speaks.
    verbatim: prompt,
    material: { ref: remark.url || externalId, hash: intakeHash(prompt) },
    attachments: [],
    sourceAt: remark.updatedAt,
    seenAt: where.seenAt,
    correlation: `${externalId}@${remark.updatedAt}`,
  }
}
