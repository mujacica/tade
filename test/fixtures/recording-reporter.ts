import {
  type Attributes,
  type Carried,
  noReporter,
  type Reporter,
  type Span,
  type Trouble,
  type Work,
} from '../../packages/telemetry/src/index.ts'

// A reporter that sends nothing and remembers everything (`add-reporter`):
// what was timed, with what, what happened inside it and whether every span
// that started ended — and the trouble it was handed. What a test of a call
// site reads, where the real reporter over a sink would be reading Sentry's
// envelopes rather than the call site's choices.

export interface Timed {
  work: Work
  about: Attributes
  inside: Timed[]
  wrong: unknown[]
  ended: boolean
}

export function recording(opts: { carry?: Carried | null } = {}): {
  reporter: Reporter
  timed: Timed[]
  troubles: Trouble[]
} {
  const timed: Timed[] = []
  const troubles: Trouble[] = []
  const spanOf = (work: Work, into: Timed[]): Span => {
    const one: Timed = { work, about: {}, inside: [], wrong: [], ended: false }
    into.push(one)
    return {
      about: (attributes) => Object.assign(one.about, attributes),
      inside: (what) => spanOf(what, one.inside),
      wrong: (error) => one.wrong.push(error),
      end: () => {
        one.ended = true
      },
      carry: () => opts.carry ?? null,
    }
  }
  return {
    reporter: {
      ...noReporter(),
      id: 'recording',
      on: true,
      doing: (work) => spanOf(work, timed),
      trouble: (trouble) => troubles.push(trouble),
    },
    timed,
    troubles,
  }
}
