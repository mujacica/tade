import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  askedInInbox,
  CLOSE_SETTLE_MS,
  type CloseNow,
  closeFactsFrom,
  closeWaitsOn,
  type IdleNow,
  idleWaitsOn,
} from '../src/close-when-done.ts'
import { type Config, ConfigSchema } from '../src/config.ts'
import { parseConfig, writeSetting } from '../src/config-file.ts'
import type { TadeEvent } from '../src/events.ts'
import { closeWhenDoneFor } from '../src/project.ts'
import { parseSetting, settingsOf } from '../src/settings.ts'

// When a finished agent's lane may close: on the journal's word and never on
// how it looks, and never while it is still saying something.

const T = 'app/refunds'
const AT = Date.parse('2026-11-07T10:00:00.000Z')

let seq = 0
const line = (type: string, detail: Record<string, unknown> = {}, task = T): TadeEvent =>
  ({
    seq: ++seq,
    ts: new Date(AT + seq).toISOString(),
    type,
    task,
    run: null,
    lane: null,
    urgency: 'notable',
    detail,
  }) as unknown as TadeEvent

const facts = (...lines: TadeEvent[]) =>
  closeFactsFrom(lines).get(T) ?? {
    done: null,
    turn: 'unknown' as const,
    quietSince: 0,
    asked: false,
    limited: false,
    wakeBy: 0,
    told: null,
  }

/** Everything clear, long enough after: what each case then takes away. */
const clear: CloseNow = {
  now: AT + 60_000,
  turn: 'unknown',
  approval: false,
  lost: false,
  told: true,
  looking: false,
}

