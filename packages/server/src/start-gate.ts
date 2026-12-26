import type { EventInput } from '@tade/core/event-input'
import type { Rights } from '@tade/forges-core'
import { startRefusal } from './grants.ts'
import type { People } from './home.ts'
import type { Mode } from './people.ts'

// What a Tade Server asks at the moment an agent's box is made (design §7.2,
// §17 phase 6): may this user start work in this project, from where it was
// begun, and — for a change, in a team — may they write to the repository it
// touches. Asked by the server, never by a model, and never read from what a
// request says: the user is whose Tade starts it, the channel is the thread
// the task was attached to (`conversation_attached`), and what they may do in
// the repository is the forge's answer about their linked account.
//
// **Write access is the forge's word about the person, asked as the App.**
// A user is somebody on GitHub only by an identity linked to them
// (`github:<login>`, `people.yaml`), never by a name in a message. Somebody
// with none is told to link one; a forge that could not say is a refusal too,
// because a check nobody could run is not a check that passed.
//
// **Who is not asked, and why.** Personal mode has one user, who installed
// the App on the repositories it pushes to. In a team, the owner holds the
// machine and the App alike, and the owner's Tade also runs the server's own
// work — its schedules, its watches, what was carried over — which names
// nobody to ask about; so the owner is not asked either. Every other user is,
// for every change. Answers, research and investigations push nothing, so
// they are asked about grants alone.
//
// Every decision on a team's server is a journal line (`access_checked`):
// who, which project, the repository and login asked about, the forge's
// answer and whether it started — what an audit asks first.

/** The kinds of task that change code, and so are asked about write access. */
const CHANGES = new Set(['change', undefined])

export interface StartAsk {
  people: People
  mode: Mode
  owner: string
  /** Whose Tade starts it. */
  user: string
  /** `project/name`. */
  task: string
  /** The task's kind, as its file says; no kind is a change, as a task always was. */
  kind?: string | undefined
  /** Where it was begun (`<integration>:<place>`), or null for anywhere else. */
  channel: string | null
  /**
   * The repository it works in, as its forge names it, and how to ask what
   * somebody may do there; a problem where its forge could not be placed;
   * null where it has no repository on a forge (a folder with no remote).
   */
  repo: () => Promise<StartRepo>
}

/** A repository on a forge and how to ask about it; a problem placing it; null for none. */
export type StartRepo =
  { name: string; rights(login: string): Promise<Rights> } | { problem: string } | null

export interface StartDecision {
  /** Why it does not start, in words; null where it does. */
  refused: string | null
  /**
   * The sign-in that would answer the refusal, where one would (`link-providers.ts`): a member
   * with no GitHub account linked is asked to connect one, and the task waits on it.
   */
  needs?: 'github'
  /** The journal line saying so, on a team's server; null where nothing was asked worth writing. */
  line: EventInput | null
}

/** The GitHub logins linked to a user (`github:<login>`). */
export function githubLogins(people: People, user: string): string[] {
  const person = people.users.find((one) => one.id === user)
  return (person?.linked ?? [])
    .filter((one) => one.startsWith('github:'))
    .map((one) => one.slice('github:'.length))
}

/** Decide whether a box may be made for a task, and what the journal says of it. */
export async function decideStart(ask: StartAsk): Promise<StartDecision> {
  const project = ask.task.split('/')[0] ?? ''
  const line = (detail: Record<string, unknown>, refused: string | null): EventInput => ({
    type: 'access_checked',
    actor: 'system',
    for: ask.user,
    task: ask.task,
    project,
    detail: { ...detail, started: refused === null, ...(refused ? { refused } : {}) },
  })
  const granted = startRefusal(ask.people, ask.mode, ask.user, project, ask.channel)
  if (granted !== null)
    return {
      refused: granted,
      line: ask.mode === 'team' ? line({ asked: 'grant', channel: ask.channel }, granted) : null,
    }
  if (ask.mode !== 'team' || ask.user === ask.owner || !CHANGES.has(ask.kind))
    return { refused: null, line: null }
  const repo = await ask.repo()
  if (repo === null) return { refused: null, line: line({ asked: 'grant' }, null) }
  if ('problem' in repo) {
    const why = `whether ${ask.user} may write to ${project}'s repository could not be asked (${repo.problem}), so the change does not start`
    return { refused: why, line: line({ asked: 'write' }, why) }
  }
  const logins = githubLogins(ask.people, ask.user)
  if (logins.length === 0) {
    const why = `${ask.user} has no GitHub account linked, so whether they may write to ${repo.name} cannot be asked: connect one (the Connect GitHub button, or You › Accounts on the desk)`
    return {
      refused: why,
      needs: 'github',
      line: line({ asked: 'write', repo: repo.name, needs: 'github' }, why),
    }
  }
  const said: string[] = []
  for (const login of logins) {
    const rights = await repo.rights(login)
    if (rights.kind === 'known' && (rights.can === 'write' || rights.can === 'admin'))
      return {
        refused: null,
        line: line({ asked: 'write', repo: repo.name, login, can: rights.can }, null),
      }
    said.push(
      rights.kind === 'known'
        ? `${login} may ${rights.can === 'none' ? 'do nothing' : 'only read'}`
        : `${login}: ${rights.said}`,
    )
  }
  const why = `${ask.user} may not write to ${repo.name} (${said.join('; ')}), so the change does not start: somebody with write access asks for it`
  return { refused: why, line: line({ asked: 'write', repo: repo.name, logins }, why) }
}
