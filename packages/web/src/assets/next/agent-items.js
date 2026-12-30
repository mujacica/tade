// An agent's events as what is drawn, one item under another: what it was
// told, what it said, its steps with what came of each, its helpers, what it
// asked and what went wrong. Pure: events in, items out (`test/desk-agent.test.ts`).

import { dayOf } from './talk-items.js'
import { stretchStarts } from './times.js'

/** How a step went, by the word `conversation.js` draws. Never `ok` where nobody said so. */
const went = (result) => (result.ok === true ? 'ok' : result.ok === false ? 'failed' : 'unknown')

/**
 * `{ items, todo, asked, ends }`: `ends` is the question it ends in, '' for none and
 * nothing where that is not here. `opts`: `working` whether its agent is at it now, `breaks` the numbers
 * a run of steps starts anew at, `threads` the helpers whose own work can be
 * read, `waiting` what was sent from here and is not in the record yet, and
 * `start` whether these reach the conversation's first event.
 */
export function agentItems(events, opts = {}) {
  const { working = false, breaks = new Set(), threads = [], waiting = [], start = false } = opts
  const items = []
  /** Steps, messages, helpers and questions by what names them. */
  const calls = new Map()
  const messages = new Map()
  const helpers = new Map()
  const questions = new Map()
  const todo = new Map()
  const helps = new Set(events.filter((one) => one.kind === 'helper').map((one) => one.call))
  /** The steps of the turn that is going: the ones that can still answer. */
  let open = []
  /** When the turn that is going began (`turn` `started`), and the items it had before. */
  let began = null

  const add = (item) => {
    items.push(item)
    return item
  }
  const step = (call) => {
    const run = items.at(-1)
    const calledAt = call.n
    if (run?.kind === 'calls' && !breaks.has(calledAt)) run.calls.push(call)
    // Named by its first step, so a run that grows stays the one that was opened.
    else add({ key: `c${calledAt}`, kind: 'calls', at: call.at, calls: [call] })
  }
  const over = () => {
    for (const call of open) if (call.outcome === 'running') call.outcome = 'none'
    open = []
  }

  for (const one of events) {
    const { n, at } = one
    /** A text, with the number its rest is asked for by. */
    const of = (text) => (text === null ? null : { ...text, n })
    switch (one.kind) {
      case 'sent':
        add({
          key: `e${n}`,
          kind: 'you',
          at,
          n,
          // Its opening is Tade's (`LaunchSpec.opening`); the rest, nobody says.
          tade: start && !items.some((one) => one.kind === 'you'),
          text: of(one.text),
          images: one.images ?? [],
          // An older Tade says none.
          pictures: one.pictures ?? [],
        })
        break
      case 'thought':
        // Never a row, as in its lane: `thoughtNow` (`agent-head.js`) says it.
        break
      case 'reply': {
        const named = one.message === null ? null : `${one.kind} ${one.message}`
        const was = named === null ? undefined : messages.get(named)
        if (was !== undefined) {
          // A whole message takes the place of the pieces of it.
          was.text = one.part === null ? of(one.text) : joined(was.text, one)
          break
        }
        // It speaks again only once its steps were answered, or never will be.
        over()
        const item = add({ key: `e${n}`, kind: one.kind, at, n, text: of(one.text) })
        if (named !== null) messages.set(named, item)
        break
      }
      case 'call': {
        const call = {
          n,
          at,
          id: one.call,
          tool: one.tool,
          brief: one.brief ?? '',
          // Its lane's words for it (`work.ts`); none from an older Tade.
          words: one.words ?? null,
          input: of(one.input),
          result: null,
          progress: null,
          outcome: 'running',
        }
        if (one.call !== null) calls.set(one.call, call)
        open.push(call)
        if (one.call !== null && helps.has(one.call)) {
          const helper = { key: `h${n}`, kind: 'helper', at, n, call, state: 'working' }
          helpers.set(one.call, add(helper))
        } else step(call)
        break
      }
      case 'result': {
        const call = calls.get(one.call)
        if (call === undefined) {
          // Its step is further back than what is here.
          step({
            n,
            at,
            id: one.call,
            tool: null,
            brief: '',
            words: null,
            input: null,
            progress: null,
            result: of(one.text),
            outcome: went(one),
          })
          break
        }
        call.result = of(one.text)
        call.outcome = went(one)
        // When it answered: what its duration is read from (`times.js`).
        call.done = at
        break
      }
      case 'progress': {
        const call = one.call === null ? undefined : calls.get(one.call)
        if (call === undefined) add({ key: `e${n}`, kind: 'line', at, n, text: of(one.text) })
        else call.progress = { ...one, text: of(one.text) }
        break
      }
      case 'helper': {
        const named = one.call ?? one.thread ?? `e${n}`
        const was = helpers.get(named) ?? helpers.get(one.thread)
        const item = was ?? add({ key: `h${n}`, kind: 'helper', at, n, call: null })
        item.state = one.state
        item.thread = one.thread ?? item.thread ?? null
        item.name = one.name ?? item.name ?? null
        if (one.about !== null) item.about = of(one.about)
        if (one.text !== null) item.text = of(one.text)
        helpers.set(named, item)
        if (one.thread !== null) helpers.set(one.thread, item)
        break
      }
      case 'todo':
        if (one.whole) todo.clear()
        for (const [place, item] of one.items.entries()) {
          const id = item.id ?? `${n} ${place}`
          const was = todo.get(id)
          todo.set(id, {
            id,
            text: item.text === null ? (was?.text ?? null) : of(item.text),
            state: item.state ?? was?.state ?? null,
          })
        }
        break
      case 'question':
        questions.set(
          one.call,
          add({
            key: `e${n}`,
            kind: 'question',
            call: one.call,
            at,
            n,
            asks: one.asks,
            plan: of(one.plan),
            answered: null,
          }),
        )
        break
      case 'answered': {
        const item = questions.get(one.call)
        if (item !== undefined) item.answered = one
        else if (one.text.words !== '' || one.answers.length > 0)
          add({ key: `e${n}`, kind: 'answer', at, n, answered: one })
        break
      }
      case 'turn':
        if (one.state === 'started') {
          began = { at, from: items.length }
          break
        }
        over()
        if (one.state === 'failed')
          add({
            key: `e${n}`,
            kind: 'problem',
            at,
            n,
            lead: 'Its turn failed.',
            text: of(one.text),
          })
        else if (one.state === 'stopped')
          add({
            key: `e${n}`,
            kind: 'line',
            at,
            n,
            lead: 'Its turn was stopped.',
            text: of(one.text),
          })
        // How long it took, under its last line: only a turn whose start is here, and only one
        // that finished or failed — a stopped one did not take that long, it was stopped.
        if (began !== null && one.state !== 'stopped' && items.length > began.from) {
          const ms = Date.parse(at ?? '') - Date.parse(began.at ?? '')
          if (Number.isFinite(ms) && ms >= 0) items[items.length - 1].turn = ms
        }
        began = null
        break
      case 'note':
        add({
          key: `e${n}`,
          kind: one.about === 'trouble' ? 'problem' : 'line',
          at,
          n,
          text: of(one.text),
        })
        break
    }
  }
  if (!working) over()
  for (const item of items) {
    if (item.kind !== 'helper') continue
    const thread = threads.find(
      (one) => one.id === item.thread || (item.call && one.call === item.call.id),
    )
    if (thread !== undefined) item.thread = thread.id
    item.name = item.name ?? thread?.name ?? null
    // Its call answered, or its agent stopped: it is not working whatever was last said of it.
    if (item.state === 'working' && item.call !== null && item.call.outcome !== 'running')
      item.state = HELPER_OF[item.call.outcome]
    else if (item.state === 'working' && !working && item.call === null) item.state = 'unknown'
  }
  stamped(items)
  for (const one of waiting) items.push({ key: `w${one.key}`, kind: 'waiting', waiting: one })
  dated(items)
  // A question is open while nothing came after it but its helpers.
  const end = items.findLast((one) => one.kind !== 'helper' && one.kind !== 'waiting')
  const ends = end?.kind === 'question' && end.answered === null ? end : null
  return {
    items,
    todo: [...todo.values()],
    asked: working ? ends : null,
    ends: end && (ends?.call ?? ''),
  }
}

