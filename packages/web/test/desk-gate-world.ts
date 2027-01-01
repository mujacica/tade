import { type GateLook, type GateStanding, gateRow, gateSays } from '@tade/core'
import type { TaskIn } from '../src/input.ts'
import { NOW, task } from './fixtures.ts'

// Finished work a gate looks at, for the looks at the Desk (`browser-desk.ts`): a
// check under way, one that ended clear and one that ended red. Its rows and its
// messages are worded by the functions that word the real ones.

const ago = (minutes: number) => NOW - minutes * 60_000
const PROJECT = 'signal-bot'
export const GATE_GOING = `${PROJECT}/quiet-hours`
export const GATE_CLEAR = `${PROJECT}/reply-threads`
export const GATE_RED = `${PROJECT}/digest-layout`

const look = (at: number, over: Partial<GateLook>): GateLook => ({
  gate: 'done-gate',
  run: `run-${at}`,
  at,
  since: at,
  step: 'verdict',
  asked: '',
  shots: [],
  ...over,
})
const SHOTS = ['digest-phone-light.png', 'digest-desk-light.png']

/** Each task's looks, as its file keeps them. */
export const GATE_LOOKS: ReadonlyMap<string, readonly GateLook[]> = new Map([
  [
    GATE_GOING,
    [
      look(ago(4), {
        step: 'pictures',
        count: 6,
        since: ago(2),
        asked: 'Let me set hours in which the bot stays quiet.',
      }),
    ],
  ],
  [
    GATE_CLEAR,
    [
      look(ago(20), {
        asked: 'Answer in the thread a message came from.',
        shots: ['threads-desk-light.png'],
        ended: {
          at: ago(14),
          how: 'nothing',
          says: '2 done',
          points: [
            { point: 'answers in the thread', grade: 'done', evidence: '', shot: '' },
            { point: 'says who it answers', grade: 'done', evidence: '', shot: '' },
          ],
        },
      }),
    ],
  ],
  [
    GATE_RED,
    [
      look(ago(12), {
        asked: 'Show the daily digest as one list, newest first, and make it fit a phone.',
        shots: SHOTS,
        ended: {
          at: ago(6),
          how: 'found',
          says: '1 done, 1 looks wrong',
          decides: 'orchestrator',
          points: [
            {
              point: 'fits a phone',
              grade: 'looks wrong',
              evidence: 'The time of each line runs off the right edge at 390px.',
              shot: 'digest-phone-light.png',
            },
            {
              point: 'one list, newest first',
              grade: 'done',
              evidence: 'Eleven lines, the newest at the top.',
              shot: 'digest-desk-light.png',
            },
          ],
        },
      }),
    ],
  ],
])

/** The three agents. `vitals` are another's, so that their rows carry figures beside the gate's words. */
export function gateTasks(vitals: TaskIn['vitals']): TaskIn[] {
  const made = (id: string, minutes: number, over: Partial<TaskIn>) =>
    task({
      id,
      project: PROJECT,
      title: id.slice(PROJECT.length + 1),
      intent: GATE_LOOKS.get(id)?.[0]?.asked ?? '',
      branch: `tade/${id.slice(PROJECT.length + 1)}`,
      createdAt: ago(60),
      movedAt: ago(minutes),
      review: null,
      ...(vitals === undefined ? {} : { vitals }),
      ...over,
    })
  const held = (id: string, state: TaskIn['state'], stands: GateStanding) =>
    made(id, 5, {
      state,
      reason: { kind: 'clause', said: gateSays(stands) },
      // Its agent is there, between turns, where no check is going on.
      mark: state === 'working' ? 'working' : 'idle',
      gate: gateRow(stands, GATE_LOOKS.get(id)?.at(-1)) ?? [],
    })
  const stands = { gate: 'done-gate', run: 'r', at: ago(6), until: null, points: [], shots: null }
  return [
    held(GATE_GOING, 'working', { ...stands, kind: 'checking', says: 'it checks the work' }),
    held(GATE_RED, 'review', {
      ...stands,
      kind: 'red',
      says: '1 done, 1 looks wrong',
      decides: 'orchestrator',
    }),
    made(GATE_CLEAR, 14, {
      state: 'review',
      finished: true,
      reason: { kind: 'clause', said: 'finished' },
    }),
  ]
}
