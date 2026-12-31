import { AWAY_WORDS, STOPPED_REASON, type TadeEvent } from '@tade/core'
import { describe, expect, it } from 'vitest'
import {
  ANSWER_SAID_MAX,
  addEnded,
  addNews,
  agentEnded,
  answeredSaid,
  eventNews,
  eventTell,
  NEWS_MAX,
  refusalTold,
  stillUp,
  TADE_WORDS,
  THEIR_WORDS,
  taskNews,
  unended,
  unwrapped,
  whereYouAre,
  withNews,
} from '../src/inbox.ts'

const clock = (at: number) => `t${at}`

/** A journal line, as the workbench writes it. */
function event(over: Partial<TadeEvent> & { type: TadeEvent['type'] }): TadeEvent {
  return {
    seq: 1,
    ts: '2026-09-15T09:00:00Z',
    urgency: 'notable',
    task: 'app/refunds',
    lane: null,
    run: null,
    detail: {},
    ...over,
  }
}

describe('news for the orchestrator', () => {
  it('says each account swap, a sign-in’s with no task, but not a start that went where one said', () => {
    const swap = event({
      type: 'account_swapped',
      task: null,
      detail: { harness: 'claude-code', from: 'work', to: 'personal', says: 'work is nearly out.' },
    })
    expect(eventNews(swap)).toBe('work is nearly out.')
    const moved = event({ type: 'account_swapped', detail: { says: 'app/refunds moved.' } })
    expect(eventNews(moved)).toBe('app/refunds moved.')
    const started = event({
      type: 'account_swapped',
      detail: { started: true, says: 'app/refunds started as personal.' },
    })
    expect(eventNews(started)).toBeNull()
  })

  it('is what moved while the window watched, in words', () => {
    const before = [
      { task: 'app/refunds', state: 'working' as const },
      { task: 'app/reload', state: 'working' as const },
      { task: 'app/docs', state: 'review' as const },
    ]
    const after = [
      { task: 'app/refunds', state: 'review' as const, reason: '2 commits ahead, tests green' },
      { task: 'app/reload', state: 'failed' as const, reason: 'agent exited with code 1' },
      { task: 'app/docs', state: 'merged' as const },
      // New since the last look: not something that happened, only something seen.
      { task: 'app/fresh', state: 'review' as const },
    ]
    expect(taskNews(before, after)).toEqual([
      // Work to look at is not the same as finished: that is the task's own rule.
      'app/refunds has work to review: 2 commits ahead, tests green',
      'app/reload failed: agent exited with code 1',
      'app/docs was merged',
    ])
  })

  it('does not call a finished task failed because its agent has gone', () => {
    // A task that finished with nothing committed reads `failed` once its lane
    // has closed, which is what finishing a document looks like.
    const before = [{ task: 'app/report', state: 'blocked' as const }]
    const finished = { by: 'agent', summary: 'wrote it' }
    const after = [
      { task: 'app/report', state: 'failed' as const, reason: 'agent exited', finished },
    ]
    expect(taskNews(before, after)).toEqual([])
    // Nor one stopped before it did anything: its stop is told as a stop.
    const stopped = { task: 'app/report', state: 'failed' as const, reason: STOPPED_REASON }
    expect(taskNews(before, [stopped])).toEqual([])
  })

  it('says a task finished, and who said so', () => {
    const done = (detail: Record<string, unknown>) => ({
      seq: 1,
      ts: '2026-09-15T09:00:00Z',
      type: 'task_done' as const,
      urgency: 'notable' as const,
      task: 'app/refunds',
      lane: null,
      run: null,
      detail,
    })
    expect(eventNews(done({ by: 'agent', summary: 'Refunds charge once.' }))).toBe(
      'app/refunds finished (its agent said so): Refunds charge once.',
    )
    expect(eventNews(done({ by: 'rule', rule: 'merged' }))).toBe(
      'app/refunds finished (its rule, merged, was met)',
    )
    expect(eventNews(done({ by: 'you' }))).toBe('app/refunds finished (the person marked it)')
    expect(eventNews({ ...done({}), type: 'turn_done' })).toBeNull()
  })

  it('says an agent the machine cut off is working again, and needs nothing', () => {
    // The orchestrator hears it happened; it is never the thing that does it.
    // Without this it finds an agent that went quiet over lunch and is busy
    // again with no idea why, which is exactly when it steers into one.
    const continued = (detail: Record<string, unknown>) => ({
      seq: 1,
      ts: '2026-09-15T13:00:00Z',
      type: 'agent_continued' as const,
      urgency: 'notable' as const,
      task: 'app/refunds',
      lane: null,
      run: 'r1',
      detail,
    })
    expect(eventNews(continued({ slept: '1h 30m', sleptMs: 5_400_000 }))).toBe(
      'app/refunds was cut off mid-turn while this machine slept for 1h 30m, and has been told to carry on where it stopped. Nobody needs to start it again.',
    )
    // An old line, or one from a Tade that did not write the figure down: the
    // sentence still says the thing that matters rather than saying nothing.
    expect(eventNews(continued({}))).toContain('slept for a while')
    // A boxed agent's node restarted under it: nothing slept, and it says so.
    expect(eventNews(continued({ restarted: 'node' }))).toBe(
      'app/refunds was cut off mid-turn while the node its box runs on restarted, and has been told to carry on where it stopped. Nobody needs to start it again.',
    )
  })

  it('says the document a task produced, and that nobody has acted on it', () => {
    // The whole point: a research task reaching the orchestrator as a path it
    // can go and read, rather than one line saying a document exists.
    const done = (detail: Record<string, unknown>) => ({
      seq: 1,
      ts: '2026-09-15T09:00:00Z',
      type: 'task_done' as const,
      urgency: 'notable' as const,
      task: 'app/scope-audit',
      lane: null,
      run: null,
      detail,
    })
    expect(
      eventNews(
        done({
          by: 'agent',
          summary: 'Four call sites.',
          produces: '/h/.tade/projects/app/tasks/scope-audit/scope-audit.md',
        }),
      ),
    ).toBe(
      'app/scope-audit finished (its agent said so): Four call sites. It produced /h/.tade/projects/app/tasks/scope-audit/scope-audit.md, and nothing has been done about it yet',
    )
    // However it was finished — its rule being met says nothing about whether
    // the agent wrote what the task was made to write.
    expect(
      eventNews(
        done({
          by: 'rule',
          rule: 'idle',
          produces: '/h/.tade/projects/app/tasks/scope-audit/a.md',
          missing: true,
        }),
      ),
    ).toBe(
      'app/scope-audit finished (its rule, idle, was met). It said it would produce /h/.tade/projects/app/tasks/scope-audit/a.md and did not write it',
    )
  })

  it('never says an agent is gone while its lane is alive, or its box runs it', () => {
    // ipax, 24 Dec: roam-search was told "finished, closed by itself" at 00:17 while it worked,
    // reopened 24s after its close. A gone line read after it came back is not news.
    const lane = (alive: boolean | null) => (alive === null ? undefined : { alive })
    const client = (alive: boolean | null, runs: string[] = []) => ({
      lane: () => lane(alive),
      runs: () => runs.map((task) => ({ task })),
    })
    expect(stillUp(client(true), 'app/refunds')).toBe(true)
    expect(stillUp(client(null, ['app/refunds']), 'app/refunds')).toBe(true)
    expect(stillUp(client(false), 'app/refunds')).toBe(false)
    expect(stillUp(client(null, ['app/other']), 'app/refunds')).toBe(false)
  })

  it('never says an agent closed for being idle had finished', () => {
    const idle = agentEnded(event({ type: 'agent_closed', detail: { idle_ms: 7_200_000 } }))
    expect(idle?.why).toContain('not marked done')
    expect(idle?.why).not.toContain('it finished')
  })

  it('says an agent is gone however it went', () => {
    // Stopped: the window's /stop, its cleanup, tade_run_stop, tade_run_cleanup.
    expect(agentEnded(event({ type: 'run_exited', detail: { stopped: true } }))).toEqual({
      task: 'app/refunds',
      why: 'stopped',
      knows: 1,
    })
    // Closed by rule once it finished, which outranks the stop just before it.
    const closed = agentEnded(event({ type: 'agent_closed', detail: { done_by: 'agent' } }))
    expect(closed?.why).toContain('it finished')
    expect(closed?.knows).toBeGreaterThan(1)
    // Nobody stopped it: it quit, crashed, or its lane went out from under it.
    expect(agentEnded(event({ type: 'run_exited', detail: { code: 1 } }))?.why).toBe(
      'it exited on its own, code 1',
    )
    expect(agentEnded(event({ type: 'run_exited', detail: { code: 0 } }))?.why).toBe(
      'it exited on its own',
    )
    expect(agentEnded(event({ type: 'run_exited', detail: { code: null } }))?.why).toBe(
      'its lane went',
    )
    expect(agentEnded(event({ type: 'task_removed' }))?.why).toBe(
      'the task was removed, worktree and all',
    )
    // Its own lane closed, which is how an agent nobody supervised ends.
    expect(agentEnded(event({ type: 'lane_closed', lane: 'app/refunds/agent' }))?.why).toBe(
      'its lane was closed',
    )
    // A shell or a terminal closing is not an agent going anywhere.
    expect(agentEnded(event({ type: 'lane_closed', lane: 'app/refunds/shell-1' }))).toBeNull()
    // Not an ending, and not one without a task to hang it on.
    expect(agentEnded(event({ type: 'turn_done' }))).toBeNull()
    expect(agentEnded(event({ type: 'run_exited', task: null }))).toBeNull()
  })

  it('is one line per agent, whatever the journal wrote on the way', () => {
    // Removing writes three events between them, and one agent went: the one
    // that knows most is what is said, wherever it lands in the order.
    const gone = (type: 'run_exited' | 'lane_closed' | 'task_removed', detail = {}) =>
      agentEnded(event({ type, lane: 'app/refunds/agent', detail }))
    let news = addEnded([], gone('run_exited', { stopped: true })!, 1)
    news = addEnded(news, gone('lane_closed')!, 2)
    expect(news[0]?.text).toBe('app/refunds: its agent is gone (stopped)')
    news = addEnded(news, gone('task_removed')!, 3)
    expect(news).toHaveLength(1)
    expect(news[0]?.text).toBe(
      'app/refunds: its agent is gone (the task was removed, worktree and all)',
    )

    // And one that is working again is not gone: nothing is said about it.
    news = addEnded(news, { task: 'app/search', why: 'stopped', knows: 1 }, 4)
    expect(unended(news, 'app/refunds').map((one) => one.ended?.task)).toEqual(['app/search'])
  })

  it('tells the orchestrator what went and sends it to ask what is left', () => {
    const stopped = { task: 'app/refunds', why: 'stopped', knows: 1 }
    const one = withNews('where are we', addEnded([], stopped, 5), clock)
    expect(one).toContain(
      '- t5 app/refunds: its agent is gone (stopped). tade_status says what is running.',
    )

    // A batch — the cleanup button closing three — is one line with a count,
    // said where the last of them went, and every task and reason in it.
    let news = addNews([], 'app/docs finished (its agent said so)', 1)
    news = addEnded(news, stopped, 2)
    news = addEnded(
      news,
      { task: 'app/search', why: 'the task was removed, worktree and all', knows: 2 },
      3,
    )
    news = addEnded(news, { task: 'app/docs', why: 'it exited on its own, code 1', knows: 1 }, 4)
    const lines = withNews('where are we', news, clock).split('\n')
    expect(lines[1]).toBe('- t1 app/docs finished (its agent said so)')
    expect(lines[2]).toBe(
      '- t4 3 agents are gone: app/refunds (stopped), app/search (the task was removed, worktree and all), app/docs (it exited on its own, code 1). tade_status says what is running.',
    )
    expect(lines.at(-2)).toBe('What they said:')
    expect(lines.at(-1)).toBe('where are we')
  })

  it('ends a line about a task with its link, where there is one to give', () => {
    const linkOf = (task: string) =>
      task === 'app/docs' ? 'https://tade.example.com/t/app/docs' : null
    let news = addNews([], 'app/docs finished (its agent said so)', 1)
    news = addNews(news, 'app/other failed', 2)
    news = addNews(news, 'Who each sign-in is could not be asked', 3)
    const lines = withNews('where are we', news, clock, undefined, null, linkOf).split('\n')
    expect(lines[1]).toBe(
      '- t1 app/docs finished (its agent said so) (https://tade.example.com/t/app/docs)',
    )
    expect(lines[2]).toBe('- t2 app/other failed')
    expect(lines[3]).toBe('- t3 Who each sign-in is could not be asked')
    // One agent gone is about one task; a batch is about several, and links none.
    const gone = withNews(
      'x',
      addEnded([], { task: 'app/docs', why: 'stopped', knows: 1 }, 4),
      clock,
      undefined,
      null,
      linkOf,
    )
    expect(gone).toContain('(https://tade.example.com/t/app/docs)')
  })

  it('keeps a thing said twice in a row once, and only the latest few', () => {
    let news = addNews([], 'app/reload failed', 1)
    news = addNews(news, 'app/reload failed', 2)
    expect(news).toEqual([{ at: 1, text: 'app/reload failed' }])
    for (let n = 0; n < NEWS_MAX + 5; n++) news = addNews(news, `item ${n}`, n)
    expect(news).toHaveLength(NEWS_MAX)
    expect(news.at(-1)?.text).toBe(`item ${NEWS_MAX + 4}`)
  })

  it('goes before what was said, which keeps its own heading and its own words', () => {
    expect(withNews('fix the refund test', [], clock)).toBe('fix the refund test')
    expect(withNews('Fix the refund test', [{ at: 5, text: 'app/reload failed' }], clock)).toBe(
      [
        'Since you last heard from Tade:',
        '- t5 app/reload failed',
        '',
        'What they said:',
        'Fix the refund test',
      ].join('\n'),
    )
  })
})

