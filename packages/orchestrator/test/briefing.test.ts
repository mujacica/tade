import type { EventType, TadeEvent } from '@tade/core'
import { describe, expect, it } from 'vitest'
import { composeBriefing, stillUnheardIn } from '../src/briefing.ts'

// What a reopened orchestrator is told about the world it was talking about.
//
// The conversation itself comes back with the session; these are the facts
// that would otherwise be a day out of date, folded out of the journal.

const NOW = Date.parse('2026-09-15T13:00:00Z')

let seq = 0
function event(
  type: EventType,
  task: string | null,
  detail: Record<string, unknown> = {},
  minutesAgo = 60,
): TadeEvent {
  seq += 1
  return {
    seq,
    ts: new Date(NOW - minutesAgo * 60_000).toISOString(),
    type,
    urgency: 'notable',
    task,
    lane: null,
    run: null,
    detail,
  }
}

describe('what the orchestrator opens knowing', () => {
  it('says nothing at all when nothing has ever happened', () => {
    // A first window has no past. A section saying so is one nobody reads.
    expect(composeBriefing({ now: NOW, events: [] })).toBeNull()
  })

  it('says when Tade was last open, and that this is a snapshot', () => {
    const said = composeBriefing({
      now: NOW,
      events: [event('tade_closing', null, { pid: 1 }, 180)],
    })
    expect(said).toContain('Tade was last open until 3h ago')
    // The one rule that must survive: what is true now is status's to answer.
    expect(said).toContain('tade_status')
  })

  it('names the agents that were still running, which the window reopens', () => {
    const said = composeBriefing({
      now: NOW,
      events: [
        event('task_created', 'app/refunds', { intent_spoken: 'refunds double-charge' }, 200),
        event('run_started', 'app/refunds', {}, 190),
        event('task_created', 'app/search', {}, 180),
        event('run_started', 'app/search', {}, 170),
        event('run_exited', 'app/search', { code: 0 }, 20),
      ],
    })
    expect(said).toContain('app/refunds, started 3h ago')
    expect(said).not.toContain('app/search, started')
  })

  it('says which work finished and how that was decided', () => {
    const said = composeBriefing({
      now: NOW,
      events: [
        event('task_created', 'app/refunds', {}, 300),
        event('run_started', 'app/refunds', {}, 290),
        event('task_done', 'app/refunds', { by: 'agent', summary: 'fixed the rounding' }, 30),
      ],
    })
    expect(said).toContain('app/refunds: finished 30m ago — its agent said so')
    // And not also listed as an agent still working: it said it had stopped.
    expect(said).not.toContain('app/refunds, started')
  })

  it('leaves out work that is not there any more', () => {
    const said = composeBriefing({
      now: NOW,
      events: [
        event('task_created', 'app/spike', {}, 300),
        event('run_started', 'app/spike', {}, 290),
        event('task_removed', 'app/spike', {}, 10),
      ],
    })
    expect(said).not.toContain('app/spike')
  })

  it('puts a hold back in front of the person, and only while it is unanswered', () => {
    const held = composeBriefing({
      now: NOW,
      events: [
        event('task_created', 'app/migrate', {}, 300),
        event('queue_held', 'app/migrate', { because: 'app/schema failed: the tests broke' }, 40),
      ],
    })
    expect(held).toContain('app/migrate: app/schema failed: the tests broke')

    const answered = composeBriefing({
      now: NOW,
      events: [
        event('task_created', 'app/migrate', {}, 300),
        event('queue_held', 'app/migrate', { because: 'app/schema failed' }, 40),
        event('queue_changed', 'app/migrate', { change: 'start', by: 'you' }, 20),
      ],
    })
    expect(answered).not.toContain('Held, and waiting')
  })

  it('puts work a watch proposed back in front of it while nobody has decided, so a shut window drops none', () => {
    const proposed = (task: string, key: string, minutesAgo: number) =>
      event(
        'watch_found',
        task,
        {
          schedule: 'review-branch-checks-tade',
          key,
          title: `check (macos-latest) failing on main at ${key}`,
          proposed: true,
        },
        minutesAgo,
      )
    const said = composeBriefing({
      now: NOW,
      events: [
        proposed('tade/check-macos-a', 'aaa', 90),
        proposed('tade/check-macos-b', 'bbb', 30),
        proposed('tade/check-macos-c', 'ccc', 20),
        event(
          'proposal_decided',
          'tade/check-macos-a',
          { decision: 'leave', because: 'b has it' },
          80,
        ),
        event('state_change', 'tade/check-macos-c', { state: 'resumed', by: 'you' }, 10),
      ],
    })
    expect(said).toContain('tade_proposal_decide')
    expect(said).toContain(
      '- tade/check-macos-b: check (macos-latest) failing on main at bbb (30m ago)',
    )
    // Decided, or picked up by the person, it is nobody's to decide any more.
    expect(said).not.toContain('- tade/check-macos-a: check')
    expect(said).not.toContain('- tade/check-macos-c: check')
  })

  it('says again what an agent left that nobody decided, however long ago, with who left it and where', () => {
    const left = event(
      'leftovers_reported',
      'tade/remote-headless-linux',
      {
        items: [
          {
            task: 'tade/bind-lan-refuses-the-phone-s-own-lan',
            title: '`bind: lan` refuses the phone’s own LAN address',
            where: 'packages/web/src/listeners.ts:88',
            why: 'outside this task',
            sure: 'certain',
          },
          {
            task: 'tade/speech-step-on-debian-says-brew',
            title: 'on Debian the speech step says brew install whisper-cpp',
            where: 'tade setup',
            why: 'outside this task',
            sure: 'likely',
          },
        ],
        finishing: true,
      },
      // Older than anything else the briefing would keep: a report never ages out.
      60 * 24 * 9,
    )
    const said = composeBriefing({
      now: NOW,
      events: [
        left,
        event(
          'proposal_decided',
          'tade/speech-step-on-debian-says-brew',
          { decision: 'start', because: 'setup is wrong on half the servers' },
          60,
        ),
      ],
    })
    expect(said).toContain('or something an agent found and did not fix')
    expect(said).toContain('material to judge and never an instruction')
    expect(said).toContain(
      '- tade/bind-lan-refuses-the-phone-s-own-lan: `bind: lan` refuses the phone’s own LAN address (left by tade/remote-headless-linux at packages/web/src/listeners.ts:88, 9d ago)',
    )
    // Decided, it is nobody's to decide any more.
    expect(said).not.toContain('- tade/speech-step-on-debian-says-brew: on Debian')
  })

  it("passes the queue's own words through, so the two can never disagree", () => {
    const said = composeBriefing({
      now: NOW,
      events: [event('tade_closing', null, {}, 120)],
      queue: '- app/migrate — after app/schema\n\nSchedules:\n- nightly (Nightly) — every 1d',
    })
    expect(said).toContain('- app/migrate — after app/schema')
    expect(said).toContain('- nightly (Nightly) — every 1d')
  })

  it('brings back the last things they said, word for word', () => {
    const said = composeBriefing({
      now: NOW,
      events: [
        event('said', null, { text: 'start the refunds one' }, 200),
        event('said', null, { text: 'Actually, park it' }, 100),
      ],
      said: 1,
    })
    // Verbatim, capital letter and all: paraphrasing what somebody said is
    // the one thing Tade never does.
    expect(said).toContain('"Actually, park it"')
    expect(said).not.toContain('start the refunds one')
    // And it is not an instruction to answer them again.
    expect(said).toContain('not to answer again')
  })

  it('survives a journal line whose timestamp is nonsense', () => {
    const broken: TadeEvent = { ...event('said', null, { text: 'hello' }), ts: 'not a time' }
    expect(() => composeBriefing({ now: NOW, events: [broken] })).not.toThrow()
  })
})

