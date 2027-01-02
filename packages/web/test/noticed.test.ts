import { attentionFor, DEFAULT_ATTENTION } from '@tade/core'
import { describe, expect, it } from 'vitest'
import {
  type Change,
  changesBetween,
  type FoundNow,
  findingLoud,
  foundBetween,
  HAPPENINGS,
  type ItemNow,
  keyOf,
  NOTICE_STATUS,
  NOTICE_TAG,
  NOTICE_TITLE,
  type NoticeCategory,
  type Noticing,
  noticeFor,
  noticeStatus,
  oneEach,
  payloadOf,
  postedOf,
  rootOf,
  type TaskNow,
  waitingBetween,
  wasOf,
} from '../src/noticed.ts'

// What is worth waking a phone for, and — the half that matters more — what a
// notification is allowed to say.
//
// The payload test is the one this file exists for. `PUSH_SAYS_NOTHING` is a
// sentence in the domain, and a sentence is not a guarantee: what is asserted
// here is that nothing of the work reaches the bytes unless both halves of the
// details decision are true, over a task whose every string is something a
// payload must never carry.

const SETTINGS = DEFAULT_ATTENTION.push

function task(over: Partial<TaskNow> = {}): TaskNow {
  return {
    id: 'checkout/stripe-v15',
    project: 'checkout',
    state: 'working',
    waiting: false,
    finished: false,
    queue: '',
    title: 'Move to Stripe v15',
    ...over,
  }
}

/** The world as the last beat saw it: every task, as it was then. */
function before(...tasks: TaskNow[]) {
  return new Map(tasks.map((one) => [one.id, wasOf(one)]))
}

function noticing(over: Partial<Noticing> = {}): Noticing {
  return {
    now: 1_000_000,
    settings: SETTINGS,
    sentInLastHour: 0,
    lastInputAt: null,
    // 14:00, which is outside every default quiet hours.
    localHour: 14,
    details: false,
    already: new Set(),
    ...over,
  }
}

describe('what changed between two beats', () => {
  it('finds each of the five transitions, and names it', () => {
    const cases: [Partial<TaskNow>, Partial<TaskNow>, string][] = [
      [{}, { waiting: true, state: 'blocked' }, 'wants'],
      [{}, { state: 'blocked' }, 'stuck'],
      [{ queue: 'waiting' }, { queue: 'held' }, 'held'],
      [{}, { state: 'failed' }, 'red'],
      [{}, { finished: true }, 'done'],
      [{}, { state: 'merged' }, 'done'],
    ]
    for (const [was, now, what] of cases) {
      const changes = changesBetween(before(task(was)), [task(now)])
      expect(
        changes.map((one) => one.what),
        what,
      ).toEqual([what])
    }
  })

  it('says nothing about a state that has not changed', () => {
    // A task blocked for an hour is not news, and a loop over what is blocked
    // *now* would send that hour's worth every beat.
    const blocked = task({ state: 'blocked' })
    expect(changesBetween(before(blocked), [blocked])).toEqual([])
    const waiting = task({ state: 'blocked', waiting: true })
    expect(changesBetween(before(waiting), [waiting])).toEqual([])
  })

  it('does not call finished work stuck when its agent’s next turn ends', () => {
    // Answered after it finished: one short turn, and idle again.
    const answering = task({ state: 'working', finished: true })
    const ended = task({ state: 'blocked', finished: true })
    expect(changesBetween(before(answering), [ended])).toEqual([])
  })

  it('says nothing about a task the last beat had never seen', () => {
    // The whole of *nothing is caught up*: a window that has just opened would
    // otherwise notify about everything that was already true, which is the
    // one shape that gets a feature turned off in its first minute.
    expect(changesBetween(new Map(), [task({ state: 'blocked', waiting: true })])).toEqual([])
  })

  it('answers one transition per task, and the one somebody wants first', () => {
    // Blocked *and* an approval waiting is one notification and it is the
    // approval: it is the only one of the five where work is standing still
    // until a person answers.
    const changes = changesBetween(before(task()), [
      task({ state: 'blocked', waiting: true, finished: true }),
    ])
    expect(changes.map((one) => one.what)).toEqual(['wants'])
  })

  it('never says done twice, in either order', () => {
    // Both directions, because *finished* and *merged* are two things that
    // each mean the work is done and a rule written as two conditions is two
    // buzzes about one piece of work.
    const marked = task({ finished: true })
    const landed = task({ state: 'merged' })
    expect(changesBetween(before(task()), [marked]).map((one) => one.what)).toEqual(['done'])
    expect(changesBetween(before(marked), [task({ finished: true, state: 'merged' })])).toEqual([])
    expect(changesBetween(before(task()), [landed]).map((one) => one.what)).toEqual(['done'])
    expect(changesBetween(before(landed), [task({ finished: true, state: 'merged' })])).toEqual([])
  })

  it('says nothing about a task that has gone', () => {
    // A row the projection dropped — revoked reach, a closed project — is not
    // a transition: there is nothing to say and nobody to say it about.
    expect(changesBetween(before(task()), [])).toEqual([])
  })
})