describe('where they are standing, said every turn', () => {
  it('names the project and the agent in front, and how many projects there are', () => {
    expect(
      whereYouAre({ project: 'sentry', agent: 'flaky-tests', projects: ['sentry', 'getsentry'] }),
    ).toBe('You are looking at sentry › flaky-tests. 2 projects are open: sentry, getsentry.')
  })

  it('says it with one project too, because which agent is in front is the question', () => {
    expect(whereYouAre({ project: 'app', agent: 'refunds', projects: ['app'] })).toBe(
      'You are looking at app › refunds.',
    )
  })

  it('says nothing when there is nothing to disambiguate', () => {
    // One project and nothing in front of them: a line saying so is noise on
    // every turn, and there is nothing it could have meant instead.
    expect(whereYouAre({ project: 'app', agent: null, projects: ['app'] })).toBeNull()
    expect(whereYouAre({ project: null, agent: null, projects: [] })).toBeNull()
    // With several open, which one they are in is the whole point.
    expect(whereYouAre({ project: 'app', agent: null, projects: ['app', 'docs'] })).toBe(
      'You are looking at app. 2 projects are open: app, docs.',
    )
  })

  it('goes above their words, never into them', () => {
    const lines = withNews(
      'start an agent on this',
      [],
      clock,
      THEIR_WORDS,
      'You are looking at app › refunds.',
    ).split('\n')
    expect(lines).toEqual([
      'You are looking at app › refunds.',
      '',
      'What they said:',
      'start an agent on this',
    ])
  })
})