describe('what a close waits on', () => {
  it('closes a task the journal says finished, once its turn has ended', () => {
    const ended = facts(line('turn_started'), line('task_done'), line('turn_done'))
    expect(closeWaitsOn(ended, clear)).toBeNull()
  })

  it('never closes one mid-turn, on either the journal’s word or its run’s', () => {
    // `tade_done` is a tool call: the line is written with the turn still open.
    const midTurn = facts(line('turn_started'), line('task_done'))
    expect(closeWaitsOn(midTurn, clear)).toBe('turn')
    expect(closeWaitsOn(midTurn, { ...clear, turn: 'idle' })).toBe('turn')
    const ended = facts(line('turn_started'), line('task_done'), line('turn_done'))
    expect(closeWaitsOn(ended, { ...clear, turn: 'running' })).toBe('turn')
  })

  it('does not guess at a turn nothing has said anything about', () => {
    expect(closeWaitsOn(facts(line('task_done')), clear)).toBe('turn')
    expect(closeWaitsOn(facts(line('task_done')), { ...clear, turn: 'idle' })).toBeNull()
  })

  it('leaves open what never finished: a turn ending and a question are not finishing', () => {
    expect(closeWaitsOn(facts(line('turn_started'), line('turn_done')), clear)).toBe('finished')
    const asked = facts(line('turn_done'), line('document_ready', { asked: 'A or B?' }))
    expect(closeWaitsOn(asked, clear)).toBe('finished')
  })

  it('takes a question asked after finishing as work that is not finished after all', () => {
    const askedAfter = facts(line('task_done'), line('document_ready', { asked: 'A or B?' }))
    expect(closeWaitsOn(askedAfter, clear)).toBe('finished')
    // A draft it carries on past is not somebody being waited on.
    const draft = facts(
      line('turn_done'),
      line('task_done'),
      line('document_ready', { waits: false }),
    )
    expect(closeWaitsOn(draft, clear)).toBeNull()
  })

  it('waits for the orchestrator to have what it reported, before anything else', () => {
    const ended = facts(line('task_done'), line('turn_done'))
    expect(closeWaitsOn(ended, { ...clear, told: false })).toBe('report')
    expect(closeWaitsOn(ended, { ...clear, told: false, lost: true })).toBe('report')
  })

  it('leaves what arrives behind a turn’s last word the moment it needs', () => {
    const ended = facts(line('task_done'), line('turn_done'))
    const quiet = ended.quietSince
    expect(closeWaitsOn(ended, { ...clear, now: quiet + CLOSE_SETTLE_MS - 1 })).toBe('settling')
    expect(closeWaitsOn(ended, { ...clear, now: quiet + CLOSE_SETTLE_MS })).toBeNull()
  })

  it('leaves alone one waiting on an approval, and one somebody has in front of them', () => {
    const ended = facts(line('task_done'), line('turn_done'))
    expect(closeWaitsOn(ended, { ...clear, approval: true })).toBe('approval')
    expect(closeWaitsOn(ended, { ...clear, looking: true })).toBe('looking')
  })

  it('has no turn to wait for where its process went with the window', () => {
    const cut = facts(line('turn_started'), line('task_done'))
    expect(closeWaitsOn(cut, { ...clear, lost: true, looking: true })).toBeNull()
  })

  it('owes one close per finishing, so opening an agent again is not undone', () => {
    const closed = facts(line('task_done'), line('turn_done'), line('agent_closed'))
    expect(closeWaitsOn(closed, clear)).toBe('finished')
    const reopened = facts(
      line('task_done'),
      line('turn_done'),
      line('run_started'),
      line('turn_done'),
    )
    expect(closeWaitsOn(reopened, clear)).toBe('finished')
    const again = facts(
      line('task_done'),
      line('run_started'),
      line('task_done'),
      line('turn_done'),
    )
    expect(closeWaitsOn(again, clear)).toBeNull()
    expect(closeWaitsOn(facts(line('task_done'), line('task_removed')), clear)).toBe('finished')
  })

  it('still owes one to an agent Tade itself brought back', () => {
    // Finished with the setting off, brought back by every restart, and then the setting
    // turned on: thirteen of them sat open for a day (30 December 2026).
    const back = facts(
      line('turn_started'),
      line('task_done'),
      line('turn_done'),
      line('run_started', { back: true }),
      line('run_started', { back: true }),
    )
    expect(back.done?.type).toBe('task_done')
    expect(closeWaitsOn(back, clear)).toBeNull()
    // A turn the window went in the middle of is one nobody saw the end of.
    const cut = facts(line('turn_started'), line('task_done'), line('run_started', { back: true }))
    expect(closeWaitsOn(cut, clear)).toBe('turn')
    expect(closeWaitsOn(cut, { ...clear, turn: 'idle' })).toBeNull()
  })

  it('owes no close to a boxed agent started or come back to after its close', () => {
    // A server writes `box_reopened` and `box_started`, never `run_started`: reading only that, a
    // reopened agent stayed finished and owed a close, and was told closed while it worked (ipax, 24 Dec).
    for (const back of ['box_reopened', 'box_started']) {
      const reopened = facts(
        line('task_done'),
        line('turn_done'),
        line('agent_closed'),
        line(back),
        line('turn_done'),
      )
      expect(reopened.done, back).toBeNull()
      expect(closeWaitsOn(reopened, clear), back).toBe('finished')
      const again = facts(
        line('task_done'),
        line('turn_done'),
        line('agent_closed'),
        line(back),
        line('turn_done'),
        line('task_done'),
        line('turn_done'),
      )
      expect(closeWaitsOn(again, clear), back).toBeNull()
    }
  })

  it('reads only its own lines, and only that task’s', () => {
    const other = closeFactsFrom([line('task_done', {}, 'app/other'), line('said', {})])
    expect(other.has(T)).toBe(false)
    expect(other.get('app/other')?.done?.type).toBe('task_done')
  })
})

