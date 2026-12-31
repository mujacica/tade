import { printable, type Thread } from '@tade/core/pure'
import type { CalledState, ThreadsFacts } from '../frame.ts'
import type { Hit } from '../hits.ts'
import { MARK_TONES } from '../model.ts'
import type { Skin } from '../skin.ts'
import { type Pointer, Row } from '../ui.ts'
import { type OwnerShown, ownerName } from './owner-marks.ts'
import { shortened } from './text.ts'

// Who is in a thread, as its info says it (`i` on an open thread): which orchestrator
// answers in it and owns its channel, and which agents its lines came from or went
// to — its own, a task made or filed in it, one steered from it — each with how it
// stands now. Every line in a thread says who said it; this says who was there.
//
// Pure, like every region: the facts are handed in (`ThreadsFacts.called`, `owners`).

/** How an agent's state is said beside its name: the agent rows' words. */
const CALLED_WORDS: Readonly<Record<CalledState, string>> = {
  working: '◆ working',
  idle: '◆ idle',
  'needs-you': '? asks you',
  failed: '✗ failed',
  done: '✓ done',
  stopped: '◇ stopped',
  parked: '◇ parked',
  gone: '· gone',
  unknown: '· cannot tell',
}

/** The tone each state is said in: the agent marks' own, and a hint where nothing runs. */
function calledTone(state: CalledState, skin: Skin): (text: string) => string {
  if (state === 'gone' || state === 'unknown') return skin.hint
  return skin[MARK_TONES[state]]
}

/** What an agent is, beside its name: a thread's own, or a task's. */
function calledKind(task: string, thread: Pick<Thread, 'key'>): string {
  if (task.startsWith('here/'))
    return thread.key === `topic:${task.slice(5)}` ? 'its own' : 'thread'
  if (task.startsWith('chats/')) return 'chat'
  return 'task'
}

/**
 * The info rows under an open thread's head: whose it is, then each agent it called with
 * its state, at most `most` of them and the rest counted. With one orchestrator every channel
 * is Tade's, so nothing says so.
 */
export function threadInfoRows(
  thread: Pick<Thread, 'key' | 'agents'>,
  facts: Pick<ThreadsFacts, 'called'>,
  owner: OwnerShown | null,
  width: number,
  skin: Skin,
  pointer: Pointer,
  most = 6,
): { text: string; hits: Hit[] }[] {
  const out: { text: string; hits: Hit[] }[] = []
  // Who answers is the row above; whose the channel is is said only where it could be another's.
  if (owner !== null)
    out.push(
      new Row(width, skin, pointer)
        .space()
        .text('channel of ', skin.hint)
        .text(shortened(ownerName(owner), Math.max(4, width - 14)), skin.busy)
        .build(),
    )
  const agents = thread.agents
  if (agents.length === 0) {
    out.push(
      new Row(width, skin, pointer)
        .space()
        .text('no agent was called from here', skin.hint)
        .build(),
    )
    return out
  }
  for (const task of agents.slice(0, most)) {
    const state = facts.called?.get(task) ?? 'unknown'
    const word = CALLED_WORDS[state]
    const kind = calledKind(task, thread)
    const room = Math.max(4, width - word.length - kind.length - 8)
    out.push(
      new Row(width, skin, pointer)
        .space(3)
        .text(shortened(printable(task), room), skin.you)
        .space(2)
        .text(kind, skin.hint)
        .right((r) => r.text(word, calledTone(state, skin)).space())
        .build(),
    )
  }
  if (agents.length > most)
    out.push(
      new Row(width, skin, pointer)
        .space(3)
        .text(`+ ${agents.length - most} more`, skin.hint)
        .build(),
    )
  return out
}