describe('a message taken apart again', () => {
  // The clock the window tells it in: the time of day, and nothing to guess at.
  const hours = (at: number) => `${String(at).padStart(2, '0')}:05`
  const news = addNews(addNews([], 'shop/refunds finished', 13), 'shop/search started', 14)

  it("is the news that went with it and the person's own words, whatever else was said above them", () => {
    const where = 'You are looking at shop › search. 2 projects are open: shop, docs.'
    expect(unwrapped(withNews('what is running?', news, hours, THEIR_WORDS, where))).toMatchObject({
      news: ['shop/refunds finished', 'shop/search started'],
      heading: 'them',
      words: 'what is running?',
    })
    expect(unwrapped(withNews('two\nlines', [], hours, THEIR_WORDS, where))).toMatchObject({
      news: [],
      heading: 'them',
      words: 'two\nlines',
    })
  })

  it('says whose the words were when Tade told it something, and when a paired device asked', () => {
    expect(unwrapped(withNews('a watch found something', news, hours, TADE_WORDS))).toMatchObject({
      heading: 'tade',
      words: 'a watch found something',
    })
    const away = ['This came from a paired device.', '', AWAY_WORDS, 'stop it'].join('\n')
    expect(unwrapped(away)).toMatchObject({ news: [], heading: 'away', words: 'stop it' })
  })

  it('is the message as it was, under no heading, when nothing went with it', () => {
    expect(withNews('what is running?', [], hours)).toBe('what is running?')
    expect(unwrapped('what is running?')).toMatchObject({
      news: [],
      heading: null,
      words: 'what is running?',
    })
    // A heading's words in the middle of a sentence are not a heading.
    expect(unwrapped(`I typed ${THEIR_WORDS} in a sentence`).heading).toBeNull()
  })
})