describe('what a notification is allowed to say', () => {
  /** A task whose every string is something a payload must never carry. */
  const secret = task({
    id: 'acme-private/rotate-the-signing-key',
    title: 'Rotate the production signing key for acme.example',
  })

  it('carries a count and Tade’s own words, and nothing of the work', () => {
    const changes = changesBetween(before(secret), [{ ...secret, waiting: true }])
    const decided = noticeFor(changes, noticing())
    expect(decided.send).toBe(true)
    if (!decided.send) return
    const bytes = JSON.stringify(decided.notice)
    for (const leak of [
      'acme-private',
      'rotate-the-signing-key',
      'Rotate the production',
      'acme.example',
      'signing key',
    ]) {
      expect(bytes, leak).not.toContain(leak)
    }
    expect(decided.notice.title).toBe(NOTICE_TITLE)
    expect(decided.notice.tag).toBe(NOTICE_TAG)
    expect(decided.notice.body).toBe('[Approve] An agent')
    // Four fields and no more: a `url` or a `data` would be a project and a
    // task in something a push service keeps and a lock screen draws. The
    // category is an Inbox kind, Tade's own word.
    expect(Object.keys(decided.notice).sort()).toEqual(['body', 'category', 'tag', 'title'])
    expect(decided.notice.category).toBe('approval')
  })

  it('names the work only where details are on, and never more than the name', () => {
    const changes = changesBetween(before(secret), [{ ...secret, waiting: true }])
    const decided = noticeFor(changes, noticing({ details: true }))
    expect(decided.send).toBe(true)
    if (!decided.send) return
    expect(decided.notice.body).toBe('[Approve] Rotate the production signing key for acme.example')
    // The *name* and not the id: a task id is a project and a slug, and the
    // project is the half nobody asked to put on a lock screen.
    expect(decided.notice.body).not.toContain('acme-private/')
  })

  it('opens the one piece of work it names, and only where it names it', () => {
    const changes = changesBetween(before(secret), [{ ...secret, waiting: true }])
    const named = noticeFor(changes, noticing({ details: true }))
    if (!named.send) throw new Error('nothing was sent')
    // Its address, which carries its id: what turning details on says it adds.
    expect(named.notice.opens).toBe('/t/acme-private/rotate-the-signing-key')
    const generic = noticeFor(changes, noticing())
    if (!generic.send) throw new Error('nothing was sent')
    expect(generic.notice.opens).toBeUndefined()
    const was = before(task({ id: 'a/one' }), task({ id: 'a/two' }))
    const several = noticeFor(
      changesBetween(was, [
        task({ id: 'a/one', waiting: true }),
        task({ id: 'a/two', waiting: true }),
      ]),
      noticing({ details: true }),
    )
    if (!several.send) throw new Error('nothing was sent')
    expect(several.notice.opens).toBeUndefined()
  })

  it('names the routed thread only beside the one named piece of work', () => {
    const routed = task({ thread: 'topic:k7f2' })
    const changes = changesBetween(before(routed), [{ ...routed, waiting: true }])
    const named = noticeFor(changes, noticing({ details: true }))
    if (!named.send) throw new Error('nothing was sent')
    expect(named.notice.thread).toBe('topic:k7f2')
    const generic = noticeFor(changes, noticing())
    if (!generic.send) throw new Error('nothing was sent')
    expect(generic.notice.thread).toBeUndefined()
    const own = noticeFor(
      changesBetween(before(secret), [{ ...secret, waiting: true }]),
      noticing({ details: true }),
    )
    if (!own.send) throw new Error('nothing was sent')
    expect(own.notice.thread).toBe('task:acme-private/rotate-the-signing-key')
    const unread = noticeFor(
      changesBetween(before(routed), [{ ...routed, waiting: true, thread: null }]),
      noticing({ details: true }),
    )
    if (!unread.send) throw new Error('nothing was sent')
    expect(unread.notice.thread).toBeUndefined()
    const mixed = noticeFor(
      [...changes, { task: 'a/other', project: 'a', what: 'done', title: 'Other' } as Change],
      noticing({ details: true }),
    )
    if (!mixed.send) throw new Error('nothing was sent')
    expect(mixed.notice.thread).toBeUndefined()
  })

  it('stays generic with details on where the work has no name', () => {
    const unnamed = task({ title: '' })
    const changes = changesBetween(before(unnamed), [{ ...unnamed, waiting: true }])
    const decided = noticeFor(changes, noticing({ details: true }))
    expect(decided.send).toBe(true)
    if (decided.send) expect(decided.notice.body).toBe('[Approve] An agent')
  })

  it('coalesces several into one, with no name in it whatever the setting says', () => {
    // Three task names on a lock screen is the whole of what somebody who
    // picked up the phone would read, so a count is the only honest plural.
    const was = before(task({ id: 'a/one' }), task({ id: 'a/two' }), task({ id: 'a/three' }))
    const changes = changesBetween(was, [
      task({ id: 'a/one', waiting: true }),
      task({ id: 'a/two', waiting: true }),
      task({ id: 'a/three', state: 'failed' }),
    ])
    const decided = noticeFor(changes, noticing({ details: true }))
    expect(decided.send).toBe(true)
    if (!decided.send) return
    expect(decided.notice.body).toBe('[Approve] 2 agents, and 1 other')
    expect(decided.notice.body).not.toContain('Move to Stripe')
  })

  it('leads a mixed batch with the worst status, then its count and the others', () => {
    const changes: Change[] = [
      ...['a/one', 'a/two', 'a/three'].map((id) => ({
        task: id,
        project: 'a',
        what: 'done' as const,
        title: id,
      })),
      ...['topic:one', 'topic:two'].map((id) => ({
        task: id,
        project: '',
        what: 'replied' as const,
        title: id,
      })),
    ]
    const decided = noticeFor(changes, noticing({ details: true }))
    expect(decided.send && decided.notice.body).toBe('[Finished] 3 agents, and 2 others')
  })

  it('puts finished before the name of the work', () => {
    const typing = task({ title: 'Typing never waits in the window' })
    const decided = noticeFor(
      changesBetween(before(typing), [{ ...typing, finished: true }]),
      noticing({ details: true }),
    )
    expect(decided.send && decided.notice.body).toBe('[Finished] Typing never waits in the window')
  })

  it('counts several of each kind in that kind’s own words', () => {
    const several = (what: Change['what']) => {
      const changes = ['a/one', 'a/two'].map((id) => ({ task: id, project: 'a', what, title: id }))
      const decided = noticeFor(changes, noticing({ details: true }))
      return decided.send ? decided.notice.body : null
    }
    expect(Object.fromEntries(HAPPENINGS.map((what) => [what, several(what)]))).toEqual({
      wants: '[Approve] 2 agents',
      stuck: '[Stopped] 2 agents',
      held: '[Held] 2 queued tasks',
      red: '[Failed] 2 agents',
      done: '[Finished] 2 agents',
      found: '[Proposal] 2 automations',
      replied: '[Reply] 2 threads',
    })
  })

  it('leads with the worst, in the order somebody would want them', () => {
    const was = before(task({ id: 'a/one' }), task({ id: 'a/two' }))
    const decided = noticeFor(
      changesBetween(was, [
        task({ id: 'a/one', finished: true }),
        task({ id: 'a/two', state: 'blocked' }),
      ]),
      noticing(),
    )
    expect(decided.send).toBe(true)
    // `stuck` is ahead of `done` in `HAPPENINGS`, so its status leads.
    if (decided.send) expect(decided.notice.body).toBe('[Stopped] An agent, and 1 other')
    expect(HAPPENINGS.indexOf('stuck')).toBeLessThan(HAPPENINGS.indexOf('done'))
  })

  it('says one thing in the singular and several in the plural', () => {
    const was = before(task({ id: 'a/one' }), task({ id: 'a/two' }))
    const one = noticeFor(changesBetween(was, [task({ id: 'a/one', state: 'failed' })]), noticing())
    expect(one.send && one.notice.body).toBe('[Failed] An agent')
    const both = noticeFor(
      changesBetween(was, [
        task({ id: 'a/one', state: 'failed' }),
        task({ id: 'a/two', state: 'failed' }),
      ]),
      noticing(),
    )
    expect(both.send && both.notice.body).toBe('[Failed] 2 agents')
  })
})