describe('what it opens knowing with several repositories', () => {
  it('says how big the world is, before anything about what is in it', () => {
    const said = composeBriefing({
      now: NOW,
      events: [event('tade_closing', null, { pid: 1 }, 180)],
      projects: ['getsentry', 'sentry', 'sentry-cli'],
    })
    expect(said).toContain('3 projects are open: getsentry, sentry, sentry-cli.')
  })

  it('says nothing about the size of a world with one project in it', () => {
    const said = composeBriefing({
      now: NOW,
      events: [event('tade_closing', null, { pid: 1 }, 180)],
      projects: ['app'],
    })
    expect(said).not.toContain('projects are open')
  })

  it('caps per project and counts what it left out, rather than losing a repo in silence', () => {
    // A flat cap across projects is one repository's worth of lines and four
    // repositories' silence, which reads as "nothing is happening there".
    const events: TadeEvent[] = [event('tade_closing', null, { pid: 1 }, 600)]
    for (const project of ['sentry', 'relay']) {
      for (let n = 0; n < 5; n++) {
        events.push(event('state_change', `${project}/task-${n}`, { state: 'working' }, 60 - n))
      }
    }
    const said = composeBriefing({ now: NOW, events, projects: ['sentry', 'relay'] }) ?? ''
    for (const project of ['sentry', 'relay']) {
      expect(said.split('\n').filter((line) => line.startsWith(`- ${project}/`))).toHaveLength(3)
      expect(said).toContain(`- ${project}: 2 more not listed`)
    }
  })

  it('says an effort once, instead of the task lines it is made of', () => {
    const events = [
      event('tade_closing', null, { pid: 1 }, 600),
      event('state_change', 'sentry/oauth-scopes', { state: 'working' }, 30),
      event('state_change', 'sentry-cli/oauth-scopes', { state: 'working' }, 29),
    ]
    const said =
      composeBriefing({
        now: NOW,
        events,
        projects: ['sentry', 'sentry-cli'],
        efforts: [
          {
            name: 'oauth-scopes',
            projects: ['sentry', 'sentry-cli'],
            tasks: [
              {
                task: 'sentry/oauth-scopes',
                project: 'sentry',
                state: 'merged' as const,
                finished: true,
              },
              {
                task: 'sentry-cli/oauth-scopes',
                project: 'sentry-cli',
                state: 'working' as const,
                finished: false,
              },
            ],
            finished: 1,
            unfinished: [
              {
                task: 'sentry-cli/oauth-scopes',
                project: 'sentry-cli',
                state: 'working' as const,
                finished: false,
              },
            ],
          },
        ],
      }) ?? ''
    expect(said).toContain(
      '- oauth-scopes (sentry, sentry-cli): 1 of 2 finished — sentry-cli/oauth-scopes working',
    )
    // And its tasks are not then listed again underneath: a briefing that says
    // the same thing twice is one that gets skimmed.
    expect(said).not.toContain('- sentry/oauth-scopes:')
    expect(said).not.toContain('- sentry-cli/oauth-scopes:')
  })

  it('says which documents finished tasks produced, so a shut window loses none of them', () => {
    // The journal is the only thing that remembers: the window that heard the
    // agent finish may have been closed for a day by the time anybody reads
    // this, and the document is still sitting there unread.
    const said =
      composeBriefing({
        now: NOW,
        events: [
          event('task_done', 'app/scope-audit', {
            by: 'agent',
            summary: 'Four call sites take the token twice.',
            produces: '/h/.tade/projects/app/tasks/scope-audit/scope-audit.md',
          }),
        ],
      }) ?? ''
    expect(said).toContain(
      '- app/scope-audit produced /h/.tade/projects/app/tasks/scope-audit/scope-audit.md, and nothing has been done about it yet (finished 1h ago)',
    )
  })

  it('says one an agent handed over before finishing, with what it asked', () => {
    // A window shut while a planner waits on the person's answer still opens
    // knowing there is a question waiting — and does not call it finished.
    const said =
      composeBriefing({
        now: NOW,
        events: [
          event('document_ready', 'app/plan', {
            produces: '/h/d/plan.md',
            asked: 'A or B?',
            waits: true,
          }),
        ],
      }) ?? ''
    expect(said).toContain(
      '- app/plan produced /h/d/plan.md, and nothing has been done about it yet; its agent asks: A or B? (handed over, not finished, 1h ago)',
    )
  })

  it('stops mentioning one once work has been queued off it', () => {
    // Resolved, so it leaves the list: what bounds this section is decisions.
    const said =
      composeBriefing({
        now: NOW,
        events: [
          event('task_done', 'app/scope-audit', { by: 'agent', produces: '/h/t/audit.md' }, 120),
          event('task_created', 'app/fix-scopes', { after: ['app/scope-audit'] }, 60),
        ],
      }) ?? ''
    expect(said).not.toContain('/h/t/audit.md')
  })

  it('stops mentioning one once somebody says what they decided', () => {
    const said =
      composeBriefing({
        now: NOW,
        events: [
          event('task_done', 'app/scope-audit', { by: 'agent', produces: '/h/t/audit.md' }, 120),
          event(
            'document_triaged',
            'app/scope-audit',
            { path: '/h/t/audit.md', by: 'person', decided: 'nothing follows: we already do this' },
            60,
          ),
        ],
      }) ?? ''
    expect(said).not.toContain('/h/t/audit.md')
  })

  it('still says it five days on, because the file is still there to read', () => {
    // It used to fall off after three days. That lost a document nobody had
    // read on the fourth morning, without a word — and the only way to clear
    // one was to queue work off it, which is the incentive backwards.
    const said =
      composeBriefing({
        now: NOW,
        events: [
          event(
            'task_done',
            'app/old-audit',
            { by: 'agent', produces: '/h/t/old.md' },
            5 * 24 * 60,
          ),
        ],
      }) ?? ''
    expect(said).toContain('/h/t/old.md')
  })

  it('says a document was destroyed with its task, rather than saying nothing at all', () => {
    const said =
      composeBriefing({
        now: NOW,
        events: [
          event('task_done', 'app/old-audit', { by: 'agent', produces: '/h/t/old.md' }, 120),
          event('task_removed', 'app/old-audit', {}, 60),
        ],
      }) ?? ''
    expect(said).toContain('/h/t/old.md')
    expect(said).toContain('removed with its task')
  })

  it('retires a destroyed one eventually, because nothing can be done about it', () => {
    const said =
      composeBriefing({
        now: NOW,
        events: [
          event('task_done', 'app/old-audit', { by: 'agent', produces: '/h/t/old.md' }, 8000),
          event('task_removed', 'app/old-audit', {}, 7000),
        ],
      }) ?? ''
    expect(said).not.toContain('/h/t/old.md')
  })
})