describe('a document handed over, told to the orchestrator at once', () => {
  const ready = (detail: Record<string, unknown>) =>
    event({
      type: 'document_ready',
      urgency: 'blocking',
      task: 'app/plan',
      detail: { produces: '/h/documents/plan/plan.md', bytes: 2048, ...detail },
    })
  const done = (detail: Record<string, unknown>, seq = 2) =>
    event({
      seq,
      type: 'task_done',
      task: 'app/plan',
      detail: {
        by: 'agent',
        summary: 'Planned it.',
        produces: '/h/documents/plan/plan.md',
        ...detail,
      },
    })

  it('says where it is, what its agent asked, that it waits, and what to do now', () => {
    const told = eventTell(ready({ asked: 'A or B?', waits: true }), [])
    expect(told).toBe(
      "app/plan handed over the document it produces, /h/documents/plan/plan.md (2048 bytes), and is not finished. Its agent asks: A or B? It has stopped until the person answers: when they do, give it their answer with tade_steer. Read the file now. Then put its agent's question to the person with tade_ask and pass doc:app/plan — your options and the one you would choose, and a sentence of why — and never a question of your own beside it: it is one item in their Inbox, and their answer decides the document. Answer it yourself with tade_document_triage only where it is plainly yours. Queue nothing and start nothing until they answer; then carry it out — work queued from it names its task in follows.",
    )
    const unasked = eventTell(ready({ waits: false }), [])
    expect(unasked).toContain('It is carrying on while you read it.')
    // Nothing asked with it: the orchestrator reads it and asks, as ever.
    expect(unasked).toContain('put what is next to them')
    expect(unasked).not.toContain('pass doc:')
  })

  it('takes a key the window knows of out of what its agent asks, whatever its shape', () => {
    const key = 'plainlookingvalue42'
    const asking = ready({ asked: `Deploy with ${key} to eu or us?`, waits: true })
    expect(eventTell(asking, [])).toContain(key)
    const said = eventTell(asking, [], () => [key])
    expect(said).not.toContain(key)
    expect(said).toContain('Its agent asks: Deploy with')
  })

  it('is told when a task finishes with a document written, and only then', () => {
    expect(eventTell(done({ bytes: 2048 }), [])).toBe(
      'app/plan finished (its agent said so): Planned it. It produced /h/documents/plan/plan.md (2048 bytes), and nothing has been done about it yet. Read the file now, then tell the person in a few sentences where things stand and put what is next to them — the options, and which you would choose. Queue nothing and start nothing until they answer; then carry it out — work queued from it names its task in follows — and record what they decide with tade_document_triage.',
    )
    // Nothing written, nothing named, or not about a document: news, as ever.
    expect(eventTell(done({ missing: true }), [])).toBeNull()
    expect(eventTell(done({ produces: undefined }), [])).toBeNull()
    expect(eventTell(event({ type: 'turn_done', detail: { produces: '/h/x.md' } }), [])).toBeNull()
  })

  it('tells it an answer from the Inbox to act on: steer, queue or nothing, then record it once', () => {
    const asked = { ...ready({ asked: 'A or B?', waits: true }), seq: 1 }
    const answer = event({
      seq: 2,
      type: 'document_answered',
      task: 'app/plan',
      detail: { path: '/h/documents/plan/plan.md', words: 'B, and small', by: 'person' },
    })
    const told = eventTell(answer, [asked, answer]) ?? ''
    expect(told).toContain('from the Inbox: "B, and small"')
    // The agent that asked waits: it is the one to tell.
    expect(told).toContain(
      "app/plan's agent handed it over and is waiting: tell it with tade_steer",
    )
    expect(told).toContain('naming app/plan in follows')
    expect(told).toContain('record what was decided with tade_document_triage, once')
    // News would say it a second time: it is told, and that is all.
    expect(eventNews(answer)).toBeNull()
  })

  it('tells it a press from the Inbox that is the decision, to carry out and never record again', () => {
    const asked = { ...ready({ asked: 'A or B?', waits: true }), seq: 1 }
    const pressed = (detail: Record<string, unknown>) =>
      event({
        seq: 2,
        type: 'document_triaged',
        task: 'app/plan',
        detail: { path: '/h/documents/plan/plan.md', by: 'person', via: 'inbox', ...detail },
      })
    const approved = pressed({ decided: 'Approved', approved: true })
    const yes = eventTell(approved, [asked, approved]) ?? ''
    expect(yes).toContain('approved the document app/plan produced')
    expect(yes).toContain('It is recorded already — do not record it again')
    const closed = pressed({ decided: 'Closed: nothing to do' })
    const no = eventTell(closed, [asked, closed]) ?? ''
    expect(no).toContain('nothing follows')
    expect(no).toContain('queue nothing from it')
    expect(no).toContain("Tell app/plan's agent, which is waiting on it, with tade_steer.")
    expect(eventNews(closed)).toBeNull()
    // Recorded by the orchestrator itself: news, never told back to it as work.
    const own = event({
      type: 'document_triaged',
      task: 'app/plan',
      detail: { path: '/h/documents/plan/plan.md', by: 'orchestrator', decided: 'queued B' },
    })
    expect(eventTell(own, [asked, own])).toBeNull()
    // Answered in their own words: recorded as theirs, carried out, never recorded again.
    const words = pressed({ decided: 'B, and small', answered: true, said: 'B, and small' })
    const act = eventTell(words, [asked, words]) ?? ''
    expect(act).toContain('from the Inbox: "B, and small"')
    expect(act).toContain('It is recorded already as their decision — do not record it again')
    expect(act).toContain("app/plan's agent handed it over and is waiting")
    // Decided by answering a question about it: that answer's own message says so.
    const byAnswer = event({
      seq: 3,
      type: 'document_triaged',
      task: 'app/plan',
      detail: { path: '/h/documents/plan/plan.md', by: 'person', decided: 'B', via: 'answer' },
    })
    expect(eventTell(byAnswer, [asked, byAnswer])).toBeNull()
    expect(eventNews(byAnswer)).toBeNull()
  })

  it('says a finish on what was already decided, rather than asking the person again', () => {
    const asked = { ...ready({ asked: 'A or B?', waits: true }), seq: 1 }
    const decided = event({
      seq: 2,
      type: 'document_triaged',
      task: 'app/plan',
      detail: { path: '/h/documents/plan/plan.md', by: 'orchestrator', decided: 'they chose B' },
    })
    const finished = done({}, 3)
    expect(eventTell(finished, [asked, decided, finished])).toBe(
      'app/plan finished, on what was decided about the document it produced, /h/documents/plan/plan.md: they chose B. Tell the person in a sentence where that leaves things.',
    )
  })
})