describe('the status leads every notification kind', () => {
  const item = (kind: NoticeCategory, key = `${kind}:item`): Change => ({
    task: key,
    project: '',
    what: kind === 'red' ? 'red' : 'wants',
    title: '',
    item: { key, kind, task: null },
  })
  const cases: [string, Change, string][] = [
    ['finished', { task: 'a/done', project: 'a', what: 'done', title: '' }, '[Finished] An agent'],
    ['approval', item('approval'), '[Approve] An agent'],
    ['question', item('asked'), '[Question] Someone'],
    ['document', item('document'), '[Decide] A document'],
    ['stopped', item('blocked'), '[Stopped] An agent'],
    ['failed agent', item('stuck'), '[Failed] An agent'],
    ['failed check', item('red'), '[Failed] A check'],
    ['held', item('held'), '[Held] Queued work'],
    ['proposal', item('proposal'), '[Proposal] A plan'],
    ['request', item('request'), '[Request] Someone'],
    ['comments', item('guest'), '[Comments] A share'],
    ['reply', { task: 'topic:one', project: '', what: 'replied', title: '' }, '[Reply] A thread'],
    ['reminder', item('held', 'reminder:todo'), '[Reminder] A to-do'],
  ]

  it('has one short status word or two for every kind, in the shared table', () => {
    expect(NOTICE_STATUS).toEqual({
      done: 'Finished',
      approval: 'Approve',
      asked: 'Question',
      document: 'Decide',
      blocked: 'Stopped',
      stuck: 'Failed',
      red: 'Failed',
      held: 'Held',
      proposal: 'Proposal',
      request: 'Request',
      guest: 'Comments',
      replied: 'Reply',
      reminder: 'Reminder',
      unknown: 'Unknown',
    })
    expect(noticeStatus('not-a-kind')).toBe('Unknown')
    for (const [name, change, body] of cases) {
      const decided = noticeFor([change], noticing())
      expect(decided.send && decided.notice.body, name).toBe(body)
    }
  })

  it('keeps a reminder’s old category while giving it its own status', () => {
    const decided = noticeFor([item('held', 'reminder:todo')], noticing())
    expect(decided.send && decided.notice.category).toBe('held')
  })
})

