import { machineLabel, printable } from '@tade/core'
import type { Answer, Held, RemoteLink } from '@tade/remotes-core'
import type { AnswerThere, CameThere, MachineIn, WebAnswersThere } from '@tade/web'
import { NotSent, pressThere } from './press-there.ts'

// The window's half of a command on another machine answered from a page here
// (`@tade/web`'s `answer-there.ts`, which decides everything before this): the
// answer sent as that machine's own `answer`, over the link this machine holds
// there as its owner, and asked about with its one key until that machine says
// what came of it (`pressThere`).
//
// Only a link this machine holds: one that links here is not in `held`, and is
// never asked anything of this. The other machine's own gate decides, and its
// journal keeps the link it came by and, beside it, who pressed and where.

export interface AnswersThereDeps {
  /** The link to a machine now, or null where this machine holds none. */
  reach(machine: string): { link: RemoteLink; live: boolean } | null
  /** What each link holds of its machine, as last heard. */
  held(): readonly Held[]
  /** What this machine is called there. */
  here?: () => string
  /** How long one answer is asked about; `PRESS_MS` unless said. */
  within?: number
}

export function answersThereFor(deps: AnswersThereDeps): WebAnswersThere {
  const heldOf = (machine: string) => deps.held().find((one) => one.remote === machine) ?? null
  return {
    at(machine) {
      const reach = deps.reach(machine)
      if (reach === null) return null
      const projection = heldOf(machine)?.projection ?? null
      return { live: reach.live, tasks: projection?.tasks ?? [] }
    },
    send: async (answer) => {
      const { machine } = answer
      let tries = 0
      try {
        const got = await pressThere({
          machine,
          reach: (name) => deps.reach(name),
          path: '/api/act/answer',
          // That machine's own revision, read again at every try; the rest is this press.
          body: () => {
            tries += 1
            return bodyOf(answer, heldOf(machine)?.projection?.fresh.rev ?? 0, deps.here)
          },
          ...(deps.within === undefined ? {} : { within: deps.within }),
        })
        // Turned away at its door now: the tries before this one may have been let in.
        if (tries > 1 && (got.status === 401 || got.status === 403)) return notKnown(machine)
        return cameOf(got, machine)
      } catch (err) {
        if (err instanceof NotSent) {
          return { came: 'not', said: `${printable(err.message)}, so nothing was done there.` }
        }
        // Not known, and so is anything that broke on the way: it may have arrived.
        return notKnown(machine)
      }
    },
  }
}

const notKnown = (machine: string): CameThere => ({
  came: 'unknown',
  said: `${machine} has not said what came of it. It may have been done there, so it is not sent again.`,
})

function bodyOf(answer: AnswerThere, rev: number, here: () => string = machineLabel) {
  return {
    task: answer.task,
    was: answer.was,
    key: answer.key,
    rev,
    approval: answer.approval,
    allow: answer.allow,
    pressed: { machine: here(), device: answer.device },
  }
}

/** What that machine's answer means: done, or why it did nothing. */
function cameOf(answer: Answer, machine: string): CameThere {
  const body = typeof answer.body === 'object' && answer.body !== null ? answer.body : {}
  const said = 'said' in body && typeof body.said === 'string' ? printable(body.said) : ''
  const error = 'error' in body ? body.error : null
  if (answer.status === 200) {
    // It says itself whether it did it: a yes with nothing done is not done.
    const did = !('did' in body) || body.did !== false
    return {
      came: did ? 'done' : 'not',
      said: `${machine}: ${said || (did ? 'done' : 'not done')}`,
    }
  }
  if (answer.status === 400) {
    return { came: 'not', said: `${machine} did not take it. Update Tade there.` }
  }
  if (answer.status === 404 && error === 'no_such') {
    return {
      came: 'not',
      said: `${machine} takes no answer from another screen, or that is not there any more.`,
    }
  }
  return { came: 'not', said: `${machine}: ${said || `it answered ${answer.status}`}` }
}

/** `rows`, each marked where a page here may answer what that machine's agents wait on. */
export function answerableIn(
  rows: readonly MachineIn[],
  there: Pick<WebAnswersThere, 'at'>,
): MachineIn[] {
  return rows.map((one) =>
    one.way === 'to' && there.at(one.name)?.live === true ? { ...one, answers: true } : one,
  )
}