describe('a removed task’s temporary folder', () => {
  it('is news where something of it is left, and not where it simply went', () => {
    const of = (type: 'scratch_saved' | 'scratch_kept' | 'scratch_deleted') =>
      eventNews(event({ type, detail: { folder: '/tmp/x', saved: '/home/saved', why: 'it runs' } }))
    expect(of('scratch_saved')).toContain('saved as patches in /home/saved')
    expect(of('scratch_kept')).toContain('/tmp/x was kept: it runs')
    expect(of('scratch_deleted')).toBeNull()
  })
})

describe('an agent whose model calls are refused', () => {
  const refused = (detail: Record<string, unknown>) =>
    event({ type: 'egress_refused', task: 'app/refunds', detail })
  const wanted = {
    why: 'no credential',
    says: 'the anthropic route has no key on this node',
    fix: 'give this node a key for the anthropic route',
  }

  it('is told now, once, with what would mend it — never a retry, a mending or another refusal', () => {
    expect(eventTell(refused(wanted), [])).toBe(
      "app/refunds's agent cannot work: its model calls are refused, since the anthropic route has no key on this node. To mend it, give this node a key for the anthropic route. Tell the person what would mend it; nothing it was asked to do happens until then.",
    )
    expect(eventTell(refused({ ...wanted, again: true }), [])).toBeNull()
    expect(eventTell(refused({ ...wanted, times: 30 }), [])).toBeNull()
    expect(eventTell(refused({ why: 'not on the allow-list' }), [])).toBeNull()
    expect(refusalTold(refused({ why: 'subscription unusable', what: '/chatgpt' }))).toBe(
      "app/refunds's agent cannot work: its model calls are refused, since its way out had no credential for /chatgpt.",
    )
  })
})