describe('everything that stops one being sent', () => {
  const changes: Change[] = [{ task: 'a/one', project: 'a', what: 'wants', title: 'One' }]

  it('sends nothing when nothing changed', () => {
    const decided = noticeFor([], noticing())
    expect(decided).toEqual({ send: false, why: 'nothing changed' })
  })

  it('sends nothing while somebody is at the keyboard', () => {
    // Wider than voice's rule on purpose: voice drops *the focused task*,
    // because its question is which lane has your attention. A notification is
    // for somebody who is not here at all.
    const decided = noticeFor(changes, noticing({ lastInputAt: 1_000_000 - 30_000 }))
    expect(decided).toEqual({ send: false, why: 'you are at the keyboard' })
    // And sends again once the window has passed.
    const later = noticeFor(
      changes,
      noticing({ lastInputAt: 1_000_000 - SETTINGS.focusWindowMs - 1 }),
    )
    expect(later.send).toBe(true)
  })

  it('sends nothing inside quiet hours, wrapping midnight', () => {
    for (const hour of [22, 23, 0, 3, 7]) {
      expect(noticeFor(changes, noticing({ localHour: hour })).send, String(hour)).toBe(false)
    }
    for (const hour of [8, 12, 21]) {
      expect(noticeFor(changes, noticing({ localHour: hour })).send, String(hour)).toBe(true)
    }
  })

  it('reads the quiet hours and the budget a person wrote for the earbud', () => {
    // The two personal halves of attention are facts about the person, not
    // about the surface: a second set of quiet hours for phones is the drift
    // `attentionFor` exists to prevent.
    const settings = attentionFor('push', { quiet: '09:00-17:00', budget: 1 })
    expect(noticeFor(changes, noticing({ settings, localHour: 12 })).send).toBe(false)
    expect(noticeFor(changes, noticing({ settings, localHour: 20 })).send).toBe(true)
    const spent = noticeFor(changes, noticing({ settings, localHour: 20, sentInLastHour: 1 }))
    expect(spent).toEqual({ send: false, why: 'hourly budget of 1 reached' })
  })

  it('sends a fifth and a twentieth question in an hour by default', () => {
    for (const sentInLastHour of [4, 19]) {
      const number = sentInLastHour + 1
      const question = waitingBetween(new Set(), [
        { key: `asked:q${number}`, kind: 'asked', from: 'tade', task: null, rev: null },
      ])
      const decided = noticeFor(question, noticing({ sentInLastHour }))
      expect(decided, `question ${number}`).toMatchObject({
        send: true,
        notice: { category: 'asked' },
      })
    }
  })

  it('stops at a written budget rather than over it, the way voice does', () => {
    const settings = attentionFor('push', { budget: 4 })
    const at = noticing({ settings, sentInLastHour: 4 })
    expect(noticeFor(changes, at).send).toBe(false)
    const under = noticing({ settings, sentInLastHour: 3 })
    expect(noticeFor(changes, under).send).toBe(true)
  })

  it('sends nothing where every change has already been sent, with no hourly limit either', () => {
    const already = new Set(changes.map(keyOf))
    expect(noticeFor(changes, noticing({ sentInLastHour: 19, already }))).toEqual({
      send: false,
      why: 'already sent',
    })
  })

  it('sends only what is new, and says which keys it used', () => {
    const two: Change[] = [...changes, { task: 'a/two', project: 'a', what: 'red', title: 'Two' }]
    const decided = noticeFor(two, noticing({ already: new Set([keyOf(changes[0] as Change)]) }))
    expect(decided.send).toBe(true)
    if (!decided.send) return
    expect(decided.keys).toEqual(['a/two\nred'])
    expect(decided.notice.body).toBe('[Failed] An agent')
  })

  it('keys a change by the task and what happened, so the same thing twice is once', () => {
    // A task that goes red, is fixed and goes red again is two notifications; a
    // task that is blocked across twenty beats is one.
    expect(keyOf({ task: 'a/one', project: 'a', what: 'red', title: 'x' })).toBe('a/one\nred')
    expect(keyOf({ task: 'a/one', project: 'a', what: 'stuck', title: 'x' })).not.toBe('a/one\nred')
  })
})