describe('what an idle close waits on', () => {
  const HOUR = 3_600_000
  const idle: IdleNow = {
    now: AT + 3 * HOUR,
    after: 2 * HOUR,
    turn: 'unknown',
    held: () => null,
    looking: false,
  }
  const quiet = () => facts(line('run_started'), line('turn_started'), line('turn_done'))

  it('closes one that has done nothing for long enough, finished or not', () => {
    expect(idleWaitsOn(quiet(), idle)).toBeNull()
    expect(idleWaitsOn(quiet(), { ...idle, now: AT + HOUR })).toBe('quiet')
    const finished = facts(line('turn_started'), line('task_done'), line('turn_done'))
    expect(idleWaitsOn(finished, idle)).toBeNull()
  })

  it('never closes one where the limit is 0', () => {
    expect(idleWaitsOn(quiet(), { ...idle, after: 0 })).toBe('quiet')
  })

  it('never closes one at work, or whose turn nothing can say has ended', () => {
    expect(idleWaitsOn(facts(line('turn_started')), idle)).toBe('quiet')
    expect(idleWaitsOn(quiet(), { ...idle, turn: 'running' })).toBe('quiet')
    expect(idleWaitsOn(facts(line('run_started')), idle)).toBe('quiet')
    expect(idleWaitsOn(facts(line('run_started')), { ...idle, turn: 'idle' })).toBeNull()
  })

  it('counts from when somebody opened it, and not from when Tade brought it back', () => {
    const later = (detail: Record<string, unknown>) =>
      ({
        ...line('run_started', detail),
        ts: new Date(AT + 2.5 * HOUR).toISOString(),
      }) as TadeEvent
    const before = [line('turn_started'), line('turn_done')]
    expect(idleWaitsOn(facts(...before, later({ back: true })), idle)).toBeNull()
    expect(idleWaitsOn(facts(...before, later({})), { ...idle, turn: 'idle' })).toBe('quiet')
  })

  it('leaves one that was told something and has not begun on it', () => {
    // A machine asleep between a start and its first turn wakes to an agent hours quiet.
    const started = facts(line('run_started', { told: true }))
    expect(idleWaitsOn(started, { ...idle, turn: 'idle' })).toBe('what it was told')
    const steered = facts(line('turn_started'), line('turn_done'), line('message_sent'))
    expect(idleWaitsOn(steered, idle)).toBe('what it was told')
    expect(
      idleWaitsOn(
        facts(
          line('turn_started'),
          line('turn_done'),
          line('message_sent'),
          line('message_delivered'),
        ),
        idle,
      ),
    ).toBeNull()
    // Told in the middle of a turn that ended well, it read it in that one; one that failed did not.
    const during = (status: string) =>
      facts(line('turn_started'), line('message_sent'), line('turn_done', { status }))
    expect(idleWaitsOn(during('ok'), idle)).toBeNull()
    expect(idleWaitsOn(during('error'), idle)).toBe('what it was told')
  })

  it('leaves one waiting for an answer until a turn begins again', () => {
    for (const asks of [
      line('question_asked', { by: 'agent' }),
      line('document_ready', { asked: 'A or B?' }),
    ]) {
      expect(idleWaitsOn(facts(line('turn_started'), asks, line('turn_done')), idle)).toBe(
        'an answer',
      )
      expect(
        idleWaitsOn(
          facts(
            line('turn_started'),
            asks,
            line('turn_done'),
            line('turn_started'),
            line('turn_done'),
          ),
          idle,
        ),
      ).toBeNull()
    }
    // The orchestrator asking the person about it is not the agent asking.
    const about = facts(line('turn_done'), line('question_asked', { by: 'orchestrator' }))
    expect(idleWaitsOn(about, idle)).toBeNull()
  })

  it('leaves one that asked to be woken, until it is or the wait gives up', () => {
    const waits = line('agent_waiting', { for: 'ci', until: AT + 5 * HOUR })
    const waiting = facts(line('turn_started'), waits, line('turn_done'))
    expect(idleWaitsOn(waiting, idle)).toBe('what it asked to be woken for')
    expect(idleWaitsOn(waiting, { ...idle, now: AT + 6 * HOUR })).toBeNull()
    const woken = facts(line('turn_started'), waits, line('turn_done'), line('agent_woken'))
    expect(idleWaitsOn(woken, idle)).toBeNull()
  })

  it('leaves one a rate limit cut off while it may still be told to carry on', () => {
    const cut = facts(
      line('turn_started'),
      line('turn_done', { status: 'error', why: '429 too many requests' }),
    )
    expect(idleWaitsOn(cut, idle)).toBe('its rate limit')
    expect(idleWaitsOn(cut, { ...idle, now: AT + 7 * HOUR })).toBeNull()
  })

  it('leaves the one being looked at, and asks what else holds it only once it is quiet', () => {
    expect(idleWaitsOn(quiet(), { ...idle, looking: true })).toBe('looking')
    expect(idleWaitsOn(quiet(), { ...idle, held: () => 'an approval' })).toBe('an approval')
    const asked: string[] = []
    const held = () => {
      asked.push('asked')
      return null
    }
    idleWaitsOn(quiet(), { ...idle, now: AT + HOUR, held })
    expect(asked).toEqual([])
  })

  it('is held by an Inbox item its agent waits on, and not by one only about its work', () => {
    expect(askedInInbox(T, [{ task: T, kind: 'asked' }])).toBe(true)
    expect(askedInInbox(T, [{ task: 'app/other', kind: 'asked' }])).toBe(false)
    expect(askedInInbox(T, [{ task: T, kind: 'document' }])).toBe(false)
  })
})

