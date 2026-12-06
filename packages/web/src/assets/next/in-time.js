// A read the Desk waits on, with a deadline: past it the screen says the machine
// did not answer in time and offers to ask again, rather than waiting for ever.
//
// **Only for reads.** A press that is cut off may still have been carried out,
// so it keeps its own answer for "no answer came" (`deliver`, `unheard`) and is
// never given up on here.

/** How long a screen waits for a read before it says why it stopped. */
export const ANSWER_MS = 20_000

/** What is said of a read that gave up. */
export const LATE = 'The machine did not answer in time.'

/**
 * `ask(method, path, body, signal)` with a deadline: the answer, or `{ status: 0,
 * body: null, late: true }` once `ms` have gone by. `later` and `unlater` are the
 * clock, handed in for tests.
 */
export async function askInTime(
  ask,
  path,
  ms = ANSWER_MS,
  later = setTimeout,
  unlater = clearTimeout,
) {
  const quit = new AbortController()
  let late = false
  let timer = null
  const deadline = new Promise((done) => {
    timer = later(() => {
      late = true
      quit.abort()
      done({ status: 0, body: null, late: true })
    }, ms)
  })
  try {
    const got = await Promise.race([ask('GET', path, undefined, quit.signal), deadline])
    return late ? { status: 0, body: null, late: true } : got
  } finally {
    unlater(timer)
  }
}

/** Why a read came to nothing, in words: late, not answering, or what the machine said. */
export const readSaid = (answer, sentence) => (answer.late === true ? LATE : sentence(answer))