describe('what an action from a notification needs', () => {
  it('names the Inbox kind of the worst change, whatever the details setting', () => {
    const cases: [Partial<TaskNow>, string][] = [
      [{ waiting: true }, 'approval'],
      [{ state: 'blocked' }, 'blocked'],
      [{ queue: 'held' }, 'held'],
      [{ state: 'failed' }, 'stuck'],
      [{ finished: true }, 'done'],
    ]
    for (const [now, category] of cases) {
      const decided = noticeFor(changesBetween(before(task()), [task(now)]), noticing())
      expect(decided.send && decided.notice.category, category).toBe(category)
    }
  })

  it('carries the work’s revision only beside its address, which is only with details on', () => {
    const was = before(task({ rev: 'r1' }))
    const changes = changesBetween(was, [task({ waiting: true, rev: 'r2' })])
    const named = noticeFor(changes, noticing({ details: true }))
    expect(named.send && named.notice.rev).toBe('r2')
    const generic = noticeFor(changes, noticing())
    expect(generic.send && generic.notice.rev).toBeUndefined()
    // Two named things are a count, so neither revision goes.
    const two = before(task({ id: 'a/one', rev: 'x' }), task({ id: 'a/two', rev: 'y' }))
    const several = noticeFor(
      changesBetween(two, [
        task({ id: 'a/one', waiting: true, rev: 'x2' }),
        task({ id: 'a/two', waiting: true, rev: 'y2' }),
      ]),
      noticing({ details: true }),
    )
    expect(several.send && several.notice.rev).toBeUndefined()
  })
})