const HELPER_OF = { ok: 'done', failed: 'failed', unknown: 'unknown', none: 'stopped' }

/** Words that follow what came before of one message, or go over it from a place. */
function joined(was, one) {
  const from = one.part?.from ?? was.words.length
  return {
    ...was,
    words: was.words.slice(0, from) + one.text.words,
    more: one.text.more,
  }
}

/** Who speaks in an item, as far as where a stretch begins is concerned. */
const VOICES = { you: 'you', waiting: 'you', reply: 'agent', calls: 'agent', helper: 'agent' }

/** A time over the first item of each stretch (`times.js`): the rest carry theirs on a hover. */
function stamped(items) {
  const timed = items.filter((item) => item.at !== null && item.at !== undefined)
  const starts = stretchStarts(
    timed,
    (item) => VOICES[item.kind] ?? 'tade',
    (item) => item.kind === 'you',
  )
  timed.forEach((item, at) => {
    item.stamp = starts.has(at)
  })
}

/** A day is said once, over the first thing of it. */
function dated(items) {
  let day = null
  for (const item of items) {
    if (item.at === null || item.at === undefined) continue
    const now = dayOf(item.at)
    item.day = now === day ? null : now
    day = now
  }
}

/** A to-do list in a line: how far, and what is being done. */
export function todoSaid(todo) {
  const counts = todo.filter((one) => one.state !== 'dropped')
  const done = counts.filter((one) => one.state === 'done').length
  const doing = counts.find((one) => one.state === 'doing')
  const now = doing?.text?.words ?? ''
  // Never a piece of it: a long one is whole in the list.
  const words = now.length > 120 ? '' : now
  return `To do: ${done} of ${counts.length} done${words === '' ? '' : `. Now: ${words}`}`
}

