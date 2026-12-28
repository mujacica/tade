import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { EventInput } from '@tade/core/event-input'
import type { TadeEvent } from '@tade/core/events'
import { taskDir } from '@tade/core/home'
import type { ConversationId } from '@tade/protocol/frames'
import { ThreadWords } from '@tade/workbench/thread-words'
import { afterEach, describe, expect, it } from 'vitest'
import {
  Conversations,
  canonicalConversation,
  conversationFile,
  conversationOf,
  NOT_KEPT_HERE,
  partsOf,
} from '../src/conversations.ts'
import { readingOf } from '../src/link.ts'

// A Tade Server keeps the same thread model as a laptop (THREADS.md §3.6, §8
// row 3.3): a thread's key is its subject on every surface. A task's thread
// is `thread:<task>` as a Server has always said it, and `thread:task:<task>`
// is the same conversation; every other key is the person's own Tade's, which
// writes it as a laptop's window does (`ThreadWords`), and the server reads it
// for that person alone.

const homes: string[] = []
afterEach(() => {
  for (const home of homes.splice(0)) rmSync(home, { recursive: true, force: true })
})

function journal() {
  const home = mkdtempSync(join(tmpdir(), 'tade-keyed-'))
  homes.push(home)
  const lines: TadeEvent[] = []
  const listeners = new Set<(event: TadeEvent) => void>()
  const append = async (input: EventInput): Promise<TadeEvent> => {
    const event = {
      seq: lines.length + 1,
      ts: new Date(Date.UTC(2026, 11, 28, 9, 0, lines.length)).toISOString(),
      urgency: 'routine',
      lane: null,
      run: null,
      actor: null,
      for: null,
      ...input,
    } as TadeEvent
    lines.push(event)
    for (const listener of listeners) listener(event)
    return event
  }
  const subscribe = (fn: (event: TadeEvent) => void) => {
    listeners.add(fn)
    return () => listeners.delete(fn)
  }
  return { home, lines, append, subscribe }
}

describe('a conversation by its thread key, on a Tade Server', () => {
  it('reads a task’s thread by either spelling as the one conversation it has always been', () => {
    expect(partsOf('thread:pay/refunds' as ConversationId)).toEqual({
      kind: 'thread',
      task: 'pay/refunds',
    })
    expect(partsOf('thread:task:pay/refunds' as ConversationId)).toEqual({
      kind: 'thread',
      task: 'pay/refunds',
    })
    expect(canonicalConversation('thread:task:pay/refunds' as ConversationId)).toBe(
      'thread:pay/refunds',
    )
    expect(partsOf('thread:topic:k7f2' as ConversationId)).toEqual({
      kind: 'keyed',
      key: 'topic:k7f2',
    })
    expect(partsOf('thread:general:here' as ConversationId)).toEqual({
      kind: 'keyed',
      key: 'general:here',
    })
  })

  it('finds a keyed thread’s words where its person’s Tade writes them, and a task’s where they were', async () => {
    const { home, append, lines } = journal()
    expect(conversationFile(home, 'thread:task:pay/refunds' as ConversationId)).toBe(
      join(taskDir(home, 'pay/refunds'), 'thread.jsonl'),
    )
    // The person's Tade on the server writes into the server's home (`ThreadWords`).
    const words = new ThreadWords(home, (input) => append({ ...input, for: 'u_1' }))
    const said = await words.say('topic:k7f2', 'what goes in it?', {
      key: 'k1',
      surface: 'device',
    })
    if (typeof said === 'string') throw new Error(said)
    const file = conversationFile(home, 'thread:topic:k7f2' as ConversationId)
    expect(readFileSync(file, 'utf8')).toContain('what goes in it?')
    const back = await words.reply('topic:k7f2', 'Two things.', { author: 'tade', surface: 'tade' })

    // The server reads both lines as that thread's messages: the person's and Tade's.
    const conversations = new Conversations(home, append)
    const [first, second] = [
      await conversations.messageOf(lines[said.seq - 1] as TadeEvent),
      await conversations.messageOf(back),
    ]
    expect(first).toMatchObject({
      conversation: 'thread:topic:k7f2',
      role: 'person',
      author: 'u_1',
      text: 'what goes in it?',
    })
    expect(second).toMatchObject({
      conversation: 'thread:topic:k7f2',
      role: 'tade',
      text: 'Two things.',
    })
  })

  it('says nothing into a keyed thread itself: the person’s own Tade keeps it', async () => {
    const { home, append, lines } = journal()
    const conversations = new Conversations(home, append)
    const said = await conversations.say('thread:topic:k7f2' as ConversationId, 'hi', {
      user: 'u_1',
      surface: 'desk',
      key: 'k2',
    })
    expect(said).toBe(NOT_KEPT_HERE)
    await expect(
      conversations.reply('thread:topic:k7f2' as ConversationId, 'x', {
        author: 'system',
        for: 'u_1',
        surface: 'desk',
      }),
    ).rejects.toThrow(NOT_KEPT_HERE)
    expect(lines).toEqual([])
  })

  it('writes a say on a task’s thread by its key under the name a Server has always used', async () => {
    const { home, append, lines } = journal()
    const conversations = new Conversations(home, append)
    await conversations.say('thread:task:pay/refunds' as ConversationId, 'looks good', {
      user: 'u_1',
      surface: 'desk',
      key: 'k3',
    })
    expect(lines[0]?.detail.conversation).toBe('thread:pay/refunds')
    expect(lines[0]?.task).toBe('pay/refunds')
    expect(conversationOf(lines[0] as TadeEvent)).toBe('thread:pay/refunds')
  })

  it('streams a keyed thread to its person alone, and a task’s thread by either spelling', () => {
    const topic = readingOf(
      { kind: 'conversation', conversation: 'thread:topic:k7f2' as ConversationId },
      'u_2',
    )
    if (typeof topic === 'string') throw new Error(topic)
    expect(topic.where).toMatchObject({ for: 'u_2' })
    const theirs = line('said', { thread: 'topic:k7f2', text: 'mine' }, 'u_2')
    expect(topic.keep(theirs)).toBe(true)
    expect(topic.keep(line('said', { thread: 'topic:other', text: 'x' }, 'u_2'))).toBe(false)

    const all = readingOf({ kind: 'conversations' }, 'u_2')
    if (typeof all === 'string') throw new Error(all)
    expect(all.keep(theirs)).toBe(true)
    expect(all.keep(line('said', { thread: 'topic:k7f2', text: 'not yours' }, 'u_1'))).toBe(false)

    const task = readingOf(
      { kind: 'conversation', conversation: 'thread:task:pay/refunds' as ConversationId },
      'u_2',
    )
    if (typeof task === 'string') throw new Error(task)
    expect(
      task.keep(line('thread_message', { conversation: 'thread:pay/refunds', n: 1 }, 'u_2')),
    ).toBe(true)
  })
})

function line(type: string, detail: Record<string, unknown>, user: string): TadeEvent {
  return {
    seq: 1,
    ts: '2026-12-28T09:00:00Z',
    type,
    urgency: 'routine',
    task: null,
    lane: null,
    run: null,
    actor: null,
    for: user,
    detail,
  } as unknown as TadeEvent
}