describe('the bytes a notification is sent as', () => {
  const notice = { title: NOTICE_TITLE, body: '[Approve] 2 agents', tag: NOTICE_TAG }

  it('is the three fields alone where the page to open is not known', () => {
    expect(payloadOf(notice, null)).toEqual(notice)
  })

  it('is a Declarative Web Push message too, with the three fields kept at the top', () => {
    // The top three are what `sw.js` reads, so a browser that cannot read the
    // declarative half — Chrome, Firefox, Safari before 18.4, or WebKit
    // refusing it — hands the worker exactly what it always got.
    const sent = payloadOf(notice, 'https://tade.example.com/')
    expect(sent).toEqual({
      ...notice,
      web_push: 8030,
      notification: { ...notice, navigate: 'https://tade.example.com/', silent: false },
    })
    // Never `mutable`: a phone that reads it draws it with no worker at all.
    expect(JSON.stringify(sent)).not.toContain('mutable')
  })

  it('carries the work’s address where the notice names it, for the worker and the phone', () => {
    const named = { ...notice, opens: '/t/tade/fix' }
    expect(payloadOf(named, null)).toEqual({ ...notice, open: '/t/tade/fix' })
    const sent = payloadOf(named, 'https://tade.example.com/')
    expect(sent.notification).toEqual({
      ...notice,
      navigate: 'https://tade.example.com/t/tade/fix',
      silent: false,
    })
  })

  it('keeps the status at the front when a long line is cut', () => {
    const posted = postedOf({
      ...notice,
      body: `[Finished] ${'x'.repeat(400)}`,
      category: 'done',
    })
    expect(posted.says).toHaveLength(300)
    expect(posted.says.startsWith('[Finished] ')).toBe(true)
  })

  it('opens the root of the host the device paired on, never a project', () => {
    expect(rootOf('tade.example.com')).toBe('https://tade.example.com/')
    expect(rootOf('studio.yak-bebop.ts.net')).toBe('https://studio.yak-bebop.ts.net/')
    expect(rootOf('localhost:7654')).toBe('http://localhost:7654/')
    expect(rootOf('127.0.0.1:7654')).toBe('http://127.0.0.1:7654/')
    expect(rootOf('[::1]:7654')).toBe('http://[::1]:7654/')
  })
})

describe('a finding is quiet unless its automation is loud or it proposes work (THREADS.md §3.8)', () => {
  const found = (over: Partial<FoundNow> = {}): FoundNow => ({
    key: 'sentry-errors\nSHOP-1A',
    project: 'shop',
    title: 'TypeError in checkout',
    proposed: false,
    loud: false,
    ...over,
  })

  it('is loud only where its automation was made loud or it proposes work', () => {
    expect(findingLoud(found())).toBe(false)
    expect(findingLoud(found({ loud: true }))).toBe(true)
    expect(findingLoud(found({ proposed: true }))).toBe(true)
  })

  it('is news once, loud, and never on the first beat', () => {
    expect(foundBetween(null, [found({ loud: true })])).toEqual([])
    expect(foundBetween(new Set(), [found()])).toEqual([])
    expect(foundBetween(new Set(), [found({ loud: true })])).toEqual([
      {
        task: 'sentry-errors\nSHOP-1A',
        project: 'shop',
        what: 'found',
        title: 'TypeError in checkout',
      },
    ])
    expect(foundBetween(new Set(['sentry-errors\nSHOP-1A']), [found({ loud: true })])).toEqual([])
  })

  it('names its finding thread, or the thread its schedule filed it into', () => {
    const own = noticeFor(
      foundBetween(new Set(), [found({ proposed: true })]),
      noticing({ details: true }),
    )
    if (!own.send) throw new Error('nothing was sent')
    expect(own.notice.thread).toBe('finding:sentry-errors:SHOP-1A')
    const filed = noticeFor(
      foundBetween(new Set(), [
        found({ proposed: true, thread: 'run:nightly:2026-12-28T09:00:00Z' }),
      ]),
      noticing({ details: true }),
    )
    if (!filed.send) throw new Error('nothing was sent')
    expect(filed.notice.thread).toBe('run:nightly:2026-12-28T09:00:00Z')
  })

  it('is a notice under every limit a transition has, and comes after them', () => {
    const changes = foundBetween(new Set(), [found({ proposed: true })])
    const noticing: Noticing = {
      now: 0,
      settings: SETTINGS,
      sentInLastHour: 0,
      lastInputAt: null,
      localHour: 14,
      details: false,
      already: new Set(),
    }
    const sent = noticeFor(changes, noticing)
    expect(sent).toMatchObject({
      send: true,
      notice: { body: '[Proposal] An automation', category: 'proposal' },
    })
    expect(noticeFor(changes, { ...noticing, localHour: 23 })).toEqual({
      send: false,
      why: 'quiet hours',
    })
    // A reply comes after a finding: the first a budget drops (design §7.1).
    expect(HAPPENINGS.at(-2)).toBe('found')
    expect(HAPPENINGS.at(-1)).toBe('replied')
  })
})

