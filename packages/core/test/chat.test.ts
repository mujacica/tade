import { describe, expect, it } from 'vitest'
import type { AgentPromptInput, TadeEvent } from '../src/index.ts'
import {
  CHATS,
  chatName,
  chatNumberOf,
  chatTaskOf,
  composeAgentPrompt,
  composeChatPrompt,
  decideApproval,
  HERE,
  isChatLane,
  isChatTask,
  isThreadAgent,
  NOTES_FROM_ELSEWHERE,
  nextChatTask,
  placesFrom,
  SEARCH_THREADS_TOLD,
  threadAgentOf,
  threadNamed,
  topicOfAgent,
} from '../src/index.ts'

// Chats: an agent that belongs to no project. What makes one is its id, so
// what is tested here is reading one — and the prompt, whose whole value is
// the things it does not say.

/** A journal line, as thin as the folds here read one. */
function event(at: Partial<TadeEvent>): TadeEvent {
  return {
    seq: 1,
    ts: '2026-01-01T00:00:00.000Z',
    type: 'lane_opened',
    urgency: 'routine',
    task: null,
    lane: null,
    run: null,
    detail: {},
    ...at,
  } as TadeEvent
}

describe('reading a chat out of an id', () => {
  it('tells a chat from a task, and a chat task from its lane', () => {
    expect(isChatTask(`${CHATS}/3`)).toBe(true)
    expect(isChatLane(`${CHATS}/3`)).toBe(false)
    expect(isChatLane(`${CHATS}/3/agent`)).toBe(true)
    expect(isChatTask(`${CHATS}/3/agent`)).toBe(false)
    expect(chatTaskOf(`${CHATS}/3/agent`)).toBe(`${CHATS}/3`)
  })

  it('reads nothing of a project that merely looks like one', () => {
    // A project really called `chats` is refused where one is opened, and the
    // numbering is what makes these unambiguous anyway: a task is a slug.
    expect(chatNumberOf('chats/refunds')).toBeNull()
    expect(chatNumberOf('app/3')).toBeNull()
    expect(chatNumberOf('chats')).toBeNull()
    // A lane of a chat's that Tade never makes is nobody's.
    expect(chatNumberOf(`${CHATS}/3/tests`)).toBeNull()
    expect(chatNumberOf(`${CHATS}/3/agent/extra`)).toBeNull()
  })

  it('says what one is called on its tab: its harness, and its number', () => {
    expect(chatName(`${CHATS}/2`, 'claude-code')).toBe('chat 2')
    // A lane written before harnesses were recorded still has a name.
    expect(chatName(`${CHATS}/2`, '')).toBe('chat 2')
  })
})

describe('a thread agent: here/<topic> (THREADS-FLOW.md §4.2)', () => {
  it('carries its topic’s id, both ways', () => {
    expect(HERE).toBe('here')
    expect(threadAgentOf('topic:k7f2')).toBe('here/k7f2')
    expect(topicOfAgent('here/k7f2')).toBe('topic:k7f2')
    expect(topicOfAgent('here/k7f2/agent')).toBe('topic:k7f2')
    expect(topicOfAgent(threadAgentOf('topic:3f9a01bc') ?? '')).toBe('topic:3f9a01bc')
  })

  it('is an agent with no task, as a chat is, and not its lane', () => {
    expect(isThreadAgent('here/k7f2')).toBe(true)
    expect(isChatTask('here/k7f2')).toBe(true)
    expect(isThreadAgent('here/k7f2/agent')).toBe(false)
    expect(isChatTask('here/k7f2/agent')).toBe(false)
    // A legacy chat still reads as one, and is not a thread agent.
    expect(isChatTask(`${CHATS}/3`)).toBe(true)
    expect(isThreadAgent(`${CHATS}/3`)).toBe(false)
  })

  it('reads nothing that only looks like one', () => {
    expect(threadAgentOf('task:tade/fix')).toBeNull()
    expect(threadAgentOf('topic:')).toBeNull()
    expect(threadAgentOf('topic:a/b')).toBeNull()
    expect(threadAgentOf('topic:K7F2')).toBeNull()
    expect(topicOfAgent('tade/k7f2')).toBeNull()
    expect(topicOfAgent('here')).toBeNull()
    expect(topicOfAgent('here/k7f2/tests')).toBeNull()
    expect(topicOfAgent('here/k7f2/agent/x')).toBeNull()
    expect(isChatTask('here/')).toBe(false)
    expect(isChatTask('heres/k7f2')).toBe(false)
  })
})