describe('an agent that could not reach Tade', () => {
  const unheard = (detail: Record<string, unknown>) =>
    event({ type: 'agent_unheard', lane: 'app/refunds/agent', detail })

  it('is news once mended, saying why and how, and that what it could not report can be asked for', () => {
    expect(
      eventNews(unheard({ why: 'unsupervised', missed: false, mended: 'listened again' })),
    ).toBe(
      `app/refunds's agent could not reach Tade — its lane was working with nobody listening for it — so every Tade call it made, tade_done and checks_run included, was refused as "Tade isn't open". It was listened again, and can reach Tade now; anything it said it could not report, it can be asked for again.`,
    )
    // Its socket gone, and its hooks dropping what they had to say: both said.
    const gone = eventNews(unheard({ why: 'socket-gone', missed: true, mended: 'started again' }))
    expect(gone).toContain(
      'the socket its tool calls go to was gone, and its hooks were dropping what they had to say',
    )
    expect(gone).toContain('It was started again')
    // Not mended is not news to wait for the next thing said: it is told now.
    expect(eventNews(unheard({ why: 'unsupervised', missed: false, mended: null }))).toBeNull()
  })

  it('is told now when it could not be mended, with what to do and why it failed', () => {
    expect(
      eventTell(
        unheard({ why: 'socket-gone', missed: false, mended: null, error: 'lane is gone' }),
        [],
      ),
    ).toBe(
      `app/refunds's agent cannot reach Tade — the socket its tool calls go to was gone — so every Tade call it makes is refused as "Tade isn't open", and Tade could not mend it (lane is gone). Stop it and start it again with tade_run_stop and tade_run_start, and tell the person.`,
    )
    // With no error written down, no empty brackets.
    expect(eventTell(unheard({ why: 'unsupervised', missed: false, mended: null }), [])).toContain(
      'could not mend it. Stop it',
    )
    // Mended already: news, never told over the orchestrator's turn.
    expect(eventTell(unheard({ why: 'unsupervised', mended: 'listened again' }), [])).toBeNull()
    // A line about no task is about nobody's agent.
    expect(eventTell({ ...unheard({ mended: null }), task: null }, [])).toBeNull()
  })
})