describe('which happenings a device chose (tade/1’s happenings)', () => {
  const red: Change = { task: 'checkout/a', project: 'checkout', what: 'red', title: 'A' }
  const done: Change = { task: 'checkout/b', project: 'checkout', what: 'done', title: 'B' }

  it('tells a device only of what it chose, and says and marks nothing else', () => {
    const sent = noticeFor([red, done], noticing({ wants: new Set(['done']) }))
    expect(sent).toMatchObject({ send: true, notice: { body: '[Finished] An agent' } })
    expect(sent.send && sent.keys).toEqual([keyOf(done)])
  })

  it('is silence where nothing is of a kind it chose', () => {
    expect(noticeFor([red], noticing({ wants: new Set(['wants']) }))).toEqual({
      send: false,
      why: 'not one this device asked about',
    })
    expect(noticeFor([red], noticing({ wants: new Set() })).send).toBe(false)
  })

  it('tells one that never chose about every one', () => {
    expect(noticeFor([red, done], noticing()).send && true).toBe(true)
  })
})

describe('every Inbox item that waits on the person (waitingBetween)', () => {
  // The 29 Dec question: the orchestrator's own `tade_ask`, which names no
  // task, so no task's transition ever said it and the phone heard nothing.
  const question: ItemNow = {
    key: 'asked:df8e7323',
    kind: 'asked',
    from: 'tade',
    task: null,
    rev: null,
  }
  const approval: ItemNow = {
    key: 'approval:shop/refunds:a1',
    kind: 'approval',
    from: 'refunds',
    task: 'shop/refunds',
    rev: 'p0.a1.q0',
  }
  const document: ItemNow = {
    key: 'document:shop/plan',
    kind: 'document',
    from: 'plan',
    task: 'shop/plan',
    rev: 'r3',
  }

  it('learns what waits on the first beat and says nothing of it', () => {
    expect(waitingBetween(null, [question])).toEqual([])
  })

  it('is news once for each item that began to wait, of its own kind', () => {
    const changes = waitingBetween(new Set(), [question, document])
    expect(changes.map((one) => [one.what, one.item?.kind])).toEqual([
      ['wants', 'asked'],
      ['wants', 'document'],
    ])
    expect(waitingBetween(new Set([question.key, document.key]), [question, document])).toEqual([])
  })

  it('leaves an approval on a task to that task’s own transition, never two notices', () => {
    expect(waitingBetween(new Set(), [approval])).toEqual([])
  })

  it('says a task-less question as a question, with its kind and no address, details off or on', () => {
    const [change] = waitingBetween(new Set(), [question])
    const generic = noticeFor([change as Change], noticing())
    expect(generic).toMatchObject({
      send: true,
      notice: { category: 'asked', body: '[Question] Someone' },
    })
    expect(generic.send && Object.keys(generic.notice).sort()).toEqual([
      'body',
      'category',
      'tag',
      'title',
    ])
    const named = noticeFor([change as Change], noticing({ details: true }))
    expect(named).toMatchObject({
      send: true,
      notice: { category: 'asked', body: '[Question] tade', about: question.key },
    })
    // A question nobody's task put opens no task and names no thread.
    expect(named.send && named.notice.opens).toBeUndefined()
    expect(named.send && named.notice.thread).toBeUndefined()
    // A device that posts its own hears it as somebody waiting on the person.
    expect(named.send && postedOf(named.notice)).toMatchObject({
      happening: 'wants',
      category: 'asked',
    })
  })

  it('opens the task an item is about, with its revision, only with details on', () => {
    const [change] = waitingBetween(new Set(), [document])
    const named = noticeFor([change as Change], noticing({ details: true }))
    expect(named).toMatchObject({
      send: true,
      notice: { category: 'document', opens: '/t/shop/plan', rev: 'r3', about: document.key },
    })
  })

  it('is one notice for an agent that stopped to ask, its question, never the stop beside it', () => {
    const stuck: Change = { task: 'shop/plan', project: 'shop', what: 'stuck', title: 'plan' }
    const asked = waitingBetween(new Set(), [{ ...question, task: 'shop/plan', from: 'plan' }])
    expect(oneEach([stuck, ...asked]).map((one) => one.item?.kind ?? one.what)).toEqual(['asked'])
    // A stop with no question beside it is still told.
    expect(oneEach([stuck])).toEqual([stuck])
  })
})