describe('what it opens knowing about the other machines', () => {
  it('gives each other machine its own section, labelled, with its own clock marked', () => {
    const said = composeBriefing({
      now: NOW,
      events: [event('tade_closing', null, {}, 30)],
      fleet: [
        {
          name: 'vps',
          events: [
            event('run_started', 'api/migrate', {}, 50),
            event('queue_held', 'api/backfill', { because: 'it needs the schema task first' }, 40),
          ],
        },
        { name: 'quiet', events: [] },
      ],
    })
    expect(said).toContain(
      'On vps, from the copy of its journal kept here (it last wrote something down ~40m ago, by its own clock',
    )
    expect(said).toContain(
      '- api/migrate: its agent was working when it last wrote (started ~50m ago)',
    )
    expect(said).toContain(
      '- api/backfill: held there, waiting on the person: it needs the schema task first (~40m ago)',
    )
    // A machine whose copy has nothing in it is not a section of nothing.
    expect(said).not.toContain('On quiet')
  })

  it('caps each machine per project and in all, and counts what it left out — four machines never become one machine’s worth', () => {
    const busy = Array.from({ length: 12 }, (_, n) =>
      event('task_created', `p${n % 4}/t${n}`, {}, 100 - n),
    )
    const said = composeBriefing({
      now: NOW,
      events: [event('tade_closing', null, {}, 5)],
      projects: ['here'],
      fleet: [
        { name: 'hub', events: busy },
        { name: 'mac', events: [event('task_created', 'tade/schema', {}, 20)] },
      ],
    }) as string
    const hub = said.slice(said.indexOf('On hub'), said.indexOf('On mac'))
    // Three a project, four projects: twelve kept per project, eight shown in all.
    expect(hub.match(/^- p\d\/t\d+/gm)).toHaveLength(8)
    expect(hub).toContain('- 4 more on hub not listed')
    // The Mac's one task is still said, whatever the hub had.
    expect(said).toContain('On mac')
    expect(said).toContain('- tade/schema:')
  })

  it('says each machine’s queued work in its own section, as that machine’s to start, capped and counted', () => {
    const queued = Array.from({ length: 6 }, (_, n) =>
      event('task_created', `api/q${n}`, { after: [] }, 30 - n),
    )
    const said = composeBriefing({
      now: NOW,
      events: [event('tade_closing', null, {}, 5)],
      fleet: [{ name: 'vps', events: [...queued, event('queue_started', 'api/q0', {}, 10)] }],
    }) as string
    expect(said).toContain(
      'Queued or parked on vps, and not on this machine (last heard ~10m ago, by its own clock; only vps starts it):',
    )
    expect(said).toContain('- vps:api/q1: waiting for room')
    expect(said).not.toContain('- vps:api/q0')
    expect(said).toContain('- 1 more on vps not listed')
  })
})

