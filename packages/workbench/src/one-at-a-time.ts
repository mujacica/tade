// One thing done to one subject at a time, in the order it was asked for.
//
// A decision is checked, carried out and only then written down, so a second
// one that arrives in between reads the subject as undecided. On 2 December two
// machines' orchestrators decided one proposal 439 ms apart, "leave" and
// "steer", and both were carried out and written down. What waits here reads
// what became of the first, and is refused by the same check that let it by.

/** What is being done now, by the object that holds the subjects and the subject's name. */
const doing = new WeakMap<object, Map<string, Promise<unknown>>>()

/**
 * Do `what` once nothing else is being done to `subject` of `held`. However the
 * one before came out is told to whoever asked for it, and never to this one.
 */
export async function oneAtATime<T>(
  held: object,
  subject: string,
  what: () => Promise<T>,
): Promise<T> {
  const here = doing.get(held) ?? new Map<string, Promise<unknown>>()
  doing.set(held, here)
  const before = here.get(subject)
  const mine = (async () => {
    if (before) await Promise.allSettled([before])
    return what()
  })()
  here.set(subject, mine)
  try {
    return await mine
  } finally {
    if (here.get(subject) === mine) here.delete(subject)
  }
}
