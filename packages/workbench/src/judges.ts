import { type Door, type Holds, type Leaving, NotSent } from '@tade/core'
import { makeJevJudge } from '@tade/judge-jev'
import { makeScriptedJudge } from '@tade/judge-scripted'
import { type Judge, JudgeError, type JudgeOptions, type MakeJudge } from '@tade/judges-core'

// The judges there are, by name: the one registry every call site goes
// through, so adding a judge is an implementation and a line here — never a
// `new` somewhere that assumed there was only ever Jev.
//
// `scripted` is here on purpose and is never chosen for anybody: a judge that
// answers from a table is what tests, demos and `--safe` use, and a review
// that always passes is worse than no review at all, so whoever wants it names
// it.
//
// **One that asks somebody else asks the door first** (`@tade/core`'s
// `outside-door.ts`), at every ask, and there is no other way to be handed one.

const JUDGES: Readonly<Record<string, MakeJudge>> = {
  jev: makeJevJudge,
  scripted: makeScriptedJudge,
}

/** A judge by name, asking `door` before each ask, or the reason there is none called that. */
export function makeJudge(name: string, options: JudgeOptions, door: Door): Judge {
  const make = JUDGES[name]
  if (!make) {
    throw new Error(`there is no judge called ${name} (there is ${Object.keys(JUDGES).join(', ')})`)
  }
  const judge = make(options)
  if (!judge.capabilities.remote) return judge
  return {
    id: judge.id,
    capabilities: judge.capabilities,
    ready: () => judge.ready(),
    verify: () => judge.verify(),
    async ask(request) {
      const why = await door.why(toJudge(judge, request.about))
      // Refused whatever is asked about it, until somebody changes a link.
      if (why) throw new JudgeError(new NotSent(why).message, { cannotAnswer: true })
      return judge.ask(request)
    },
  }
}

/** What an ask of a judge is, as the door is told it; naming no project is said as that. */
export function toJudge(judge: Pick<Judge, 'id'>, about: Holds | undefined): Leaving {
  return { ...(about ?? { projects: [] }), to: { service: `the judge ${judge.id}` } }
}