describe('a harness’s own permission prompt', () => {
  const answered = (type: 'permission_granted' | 'permission_denied', summary: string) =>
    event({
      type,
      detail: {
        by: 'rule',
        prompt: 'harness',
        summary,
        rule: 'force-push',
        reason: 'it force-pushes',
      },
    })

  it('is news in one line, allowed or refused, with any key in the command taken out', () => {
    expect(eventNews(answered('permission_granted', 'Bash: rm -rf dist'))).toBe(
      'allowed `Bash: rm -rf dist` in app/refunds',
    )
    expect(eventNews(answered('permission_denied', 'Bash: git push --force origin main'))).toBe(
      'refused `Bash: git push --force origin main` in app/refunds: it force-pushes',
    )
    const keyed = eventNews(
      answered('permission_granted', 'Bash: curl -H "Authorization: Bearer abcdefgh12345678" x'),
    )
    expect(keyed).not.toContain('abcdefgh12345678')
  })

  it('takes out a key the window knows of, whatever its shape', () => {
    const key = 'plainlookingvalue42'
    const command = `Bash: ./deploy ${key} eu`
    expect(eventNews(answered('permission_granted', command))).toContain(key)
    const said = eventNews(answered('permission_granted', command), () => [key])
    expect(said).not.toContain(key)
    expect(said).toContain('in app/refunds')
  })

  it('is not news when the gate decided it, or a person in its lane did', () => {
    expect(eventNews(event({ type: 'permission_denied', detail: { summary: 'x' } }))).toBeNull()
    expect(
      eventNews(event({ type: 'permission_granted', detail: { by: 'lane', prompt: 'harness' } })),
    ).toBeNull()
  })

  it('is told now when it is left up in its lane for a person', () => {
    const waiting = event({
      type: 'permission_request',
      urgency: 'blocking',
      detail: {
        prompt: 'lane',
        summary: 'a yes/no in its lane — Claude needs your permission to use Bash',
        asked: 'Claude needs your permission to use Bash',
      },
    })
    expect(eventTell(waiting, [])).toBe(
      'app/refunds is waiting on a yes/no in its lane (Claude needs your permission to use Bash), which Tade did not answer by rule. Tell the person: it stops until they answer it there.',
    )
    // A request the gate holds is the gate's to say.
    expect(
      eventTell(event({ type: 'permission_request', detail: { requestId: 'q' } }), []),
    ).toBeNull()
  })

  it('takes a key the window knows of out of what the lane asks, whatever its shape', () => {
    const key = 'plainlookingvalue42'
    const waiting = event({
      type: 'permission_request',
      urgency: 'blocking',
      detail: { prompt: 'lane', asked: `Allow Bash: ./deploy ${key} eu?` },
    })
    expect(eventTell(waiting, [])).toContain(key)
    const said = eventTell(waiting, [], () => [key])
    expect(said).not.toContain(key)
    expect(said).toContain('app/refunds is waiting on a yes/no in its lane (Allow Bash: ./deploy')
  })
})