describe('the number the next chat gets', () => {
  it('starts at one on a journal that has never had one', () => {
    expect(nextChatTask([])).toBe(`${CHATS}/1`)
    expect(nextChatTask([event({ task: 'app/refunds' })])).toBe(`${CHATS}/1`)
  })

  it('never gives back a number a chat has already had', () => {
    // The lane registry forgets a dead chat — it has no task file to keep it —
    // so the journal is the only thing that remembers. A reused number would
    // not be a new chat: the harness names its session after the task, so
    // `chats/3` twice is one conversation carried on mid-sentence.
    const journal = [
      event({ task: `${CHATS}/1`, lane: `${CHATS}/1/agent` }),
      event({ task: `${CHATS}/3`, lane: `${CHATS}/3/agent`, type: 'lane_exited' }),
    ]
    expect(nextChatTask(journal)).toBe(`${CHATS}/4`)
  })

  it('reads the lane as well as the task, so an event with only one still counts', () => {
    expect(nextChatTask([event({ task: null, lane: `${CHATS}/7/agent` })])).toBe(`${CHATS}/8`)
  })
})

describe('what a chat is told', () => {
  // Everything a task's agent would be given, so what is absent below is
  // absent because this is a chat and not because nothing was passed.
  const input = {
    worktree: '/Users/someone',
    root: null,
    intent: '',
    branch: 'main',
    context: null,
    canSayDone: true,
    commit: 'as-you-go',
    push: 'branch-and-review',
    workspace: 'checkout',
    instructions: 'always say which file you are about to change',
    notes: [
      { at: '2026-01-01T00:00:00.000Z', text: 'the staging key rotated', scope: null, by: 'you' },
    ],
    checks: {
      ids: ['tests'],
      rule: {
        before: 'push',
        on_red: 'hold',
        full: 'per-task',
        only: [],
        run_here: {},
        parallel: 1,
        suites: 1,
        ci: true,
      },
      hold: true,
    },
  } satisfies Partial<AgentPromptInput>
  const told = composeAgentPrompt({ ...input, task: `${CHATS}/1`, project: CHATS })

  it('says it runs in Tade, which is the one fact every agent is told', () => {
    expect(told).toContain('You are running inside Tade')
    expect(told).toContain(`You are ${CHATS}/1`)
    expect(told).toContain('/Users/someone')
  })

  it('says it has no task and no project, in those words', () => {
    expect(told).toContain('You have no task and no project.')
  })

  it('is told not one of the things a task’s agent is told to do', () => {
    // Asserted against the other prompt rather than against a list of words,
    // because the chat's own sentences say *that none of this is happening* —
    // "nothing you do is committed for you" has `commit` in it — and because a
    // list of words goes stale the first time somebody rewrites a sentence.
    const task = composeAgentPrompt({ ...input, task: 'app/refunds', project: 'app' })
    const said = task.split('\n').filter((line) => line.startsWith('- '))
    expect(said.length).toBeGreaterThan(5)
    for (const line of said) expect(told, line).not.toContain(line)
  })

  it('has no commit trailer and no way to call itself finished', () => {
    // The two that would be acted on rather than merely read: a chat has
    // nothing to put a trailer on, and no task for `tade_done` to finish.
    expect(told).not.toContain('Tade-Task:')
    expect(told).not.toContain('tade_done')
  })

  it('carries the person’s own rules for every agent, and none of their notes', () => {
    expect(told).toContain('always say which file you are about to change')
    // A note is something told Tade about work. This is not work.
    expect(told).not.toContain('the staging key rotated')
  })
})

describe('what a thread agent is told', () => {
  const base = { cwd: '/Users/someone', instructions: '' }

  it('names its thread and where it is, in place of the lower pane', () => {
    const told = composeChatPrompt({
      ...base,
      task: 'here/k7f2',
      thread: { title: 'Fan noise', home: '#tade-here' },
    })
    expect(told).toContain('You are here/k7f2: the agent of the thread “Fan noise” in #tade-here')
    expect(told).toContain('You have no task and no project.')
    expect(told).toContain('Answer here.')
    expect(told).not.toContain('lower pane')
  })

  it('names its topic where the thread could not be read, and a chat stays a chat', () => {
    expect(composeChatPrompt({ ...base, task: 'here/k7f2' })).toContain('the thread topic:k7f2')
    expect(composeChatPrompt({ ...base, task: `${CHATS}/2` })).toContain('lower pane')
  })

  it('is named from the threads as told: renamed, and moved into a channel', () => {
    const at = (n: number) => new Date(Date.UTC(2026, 11, 27, 10, n)).toISOString()
    const line = (n: number, type: string, detail: Record<string, unknown>) =>
      ({ seq: n, ts: at(n), type, urgency: 'routine', detail }) as unknown as TadeEvent
    const places = placesFrom([
      line(1, 'thread_started', { thread: 'topic:k7f2', home: 'channel:tade-here', title: 'Fan' }),
      line(2, 'place_made', { place: 'channel:machine', name: 'machine' }),
      line(3, 'thread_renamed', { thread: 'topic:k7f2', title: 'Fan noise' }),
      line(4, 'thread_moved', { thread: 'topic:k7f2', into: 'channel:machine' }),
    ])
    expect(threadNamed(places, 'topic:k7f2')).toEqual({ title: 'Fan noise', home: '#machine' })
    expect(threadNamed(places, 'topic:none')).toBeNull()
    // Through the one door every agent is told by.
    expect(
      composeAgentPrompt({
        task: 'here/k7f2',
        project: 'here',
        worktree: '/Users/someone',
        root: null,
        intent: '',
        branch: '',
        notes: [],
        context: null,
        thread: { title: 'Fan noise', home: '#machine' },
      } as unknown as AgentPromptInput),
    ).toContain('the thread “Fan noise” in #machine')
  })
})

