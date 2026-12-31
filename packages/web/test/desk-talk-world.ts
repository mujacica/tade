import type { ChatIn, TalkIn } from '../src/input.ts'
import { NOW } from './fixtures.ts'

// A made-up conversation with Tade for the Desk: two days of it, with every
// kind of line there is. Every name and word in it is invented.

let made = 0

/** One line, `minutes` before now. */
export function said(
  kind: ChatIn['kind'],
  minutes: number,
  text: string,
  over: Partial<ChatIn> = {},
): ChatIn {
  const at = NOW - Math.round(minutes * 60_000)
  made += 1
  return {
    id: `${new Date(at).toISOString()}#${made}`,
    at,
    kind,
    from: kind === 'asked' ? 'dev_7f3a9c21' : '',
    text,
    tool: '',
    outcome: '',
    call: null,
    streaming: false,
    ...over,
  }
}

export function used(
  tool: string,
  minutes: number,
  input: Record<string, unknown>,
  outcome: ChatIn['outcome'] = 'ok',
  result = 'done',
): ChatIn {
  return said('tool', minutes, '', {
    tool,
    outcome,
    call:
      outcome === 'running'
        ? { id: `call_${minutes}`, input, result: null }
        : { id: `call_${minutes}`, input, result },
  })
}

/** What Tade was asked in threads, among what was typed to it here. */
export function threadLines(): ChatIn[] {
  const cut = { key: 'topic:c0t24', channel: '#releases', title: 'Cutting the 2.4 tag' }
  return [
    said('asked', 40, 'What needs me?'),
    said('reply', 39, 'Nothing: both agents are working.'),
    said('asked', 21, 'Is the 2.4 tag safe to cut today?', {
      inThread: { ...cut, title: null, fresh: true },
    }),
    used('tade_status', 20.8, { project: 'parcel-api' }),
    said('reply', 20, 'Yes: CI is green on it, and nothing waits on review.'),
    said('asked', 6, 'And who tells support?', {
      from: 'you',
      inThread: { ...cut, fresh: false },
    }),
    said('reply', 5, 'Nobody yet. I can write them a note.'),
  ]
}

/** The two days, oldest first. */
export function deskLines(): ChatIn[] {
  return [
    said('asked', 1_530, 'What is left before the audit log export can ship?', { from: 'you' }),
    used('tade_status', 1_529.8, { project: 'parcel-api' }),
    said(
      'reply',
      1_529,
      'Two things:\n\n1. The export writes one file per day, and the nightly job still expects one per week.\n2. Nobody has checked it against a year of data.\n\nI set `parcel-api/audit-log-export` aside until you choose.',
    ),
    said('asked', 62, 'Morning. What happened overnight?'),
    said('tade', 61.9, 'told the orchestrator: 3 agents finished, 2 are waiting for you'),
    used('tade_status', 61.8, { project: 'every project' }),
    used('tade_logs', 61.6, { task: 'signal-bot/emoji-fix' }),
    used('Bash', 61.5, { command: 'git log --oneline --since=yesterday | head -40' }),
    used('Read', 61.4, { file: 'CHANGELOG.md' }),
    used('Bash', 61.3, { command: 'gh run list --limit 5' }, 'failed', 'could not reach the forge'),
    said(
      'reply',
      60,
      'Quiet night. **signal-bot/emoji-fix** and **pantry-app/scan-speed** merged. Two agents wait for you:\n\n- `webhook-retries` wants to install a package.\n- `camera-crash` asks which iOS versions to support.\n\nThe rest are working.',
    ),
    said(
      'asked',
      31,
      'Here is what the checkout looks like on my phone. The total is off the edge.',
      {
        files: [
          { id: '1760000000000-1-0', name: 'checkout.png', picture: true },
          { id: '1760000000000-1-1', name: 'session.har', picture: false },
        ],
      },
    ),
    used('tade_steer', 30.5, {
      task: 'harbor-web/checkout-form',
      words: 'The total is off the edge',
    }),
    said(
      'reply',
      30,
      'I see it: the row has a fixed width of 420 px. I told `checkout-form` to fix it, and to add a test at 390 px.',
    ),
    said(
      'tade',
      24,
      'told the orchestrator: harbor-web/checkout-form says the total now wraps under the label at 390 px, and that the same fixed width is in three other places: the gift card row, the delivery estimate and the saved addresses. It asks whether to change those too, as they are outside what it was asked to do.',
    ),
    said('suggestion', 23, 'refund-emails is ready to merge', { ask: 'Merge refund-emails' }),
    said('problem', 12, 'the provider answered 529 (busy), and was asked again'),
    said('asked', 4, 'Change those three too. And is anything about to hit a limit?', {
      from: 'you',
    }),
    used('tade_steer', 3.9, { task: 'harbor-web/checkout-form', words: 'Change those three too' }),
    said(
      'reply',
      3,
      'Told it. On limits:\n\n| Plan | Used | Starts over |\n|---|---|---|\n| 5 hours | 62% | in 2 h |\n| week | 38% | in 3 d |\n\nNothing is close.',
    ),
  ]
}

/** The conversation as the window hands it over. */
export function deskTalk(over: Partial<TalkIn> = {}): TalkIn {
  return {
    lines: deskLines(),
    rev: 'b0',
    busy: false,
    since: null,
    whose: '',
    mine: true,
    earlier: false,
    known: [],
    ...over,
  }
}

/** A long conversation: `n` lines, a question and an answer in turn, a minute apart. */
export function manyLines(n: number): ChatIn[] {
  return Array.from({ length: n }, (_, at) =>
    at % 2 === 0
      ? said('asked', n - at, `Question ${at}: what about number ${at}?`)
      : said(
          'reply',
          n - at,
          `Answer ${at}. ${'It is a line of words about the work that was done. '.repeat(1 + (at % 7))}`,
        ),
  )
}