describe('the person answering an agent in its own lane', () => {
  const answered = (detail: Record<string, unknown>) =>
    event({ type: 'person_answered', urgency: 'routine', run: 'r1', detail })

  it('is news, in their words, that what it asked is answered', () => {
    expect(eventNews(answered({ words: 'B, and keep the old endpoint', how: 'lane' }))).toBe(
      'The person answered app/refunds directly in its own lane, not through you: "B, and keep the old endpoint". Whatever it asked them is answered: do not put it to them again, and steer it only if they ask you to.',
    )
    // Never told now: nothing is waiting on the orchestrator because of it.
    expect(eventTell(answered({ words: 'B', how: 'lane' }), [])).toBeNull()
  })

  it('is its agent’s word where its harness could not hear it, with what it says it answered', () => {
    expect(eventNews(answered({ words: 'B', how: 'agent', asked: 'A or B?' }))).toBe(
      'app/refunds\'s agent says the person answered it directly in its own lane, answering "A or B?": "B". Whatever it asked them is answered: do not put it to them again, and steer it only if they ask you to.',
    )
  })

  it('takes a key out of what they typed, and says only the start of a long answer', () => {
    const key = 'sk-live-0123456789abcdefghij'
    expect(answeredSaid(answered({ words: `use ${key}`, how: 'lane' }), () => [key])).not.toContain(
      key,
    )
    const long = answeredSaid(answered({ words: 'y'.repeat(ANSWER_SAID_MAX + 50), how: 'lane' }))
    expect(long).toContain('… (and more, in its lane)')
    expect(long).not.toContain('y'.repeat(ANSWER_SAID_MAX + 1))
  })

  it('is nothing without words, or about no task', () => {
    expect(answeredSaid(answered({ words: '  ', how: 'lane' }))).toBeNull()
    expect(answeredSaid({ ...answered({ words: 'B', how: 'lane' }), task: null })).toBeNull()
  })
})