describe('what a thread agent remembers (design §9.1, D10)', () => {
  const note = (text: string, scope: string | null, from?: string) => ({
    text,
    scope,
    at: `2026-12-2${text.length % 9}T10:00:00.000Z`,
    source: 'window',
    ...(from ? { from } : {}),
  })
  const notes = [
    note('I prefer short answers with the command first', null),
    note('the staging key rotated', 'app'),
    note('tade/refunds waits on the webhook fix', 'app/refunds'),
    note('my phone is a Pixel Fold', null, 'ipax'),
  ] as never
  const told = composeChatPrompt({
    task: 'here/k7f2',
    cwd: '/Users/someone',
    instructions: 'say which file first',
    thread: { title: 'Fan noise', home: '#general' },
    notes,
    channelSummaries: [
      { title: 'Disk space', summary: 'Downloads held 40 GB.\nCleared old DMGs.' },
      { title: 'Wi-Fi drops', summary: 'The router was on channel 13.' },
    ],
  })

  it('is told the notes about everything, and none about a project or a task', () => {
    expect(told).toContain('Things the person told Tade that apply to everything, in their words:')
    expect(told).toContain('- I prefer short answers with the command first')
    expect(told).not.toContain('the staging key rotated')
    expect(told).not.toContain('waits on the webhook fix')
    // One from another machine is material, under its own heading, never their words here.
    expect(told).toContain(NOTES_FROM_ELSEWHERE)
    expect(told).toContain('- (on ipax) my phone is a Pixel Fold')
    // Their own rules, as every agent.
    expect(told).toContain('say which file first')
  })

  it('is told its channel’s other threads by their summaries, as material, and how to search the rest', () => {
    expect(told).toContain('other threads in #general were about')
    expect(told).toContain('- “Disk space”: Downloads held 40 GB. Cleared old DMGs.')
    expect(told).toContain('- “Wi-Fi drops”: The router was on channel 13.')
    expect(told).toContain(SEARCH_THREADS_TOLD)
  })

  it('tells a chat in the lower pane none of it', () => {
    const chat = composeChatPrompt({
      task: `${CHATS}/4`,
      cwd: '/Users/someone',
      notes,
      channelSummaries: [{ title: 'Disk', summary: 'x' }],
    })
    expect(chat).not.toContain('I prefer short answers')
    expect(chat).not.toContain('tade_search_threads')
    expect(chat).not.toContain('“Disk”')
  })

  it('is told the same through the one door every agent is told through', () => {
    const through = composeAgentPrompt({
      task: 'here/k7f2',
      project: 'here',
      worktree: '/Users/someone',
      intent: '',
      branch: '',
      notes,
      context: null,
      thread: { title: 'Fan noise', home: '#general' },
      channelSummaries: [{ title: 'Disk space', summary: 'Cleared.' }],
    } as unknown as AgentPromptInput)
    expect(through).toContain('- I prefer short answers with the command first')
    expect(through).toContain('- “Disk space”: Cleared.')
  })
})

describe('what a chat may do unasked', () => {
  // The decision `openChat` makes by giving one no worktree: nothing a chat
  // writes is its own work, because a chat stands in your home directory and
  // every checkout, key and file you have is under it.
  const asked = (worktree: string | null, path: string) =>
    decideApproval(
      { tool: 'write', input: { path }, worktree },
      { mode: 'policy', autoAllow: [], rules: [] },
    )

  it('is asked before changing any file, because it owns none', () => {
    expect(asked('', '/Users/someone/notes.md').decision).toBe('ask')
    expect(asked('', '/Users/someone/.ssh/config').decision).toBe('ask')
    expect(asked('', '/Users/someone/work/app/src/index.ts').decision).toBe('ask')
  })

  it('is the one thing a task’s agent is not asked about, inside its own worktree', () => {
    expect(asked('/Users/someone/work/app', '/Users/someone/work/app/src/index.ts').decision).toBe(
      'allow',
    )
  })
})
