import type { ConversationPlace } from '@tade/app/wire/conversation'
import {
  conversationCopies,
  type MachineNamed,
  OneConversation,
  SharedConversation,
  STARTING_WAITED_AT_MOST_MS,
  TurnHeld,
} from '@tade/harnesses-core'
import type { Orchestrator } from '@tade/orchestrator'

// The orchestrator's conversation made one on every machine, once it has
// started (`@tade/harnesses-core`'s `one-conversation.ts`): its record, the
// copies this home keeps of the other machines', and the gate around each of
// its turns. For whatever holds the home — the window or `tade serve` — the
// same, so the two can never keep the conversation in two ways.
//
// Only on a harness that can (`capabilities.conversation.replicate`); on any
// other each machine keeps a conversation of its own, as it always did.
//
// **A turn asked for while the records are still read is held**, and goes once
// they are: the orchestrator takes words before this has finished, and one
// answered meanwhile asked no other machine for its turn, so the conversation
// split. Reading them whole took 18 to 207 s with two records of 650 MB and
// more (3 December); from what was kept of the last read it takes under a
// second, and only a record that was not kept, or is not what was kept, is
// read whole and said (`ConversationRecord.opening`). It is held past the link
// too: at a start no link is up yet, so down and not yet dialled look alike,
// and the gate tells them apart after.

const READING = 'this machine is still reading the conversation after its start'

/**
 * Its conversation shared, or nothing where its harness keeps one per machine.
 * What it could not open is written down and it runs as a conversation of
 * this machine's alone.
 */
export async function shareConversation(
  started: Orchestrator,
  place: ConversationPlace,
  cwd: string,
  waitedAtMost = STARTING_WAITED_AT_MOST_MS,
  newer?: (session: string, from: MachineNamed) => void,
): Promise<OneConversation | null> {
  const replica = started.replica
  if (!replica) {
    place.use(null)
    return null
  }
  // Set before anything is awaited: what came while it was starting is told at once.
  let read: (one: OneConversation | null) => void = () => {}
  const reading = new Promise<OneConversation | null>((resolve) => {
    read = resolve
  })
  let said = false
  started.useTurns({
    before: async (wait) => {
      if (!wait) throw new TurnHeld(READING)
      if (!said) place.say(`Waiting: ${READING}, and this goes once it is read.`)
      said = true
      const one = await within(reading, waitedAtMost)
      if (one === 'late') {
        place.say(
          `${READING}, for longer than a turn waits: this turn runs here, apart from the other machines.`,
        )
        return
      }
      // Null where it could not be opened: the turn is this machine's alone.
      await one?.before(true)
    },
    after: async () => {},
  })
  try {
    const one = await opened(started, place, cwd, replica, newer)
    started.useTurns(one)
    place.use(one)
    read(one)
    return one
  } catch (err) {
    started.useTurns(null)
    throw err
  } finally {
    read(null)
  }
}

async function within<T>(promise: Promise<T>, ms: number): Promise<T | 'late'> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<'late'>((resolve) => {
    timer = setTimeout(() => resolve('late'), ms)
    timer.unref?.()
  })
  try {
    return await Promise.race([promise, late])
  } finally {
    clearTimeout(timer)
  }
}

async function opened(
  started: Orchestrator,
  place: ConversationPlace,
  cwd: string,
  replica: NonNullable<Orchestrator['replica']>,
  newer?: (session: string, from: MachineNamed) => void,
): Promise<OneConversation> {
  // The conversation it talks in now: a fresh one is kept apart from the one
  // before on every machine, and one another machine went on in is followed.
  const session = started.session
  const shared = new SharedConversation({
    home: place.home,
    me: place.me(),
    harness: started.harness,
    format: replica.format,
    record: await replica.recordFor(session, cwd),
    session,
    ...(newer ? { newer } : {}),
    take: (lines, leaf) => replica.take(session, cwd, lines, leaf),
    warn: (text) => place.warn(text),
    say: (text) => place.say(text),
    ...(place.records ? { records: place.records } : {}),
  })
  // The machines it already keeps a copy of, so a hub that restarted takes
  // their turns in before anybody asks it anything.
  await shared.known(await conversationCopies(place.home))
  return new OneConversation({
    shared,
    hub: () => place.hub(),
    reload: () => started.reload(),
    say: (text) => place.say(text),
    warn: (text) => place.warn(text),
    took: (settled) => place.took(settled),
    now: () => place.now(),
    clock: (at) => place.clock(at),
  })
}