/** A short text whole, or as much as came of it with how much is not here. */
export function textSaid(text) {
  if (text === null || text === undefined) return ''
  if (text.more === 0) return text.words
  return `${text.words} (and ${text.more.toLocaleString('en-US')} more characters)`
}

/** A helper in words: what it is called, or what it is for. */
export function helperSaid(item) {
  return item.name ?? item.about?.words ?? item.call?.brief ?? 'A helper'
}

/** What a helper has come to. Unknown is its own word, and never done. */
export const HELPERS = {
  working: { word: 'Working', mark: 'work' },
  done: { word: 'Done', mark: 'done' },
  failed: { word: 'Failed', mark: 'fail' },
  stopped: { word: 'Stopped', mark: 'off' },
  unknown: { word: 'Cannot tell', mark: 'off' },
}

/** What its harness does not say, each as a whole sentence. */
export function cannotSaid(can) {
  const said = Object.values(can ?? {}).filter((why) => typeof why === 'string' && why !== '')
  return [...new Set(said)].map((why) => (/[.!?]$/.test(why) ? why : `${why}.`))
}

/** A conversation as `/api/agent` has it, as events: for a harness that gives none of its own. */
export function eventsOf(turns) {
  const out = []
  for (const [at, turn] of turns.entries()) {
    const n = at * 2
    const text = { words: turn.text?.words ?? '', more: 0, text: 0 }
    const base = { n, at: turn.at ?? null }
    if (turn.kind === 'sent') out.push({ ...base, kind: 'sent', text, images: [] })
    else if (turn.kind === 'tool') {
      out.push({
        ...base,
        kind: 'call',
        call: turn.id,
        tool: turn.tool,
        brief: turn.call?.brief ?? '',
        input: { words: turn.call?.input?.words ?? '', more: 0, text: 0 },
      })
      const ok = { ok: true, failed: false, unknown: null }[turn.outcome]
      if (ok !== undefined)
        out.push({
          ...base,
          n: n + 1,
          kind: 'result',
          call: turn.id,
          ok,
          text: { words: turn.call?.answer?.words ?? '', more: 0, text: 1 },
        })
    } else out.push({ ...base, kind: 'reply', message: null, text, part: null })
  }
  return out
}