describe('who says so', () => {
  const config = (agents: unknown, project: unknown): Config =>
    ConfigSchema.parse({ agents, projects: { app: { root: '/tmp/app', ...(project as object) } } })

  it('is off unless somebody says, the project’s word over the machine’s', () => {
    expect(closeWhenDoneFor(config({}, {}), 'app')).toBe(false)
    expect(closeWhenDoneFor(config({ close_when_done: true }, {}), 'app')).toBe(true)
    expect(
      closeWhenDoneFor(config({ close_when_done: true }, { close_when_done: 'off' }), 'app'),
    ).toBe(false)
    expect(closeWhenDoneFor(config({}, { close_when_done: 'on' }), 'app')).toBe(true)
    expect(closeWhenDoneFor(config({ close_when_done: true }, {}), null)).toBe(true)
  })

  it('is written by the one path every door uses, and the schema refuses a bad value', () => {
    const file = join(mkdtempSync(join(tmpdir(), 'tade-close-')), 'config.yaml')
    writeFileSync(file, 'projects:\n  app:\n    root: /tmp/app\n')
    const read = () => {
      const parsed = parseConfig(readFileSync(file, 'utf8'))
      if (!parsed.ok) throw new Error(parsed.issues[0]?.message)
      return parsed.config
    }
    const write = (path: string, said: string) => {
      const row = settingsOf(read())
        .flatMap((group) => group.settings)
        .find((one) => one.path === path)
      if (!row) throw new Error(`no row for ${path}`)
      writeSetting(file, path, parseSetting(row, said))
    }
    write('agents.close_when_done', 'true')
    expect(closeWhenDoneFor(read(), 'app')).toBe(true)
    write('projects.app.close_when_done', 'off')
    expect(closeWhenDoneFor(read(), 'app')).toBe(false)
    // Empty goes back to following the machine, and the key leaves the file.
    write('projects.app.close_when_done', '')
    expect(closeWhenDoneFor(read(), 'app')).toBe(true)
    expect(readFileSync(file, 'utf8')).not.toContain('close_when_done: off')
    // Refused by the schema, naming the key: the page and the CLI put it back as it was.
    write('projects.app.close_when_done', 'maybe')
    const bad = parseConfig(readFileSync(file, 'utf8'))
    expect(bad.ok).toBe(false)
    if (bad.ok) return
    expect(bad.issues[0]?.path).toBe('projects.app.close_when_done')
  })
})