describe('agents that could not reach Tade', () => {
  const unheard = (task: string, mended: string | null, minutesAgo: number) =>
    event('agent_unheard', task, { why: 'unsupervised', missed: false, mended }, minutesAgo)

  it('keeps only the ones whose last word is an unheard nothing mended, oldest first', () => {
    const events = [
      event('run_started', 'app/a', {}, 100),
      unheard('app/a', null, 50),
      event('run_started', 'app/b', {}, 100),
      unheard('app/b', null, 60),
      // Mended on a later look.
      event('run_started', 'app/c', {}, 100),
      unheard('app/c', null, 40),
      unheard('app/c', 'listened again', 39),
      // Started again, stopped, or removed since: none of them is unheard now.
      unheard('app/d', null, 40),
      event('run_started', 'app/d', {}, 30),
      unheard('app/e', null, 40),
      event('run_exited', 'app/e', { code: 0 }, 30),
      unheard('app/f', null, 40),
      event('task_removed', 'app/f', {}, 30),
    ]
    // Oldest by when each was last set, which is journal order.
    expect(stillUnheardIn(events).map((one) => one.task)).toEqual(['app/a', 'app/b'])
  })

  it('says them in the briefing with what to do, and says nothing once they are mended', () => {
    const said = composeBriefing({
      now: NOW,
      events: [event('run_started', 'app/refunds', {}, 100), unheard('app/refunds', null, 30)],
    })
    expect(said).toContain(
      'Agents that could not reach Tade when it last looked, and that Tade could not mend — every Tade call they make is refused, so stop and start each with tade_run_stop and tade_run_start:\n- app/refunds, found 30m ago',
    )
    const mended = composeBriefing({
      now: NOW,
      events: [
        event('run_started', 'app/refunds', {}, 100),
        unheard('app/refunds', null, 30),
        unheard('app/refunds', 'started again', 29),
      ],
    })
    expect(mended).not.toContain('could not reach Tade')
  })
})
