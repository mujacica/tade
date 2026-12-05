import { execFileSync } from 'node:child_process'
import { appendFileSync, chmodSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { realpath } from 'node:fs/promises'
import { join } from 'node:path'
import { until } from '@tade/drivers-core/conformance'
import type { WorkerSignal } from '@tade/harnesses-core'
import { appendixFor, historyIn, mergeConversations } from '@tade/harnesses-core'
import { afterEach, describe, expect, it } from 'vitest'
import { type FakeAnthropic, startFakeAnthropic } from '../../../../test/fixtures/fake-anthropic.ts'
import { tmp } from '../../../../test/fixtures/mkrepo.ts'
import { ClaudeAdapter } from '../src/adapter.ts'
import { CLAUDE_CONVERSATION, pointAgain, recordFor, takeInto } from '../src/conversation.ts'
import { historyLine, sessionIdFor, spentIn } from '../src/transcript.ts'
import { workLine } from '../src/work.ts'

// Claude Code's record read and written for one conversation on every
// machine, and — against the real `claude` here and a scripted model — the
// evidence that `--resume` comes back to the end of a merge and sends the
// model both sides of it. Its format is private, so that is pinned to the
// version that runs here; when Claude Code moves forward this is what says
// whether it still holds.

const TASK = 'tade/orchestrator-test'
const SESSION = sessionIdFor(TASK)

/** A line as Claude Code writes one: keys in its order, `cwd` after the message. */
function user(id: string, parent: string | null, text: string, at: string, cwd: string): string {
  return JSON.stringify({
    parentUuid: parent,
    isSidechain: false,
    type: 'user',
    message: { role: 'user', content: text },
    uuid: id,
    timestamp: at,
    userType: 'external',
    entrypoint: 'sdk-cli',
    cwd,
    sessionId: SESSION,
    version: '2.1.311',
  })
}

function reply(id: string, parent: string, text: string, at: string, cwd: string): string {
  return JSON.stringify({
    parentUuid: parent,
    isSidechain: false,
    message: {
      id: `msg_${id.slice(-8)}`,
      type: 'message',
      role: 'assistant',
      model: 'claude-fake',
      content: [{ type: 'text', text }],
      stop_reason: 'end_turn',
      usage: { input_tokens: 1, output_tokens: 1 },
    },
    type: 'assistant',
    uuid: id,
    timestamp: at,
    userType: 'external',
    cwd,
    sessionId: SESSION,
    version: '2.1.311',
  })
}

/**
 * One line of an assistant message, as Claude Code writes one per block (2.1.326
 * here): the request it answered (`requestRef`) and the block's place in that
 * answer (`apiBlockIndex`) beside it. Lines of one message id are sent as one
 * message, wherever in the record each is.
 */
function assistant(
  id: string,
  parent: string,
  message: string,
  part: object,
  cwd: string,
  block = 0,
): string {
  return JSON.stringify({
    parentUuid: parent,
    isSidechain: false,
    message: {
      id: message,
      type: 'message',
      role: 'assistant',
      model: 'claude-fake',
      content: [part],
      stop_reason: 'end_turn',
      usage: { input_tokens: 1, output_tokens: 1 },
    },
    requestId: `req_${message}`,
    type: 'assistant',
    uuid: id,
    timestamp: '2026-11-23T11:00:01.000Z',
    userType: 'external',
    cwd,
    sessionId: SESSION,
    version: '2.1.326',
    requestRef: `00000000-0000-4000-9000-${message.slice(-12).padStart(12, '0')}`,
    apiBlockIndex: block,
  })
}

/** A tool's answer, as the user line Claude Code writes it in. */
function toolAnswer(id: string, parent: string, call: string, cwd: string): string {
  return JSON.stringify({
    parentUuid: parent,
    isSidechain: false,
    type: 'user',
    message: {
      role: 'user',
      content: [{ tool_use_id: call, type: 'tool_result', content: 'done' }],
    },
    uuid: id,
    timestamp: '2026-11-23T11:00:01.000Z',
    userType: 'external',
    cwd,
    sessionId: SESSION,
    version: '2.1.311',
  })
}

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`

/** Both had the heron; then the Mac heard about a wren and the VPS about a kestrel. */
function branches(mac: string, vps: string) {
  const shared = (cwd: string) => [
    user(id(1), null, 'remember the word heron', '2026-11-23T10:00:00.000Z', cwd),
    reply(id(2), id(1), 'Noted: heron.', '2026-11-23T10:00:01.000Z', cwd),
  ]
  return {
    mac: [
      ...shared(mac),
      JSON.stringify({ type: 'last-prompt', lastPrompt: 'x', leafUuid: id(2), sessionId: SESSION }),
      user(id(3), id(2), 'and the word wren', '2026-11-23T11:00:00.000Z', mac),
      reply(id(4), id(3), 'Noted: wren.', '2026-11-23T11:00:01.000Z', mac),
    ],
    vps: [
      ...shared(vps),
      user(id(5), id(2), 'and the word kestrel', '2026-11-23T12:00:00.000Z', vps),
      reply(id(6), id(5), 'Noted: kestrel.', '2026-11-23T12:00:01.000Z', vps),
    ],
  }
}

const canonical = (lines: readonly string[]) =>
  lines.flatMap((line) => {
    const read = CLAUDE_CONVERSATION.read(line)
    return read.kind === 'entry' ? [read.text] : []
  })

describe("Claude Code's record, for one conversation on every machine", () => {
  it('reads entries and bookkeeping, and blanks only the working directory', () => {
    const line = user(id(1), null, 'hi', '2026-11-23T10:00:00.000Z', '/Users/me/tade')
    const read = CLAUDE_CONVERSATION.read(line)
    expect(read).toMatchObject({
      kind: 'entry',
      id: id(1),
      parent: null,
      message: true,
      opens: true,
    })
    if (read.kind !== 'entry') return
    expect(read.text).toBe(line.replace('"cwd":"/Users/me/tade"', '"cwd":""'))
    expect(CLAUDE_CONVERSATION.localised(read.text, { cwd: '/srv/tade' })).toBe(
      line.replace('/Users/me/tade', '/srv/tade'),
    )
    for (const kept of ['last-prompt', 'api-request', 'cost-state', 'mode', 'queue-operation']) {
      expect(CLAUDE_CONVERSATION.read(JSON.stringify({ type: kept, sessionId: SESSION }))).toEqual({
        kind: 'kept',
      })
    }
    // As Claude Code 2.1.325–2.1.331 write them: unknown, they kept the
    // orchestrator's conversation on a server from being one with the Mac's.
    for (const line of [
      { type: 'data-flow-incomplete', v: 1, sessionId: SESSION, codes: ['x'] },
      { type: 'data-flow-records', v: 1, sessionId: SESSION, records: [] },
      { type: 'derived-from', v: 1, sessionId: SESSION, sessions: [] },
      { type: 'session-owner', sessionId: SESSION, accountUuid: 'a', organizationUuid: 'o' },
    ]) {
      expect(CLAUDE_CONVERSATION.read(JSON.stringify(line)), line.type).toEqual({ kind: 'kept' })
    }
    // A type it has not been told of, with no uuid and nothing of the
    // conversation in it, is bookkeeping: as 2.1.337 writes its route, which
    // stopped every merge with "a line of type api-request-route with no uuid".
    for (const line of [
      { type: 'api-request-route', provider: 'anthropic', credential: 'login', sessionId: SESSION },
      { type: 'hologram', sessionId: SESSION, v: 2 },
    ]) {
      expect(CLAUDE_CONVERSATION.read(JSON.stringify(line)), line.type).toEqual({ kind: 'kept' })
    }
  })

  it('knows a tool answer is not words said to it, and a meta line is not a message', () => {
    const answer = JSON.stringify({
      parentUuid: id(1),
      isSidechain: false,
      type: 'user',
      message: {
        role: 'user',
        content: [{ type: 'tool_result', tool_use_id: 't', content: 'ok' }],
      },
      uuid: id(2),
      timestamp: 'x',
      cwd: '/a',
    })
    expect(CLAUDE_CONVERSATION.read(answer)).toMatchObject({ message: true, opens: false })
    const meta = JSON.stringify({
      parentUuid: null,
      type: 'user',
      isMeta: true,
      message: { content: 'c' },
      uuid: id(3),
    })
    expect(CLAUDE_CONVERSATION.read(meta)).toMatchObject({ message: false })
  })

  it('blanks the path of a large result kept beside the record, names the file, and writes it back for here', () => {
    const there = `/Users/me/.tade/accounts/personal/projects/-Users-me-tade/${SESSION}`
    const saved = `${there}/tool-results/bbo2wfp9h.txt`
    // As Claude Code 2.1.311 writes one: the path in what the model reads, and again in its own field.
    const line = JSON.stringify({
      parentUuid: id(1),
      isSidechain: false,
      type: 'user',
      message: {
        role: 'user',
        content: [
          {
            tool_use_id: 'toolu_016mvt7MNzf1uqJebhD5GDJf',
            type: 'tool_result',
            content: `<persisted-output>\nOutput too large (34.9KB). Full output saved to: ${saved}\n\nPreview (first 2KB):\n x\n</persisted-output>`,
            is_error: false,
          },
        ],
      },
      uuid: id(2),
      timestamp: '2026-11-23T10:00:00.000Z',
      toolUseResult: { stdout: 'x', persistedOutputPath: saved, persistedOutputSize: 35_712 },
      cwd: '/Users/me/tade',
      sessionId: SESSION,
    })
    const read = CLAUDE_CONVERSATION.read(line)
    if (read.kind !== 'entry') throw new Error('not read as an entry')
    expect(read.beside).toEqual([
      { name: 'tool-results/bbo2wfp9h.txt', path: saved },
      { name: 'tool-results/bbo2wfp9h.txt', path: saved },
    ])
    expect(read.text).not.toContain('/Users/me')
    expect(read.text.match(/<tade:beside>\/tool-results\/bbo2wfp9h\.txt/g)).toHaveLength(2)
    // A copy's line names the file and says nowhere it is, and reads back to itself.
    const again = CLAUDE_CONVERSATION.read(read.text)
    expect(again).toMatchObject({ text: read.text })
    expect(again.kind === 'entry' && again.beside).toEqual([
      { name: 'tool-results/bbo2wfp9h.txt', path: null },
      { name: 'tool-results/bbo2wfp9h.txt', path: null },
    ])
    // Written for another machine: its own folder, and the same canonical line read back.
    const record = `/root/.claude/projects/-srv-tade/${SESSION}.jsonl`
    const beside = CLAUDE_CONVERSATION.besideOf?.(record)
    expect(beside).toBe(`/root/.claude/projects/-srv-tade/${SESSION}`)
    const here = CLAUDE_CONVERSATION.localised(read.text, { cwd: '/srv/tade', beside })
    expect(here).toBe(
      line
        .replaceAll(there, beside as string)
        .replace('"cwd":"/Users/me/tade"', '"cwd":"/srv/tade"'),
    )
    expect(CLAUDE_CONVERSATION.read(here)).toMatchObject({ text: read.text })
    // A path it cannot place is left as it was, and names nothing.
    const home = line.replaceAll(saved, `~/.claude/projects/-x/${SESSION}/tool-results/b.txt`)
    const unplaced = CLAUDE_CONVERSATION.read(home)
    expect(unplaced.kind === 'entry' && unplaced.beside).toBeUndefined()
    expect(unplaced).toMatchObject({ text: home.replace('"cwd":"/Users/me/tade"', '"cwd":""') })
  })

  it('does not guess at a shape it does not know', () => {
    // No uuid, but something of the conversation in it: not bookkeeping.
    for (const key of [
      'parentUuid',
      'leafUuid',
      'message',
      'content',
      'toolUseResult',
      'isSidechain',
    ]) {
      expect(
        CLAUDE_CONVERSATION.read(JSON.stringify({ type: 'hologram', sessionId: 's', [key]: null })),
        key,
      ).toEqual({ kind: 'unknown', why: 'a line of type hologram with no uuid' })
    }
    expect(
      CLAUDE_CONVERSATION.read(JSON.stringify({ type: 'dream', uuid: 'u', parentUuid: null })),
    ).toEqual({
      kind: 'unknown',
      why: 'an entry of type dream',
    })
    // Not what writing it back gives: a copy would not be byte for byte.
    expect(CLAUDE_CONVERSATION.read('{"type": "user", "uuid": "u"}')).toMatchObject({
      kind: 'unknown',
    })
  })

  it('merges two machines to the same lines, whatever each calls its folder', () => {
    const { mac, vps } = branches('/Users/me/tade', '/srv/tade')
    const one = mergeConversations(
      CLAUDE_CONVERSATION,
      { name: 'mac', lines: mac },
      { name: 'vps', lines: vps },
    )
    const other = mergeConversations(
      CLAUDE_CONVERSATION,
      { name: 'vps', lines: vps },
      { name: 'mac', lines: mac },
    )
    if (!one.ok || !other.ok) throw new Error('expected a merge')
    expect(one.lines).toEqual(other.lines)
    expect(one.fork).toMatchObject({ trunk: 'mac', other: 'vps', copied: 1, left: 0 })
    // Ids derived from the originals, shaped like its own.
    expect(one.fork?.leaf).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    )
  })

  it('gives a copied message an id of its own, one for all its lines, and changes nothing else', () => {
    const said = JSON.parse(reply(id(6), id(5), 'plover', '2026-11-23T12:00:01.000Z', ''))
    const line = JSON.stringify(said)
    const to = { id: id(9), parent: id(8), merge: id(7) }
    const copy = JSON.parse(CLAUDE_CONVERSATION.copied(line, to))
    expect(copy).toEqual({
      ...said,
      uuid: id(9),
      parentUuid: id(8),
      message: { ...said.message, id: expect.stringMatching(/^msg_tade_[0-9a-f]{24}$/) },
    })
    const block = JSON.parse(CLAUDE_CONVERSATION.copied(line, { ...to, id: id(10) }))
    expect(block.message.id).toBe(copy.message.id)
    const elsewhere = JSON.parse(CLAUDE_CONVERSATION.copied(line, { ...to, merge: id(11) }))
    expect(elsewhere.message.id).not.toBe(copy.message.id)
  })

  it('gives an older Tade’s copy an id of its own here, and reads it back as that machine wrote it', () => {
    const copied = (n: number) => `00000000-0000-5000-8000-${String(n).padStart(12, '0')}`
    const block = (uuid: string, part: object, n: number) => {
      const line = assistant(uuid, id(1), 'msg_original', part, '', n)
      return { line, canonical: canonical([line])[0] as string }
    }
    const here = { cwd: '/srv/tade' }
    // Two lines of one message, copied the way a Tade before 1f3729a4 copied them.
    const thought = block(copied(1), { type: 'thinking', thinking: '', signature: 'c2ln' }, 0)
    const said = block(copied(2), { type: 'text', text: 'Noted.' }, 1)
    const taken = [thought, said].map((one) =>
      JSON.parse(CLAUDE_CONVERSATION.localised(one.canonical, here)),
    )
    expect(taken.map((one) => one.message.id)).toEqual([
      'msg_tade_was_msg_original',
      'msg_tade_was_msg_original',
    ])
    // Nothing else moved, and what is read back is that machine's line, byte for byte.
    expect(taken[1]).toEqual({
      ...JSON.parse(said.line),
      cwd: '/srv/tade',
      message: { ...JSON.parse(said.line).message, id: 'msg_tade_was_msg_original' },
    })
    expect(canonical([JSON.stringify(taken[1])])).toEqual([said.canonical])
    // The original, and a copy made since, keep the ids they have.
    const original = block(id(5), { type: 'text', text: 'Noted.' }, 1)
    const since = JSON.parse(
      CLAUDE_CONVERSATION.copied(original.canonical, {
        id: copied(3),
        parent: id(1),
        merge: copied(4),
      }),
    )
    for (const one of [original.canonical, JSON.stringify(since)]) {
      const was = JSON.parse(one).message.id
      expect(JSON.parse(CLAUDE_CONVERSATION.localised(one, here)).message.id).toBe(was)
    }
  })

  it('draws each line of a joined conversation once, and counts each answer once', async () => {
    const { mac, vps } = branches('/Users/me/tade', '/srv/tade')
    const merged = mergeConversations(
      CLAUDE_CONVERSATION,
      { name: 'mac', lines: mac },
      { name: 'vps', lines: vps },
    )
    if (!merged.ok || !merged.fork) throw new Error('expected a fork')
    const record = join(tmp('tade-claude-joined-'), 'record.jsonl')
    writeFileSync(record, `${merged.lines.join('\n')}\n`)
    const page = await historyIn(record, { limit: 100 }, (line) => historyLine(line))
    const said = page.items.flatMap((one) => ('text' in one ? [one.text] : []))
    expect(new Set(said).size).toBe(said.length)
    expect(said.join('\n')).toContain('kestrel')
    const work = merged.lines.flatMap((line) => workLine(line) ?? [])
    const replies = work.flatMap((one) => (one.kind === 'reply' ? [one.text] : []))
    expect(new Set(replies).size).toBe(replies.length)
    const originals = new Set([...canonical(mac), ...canonical(vps)])
    expect(spentIn(merged.lines.join('\n'))).toEqual(spentIn([...originals].join('\n')))
  })

  it('copies nothing twice when it is joined again', () => {
    const { mac, vps } = branches('/Users/me/tade', '/srv/tade')
    const one = mergeConversations(
      CLAUDE_CONVERSATION,
      { name: 'mac', lines: mac },
      { name: 'vps', lines: vps },
    )
    if (!one.ok || !one.fork) throw new Error('expected a fork')
    const joined = { name: 'mac', lines: one.lines }
    const same = mergeConversations(CLAUDE_CONVERSATION, joined, { name: 'vps', lines: vps })
    expect(same).toEqual({ ok: true, fork: null, lines: canonical(one.lines) })
    // The vps went on from its own end before it had the join.
    const tip = JSON.parse(canonical(vps).at(-1) ?? '{}').uuid as string
    const more = [
      user(id(21), tip, 'and the word plover', '2026-11-23T13:00:00.000Z', ''),
      reply(id(22), id(21), 'Noted: plover.', '2026-11-23T13:00:01.000Z', ''),
    ]
    const two = mergeConversations(CLAUDE_CONVERSATION, joined, {
      name: 'vps',
      lines: [...vps, ...more],
    })
    if (!two.ok || !two.fork) throw new Error('expected a fork')
    const path = onPath(two.lines, two.fork.leaf)
    for (const word of ['wren', 'kestrel', 'and the word plover', 'Noted: plover.']) {
      const first = canonical([...mac, ...vps, ...more]).find((line) => line.includes(word))
      const content = JSON.stringify(JSON.parse(first ?? '{}').message?.content)
      expect([
        word,
        path.filter((one) => JSON.stringify(one.message.content) === content).length,
      ]).toEqual([word, 1])
    }
  })

  // Which of two ends a record goes on from, over histories no two alike: turns in
  // step, turns apart and joined, and a turn too long for a join to copy any of.
  it.each(Array.from({ length: 60 }, (_, seed) => seed))(
    'goes on from what the other machine said, joined or in step (history %i)',
    async (seed) => {
      let state = seed + 1
      const roll = (): number => {
        state = (state * 48_271) % 2_147_483_647
        return state / 2_147_483_647
      }
      const accounts = [tmp('tade-claude-a-'), tmp('tade-claude-b-')]
      const cwd = await realpath(tmp('tade-claude-hist-work-'))
      const split: string[] = []
      const held: string[][] = [[], []]
      const tips: (string | null)[] = [null, null]
      let n = 0
      const says = async (side: number, size: number): Promise<void> => {
        const [q, a] = [id(100 + n), id(101 + n)]
        n += 2
        const at = (ms: number) => new Date(1_796_000_000_000 + n * 1_000 + ms).toISOString()
        const lines = [
          user(q, tips[side] ?? null, `q${n} ${'x'.repeat(size)}`, at(0), ''),
          reply(a, q, `a${n}`, at(1), ''),
        ]
        await takeInto(TASK, cwd, accounts[side] as string, lines, a, () => split.push(`own ${n}`))
        held[side]?.push(...lines)
        tips[side] = a
      }
      const gives = async (to: number, lines: string[], leaf: string): Promise<void> => {
        const have = new Set((held[to] ?? []).map((line) => JSON.parse(line).uuid))
        const fresh = lines.filter((line) => !have.has(JSON.parse(line).uuid))
        const said = () => split.push(`taken ${n} by ${to}`)
        await takeInto(TASK, cwd, accounts[to] as string, fresh, leaf, said)
        held[to]?.push(...fresh)
        tips[to] = leaf
      }
      for (let round = 0; round < 6; round++) {
        const first = roll() < 0.5 ? 0 : 1
        if (round > 0 && roll() < 0.5) {
          await says(first, 10)
          // The later of the two is the one copied: too long for it, now and then.
          await says(1 - first, roll() < 0.4 ? 300 * 1024 : 10)
          if (roll() < 0.5) await says(1 - first, 10)
          const joined = mergeConversations(
            CLAUDE_CONVERSATION,
            { name: 'mac', lines: held[0] ?? [] },
            { name: 'vps', lines: held[1] ?? [] },
          )
          if (!joined.ok || !joined.fork) throw new Error('expected a fork')
          await gives(0, joined.lines, joined.fork.leaf)
          await gives(1, joined.lines, joined.fork.leaf)
        } else {
          await says(first, 10)
          await gives(1 - first, held[first] ?? [], tips[first] ?? '')
        }
      }
      expect(split).toEqual([])
    },
    60_000,
  )

  it('stays on its own side of a split, writes down all of the other, and goes on once joined', async () => {
    const account = tmp('tade-claude-split-')
    const cwd = await realpath(tmp('tade-claude-split-work-'))
    const { mac, vps } = branches(cwd, '/srv/tade')
    const record = await recordFor(TASK, cwd, account)
    const tipOf = (lines: readonly string[]) => JSON.parse(lines.at(-1) ?? '{}').uuid as string
    const [macTip, vpsTip] = [tipOf(canonical(mac)), tipOf(canonical(vps))]
    // Both hold all of both, and the mac is on its own.
    const common = new Set(canonical(mac))
    const theirs = canonical(vps).filter((line) => !common.has(line))
    await takeInto(TASK, cwd, account, [...theirs, ...canonical(mac)], macTip)
    let said = 0
    const next = [
      user(id(51), vpsTip, 'said on the vps since', '2026-11-23T14:00:00.000Z', ''),
      reply(id(52), id(51), 'Done there.', '2026-11-23T14:00:01.000Z', ''),
    ]
    await takeInto(TASK, cwd, account, next, id(52), () => said++)
    const lines = () => readFileSync(record, 'utf8').trim().split('\n')
    expect(said).toBe(1)
    expect(JSON.parse(lines().at(-1) ?? '{}')).toMatchObject({ leafUuid: macTip })
    expect(lines().join('\n')).toContain('Done there.')
    // A join that keeps the other side's end and copies this one's onto it.
    const merge = CLAUDE_CONVERSATION.idFor('a join')
    const copies: string[] = []
    let parent = merge
    for (const line of canonical(mac).filter((one) => !canonical(vps).includes(one))) {
      const to = CLAUDE_CONVERSATION.idFor(`copy2:${merge}:${JSON.parse(line).uuid}`)
      copies.push(CLAUDE_CONVERSATION.copied(line, { id: to, parent, merge }))
      parent = to
    }
    const text = '[Tade] joined'
    const at = '2026-11-23T14:00:02.000Z'
    const marker = CLAUDE_CONVERSATION.marker({
      id: merge,
      parent: id(52),
      text,
      at,
      like: next[0] as string,
    })
    await takeInto(TASK, cwd, account, [marker, ...copies], parent, () => said++)
    expect(said).toBe(1)
    expect(JSON.parse(lines().at(-1) ?? '{}')).toMatchObject({ leafUuid: parent })
  })

  // So much of the record's end is read for where its two ends part (`PARTED_WITHIN`).
  // Nearer than that a join is seen for what it is; past it, nobody can tell.
  // The first is the limit itself; the others a smaller one, for files a test can write.
  it.each([
    { mb: 100, within: undefined, stays: false },
    { mb: 6, within: 8, stays: false },
    { mb: 10, within: 8, stays: true },
  ])('is joined where the split is $mb MB back (limit $within), or stays: $stays', async (one) => {
    const within = one.within && one.within * 1024 * 1024
    const account = tmp('tade-claude-far-')
    const cwd = await realpath(tmp('tade-claude-far-work-'))
    const { mac, vps } = branches(cwd, '/srv/tade')
    const record = await recordFor(TASK, cwd, account)
    await takeInto(TASK, cwd, account, [...canonical(vps), ...canonical(mac).slice(2)], id(4))
    // This side goes on, a megabyte a line.
    let tip = id(4)
    for (let n = 0; n < one.mb; n++) {
      const line = user(id(1000 + n), tip, 'x'.repeat(1024 * 1024), '2026-11-23T13:00:00.000Z', cwd)
      appendFileSync(record, `${line}\n`)
      tip = id(1000 + n)
    }
    const { pointer, idFor, marker, copied } = CLAUDE_CONVERSATION
    const like = canonical(mac)[0] as string
    appendFileSync(record, `${pointer(tip, 'as it ended', like)}\n`)
    const merge = idFor('a join')
    const first = canonical(mac)[2] as string
    const to = idFor(`copy2:${merge}:${id(3)}`)
    const at = '2026-11-23T14:00:02.000Z'
    const joined = [
      marker({ id: merge, parent: id(6), text: '[Tade] joined', at, like }),
      copied(first, { id: to, parent: merge, merge }),
    ]
    let said = 0
    const before = statSync(record).size
    await takeInto(TASK, cwd, account, joined, to, () => said++, within)
    const added = readFileSync(record).subarray(before).toString('utf8').trim().split('\n')
    expect(said).toBe(one.stays ? 1 : 0)
    // What came is written down either way; only where it goes on from differs.
    expect(added.join('\n')).toContain(to)
    expect(JSON.parse(added.at(-1) ?? '{}')).toMatchObject({ leafUuid: one.stays ? tip : to })
  })

  // Claude Code's own notes alone, past what is read for a split: where this
  // side was is still found, and the other half's turn is not gone on from.
  it.each([
    { said: 'on the other half', parent: id(6), stays: true },
    { said: 'on this one', parent: id(4), stays: false },
  ])('knows where it was past 70 MB of notes, for a turn $said', async ({ parent, stays }) => {
    const account = tmp('tade-claude-notes-')
    const cwd = await realpath(tmp('tade-claude-notes-work-'))
    const { mac, vps } = branches(cwd, '/srv/tade')
    const record = await recordFor(TASK, cwd, account)
    await takeInto(TASK, cwd, account, [...canonical(vps), ...canonical(mac).slice(2)], id(4))
    for (let n = 0; n < 70; n++) {
      const kept = { type: 'mode', mode: 'x'.repeat(1024 * 1024), sessionId: SESSION }
      appendFileSync(record, `${JSON.stringify(kept)}\n`)
    }
    const next = [
      user(id(51), parent, 'said since', '2026-11-23T14:00:00.000Z', ''),
      reply(id(52), id(51), 'Done.', '2026-11-23T14:00:01.000Z', ''),
    ]
    let said = 0
    const before = statSync(record).size
    await takeInto(TASK, cwd, account, next, id(52), () => said++, 64 * 1024 * 1024)
    const added = readFileSync(record).subarray(before).toString('utf8').trim().split('\n')
    expect(added.join('\n')).toContain('Done.')
    expect(JSON.parse(added.at(-1) ?? '{}')).toMatchObject({ leafUuid: stays ? id(4) : id(52) })
    expect(said).toBe(stays ? 1 : 0)
  })

  // Past 8 MB of it, it stopped looking and said nothing.
  it.each([
    { mb: 7, since: false, again: true },
    { mb: 9, since: false, again: true },
    { mb: 70, since: false, again: true },
    // A turn since the take came after it, and stands.
    { mb: 70, since: true, again: false },
  ])(
    'points at the take again past $mb MB of bookkeeping, a turn since $since: $again',
    async ({ mb, since, again }) => {
      const account = tmp('tade-claude-point-')
      const cwd = await realpath(tmp('tade-claude-point-work-'))
      const record = await recordFor(TASK, cwd, account)
      await takeInto(TASK, cwd, account, canonical(branches(cwd, '/srv/tade').vps), id(6))
      if (since)
        appendFileSync(record, `${user(id(7), id(6), 'more', '2026-11-23T14:00:00.000Z', cwd)}\n`)
      for (let n = 0; n < mb; n++) {
        const kept = { type: 'mode', mode: 'x'.repeat(1024 * 1024), sessionId: SESSION }
        appendFileSync(record, `${JSON.stringify(kept)}\n`)
      }
      const own = { type: 'last-prompt', lastPrompt: 'hi', leafUuid: id(2), sessionId: SESSION }
      appendFileSync(record, `${JSON.stringify(own)}\n`)
      const before = readFileSync(record)
      await pointAgain(record)
      const after = readFileSync(record)
      expect(after.subarray(0, before.length).equals(before)).toBe(true)
      const added = after.subarray(before.length).toString('utf8').trim()
      if (again) expect(JSON.parse(added)).toMatchObject({ type: 'last-prompt', leafUuid: id(6) })
      else expect(added).toBe('')
    },
  )

  // Nobody is kept from reading a file as root.
  it.skipIf(process.getuid?.() === 0)('takes nothing into a record it cannot read', async () => {
    const account = tmp('tade-claude-unread-')
    const cwd = await realpath(tmp('tade-claude-unread-work-'))
    const { mac } = branches(cwd, '/srv/tade')
    const record = await recordFor(TASK, cwd, account)
    await takeInto(TASK, cwd, account, canonical(mac), id(4))
    const before = readFileSync(record)
    const next = [user(id(7), id(4), 'more', '2026-11-23T14:00:00.000Z', '')]
    // Written to it could be: only the reading fails.
    chmodSync(record, 0o200)
    let said = 0
    await expect(takeInto(TASK, cwd, account, next, id(7), () => said++)).rejects.toThrow('EACCES')
    chmodSync(record, 0o600)
    expect(said).toBe(0)
    expect(readFileSync(record).equals(before)).toBe(true)
  })

  describe.runIf(installed())('against the claude here', () => {
    let model: FakeAnthropic | null = null
    let adapter: ClaudeAdapter | null = null
    afterEach(async () => {
      await adapter?.shutdown()
      await model?.close()
    })

    it('comes back to the end of a merge, sends the model both sides, and reads a take again on reload', async () => {
      model = await startFakeAnthropic({ finalText: 'heron, wren and kestrel' })
      const account = tmp('tade-claude-merge-')
      writeFileSync(`${account}/settings.json`, JSON.stringify({ apiKeyHelper: 'echo sk-fake' }))
      writeFileSync(`${account}/.claude.json`, JSON.stringify({ hasCompletedOnboarding: true }))
      const cwd = await realpath(tmp('tade-claude-merge-work-'))
      const one = new ClaudeAdapter({ runDir: tmp('tcc-merge-'), configDir: account })
      adapter = one
      const replica = one.conversation

      // The Mac's own record, then what the merge appends to it.
      const { mac, vps } = branches(cwd, '/srv/tade')
      await replica.take(TASK, cwd, canonical(mac), null)
      const record = await replica.recordFor(TASK, cwd)
      const merged = mergeConversations(
        CLAUDE_CONVERSATION,
        { name: 'mac', lines: canonical(mac) },
        { name: 'vps', lines: canonical(vps) },
      )
      if (!merged.ok || !merged.fork) throw new Error('expected a fork')
      const appendix = appendixFor(CLAUDE_CONVERSATION, canonical(mac), merged.lines)
      await replica.take(TASK, cwd, appendix, merged.fork.leaf)
      // Its bookkeeping stayed where it was, the conversation is the merge, and it ends on a pointer.
      const written = readFileSync(record, 'utf8').trim().split('\n')
      expect(canonical(written)).toEqual(canonical([...canonical(mac), ...appendix]))
      expect(JSON.parse(written.at(-1) ?? '{}')).toMatchObject({
        type: 'last-prompt',
        leafUuid: merged.fork.leaf,
      })

      const signals: WorkerSignal[] = []
      const run = 'tade/orchestrator-test/run'
      one.onSignal(run, (signal) => signals.push(signal))
      const env = { ANTHROPIC_BASE_URL: model.url, CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1' }
      await one.start({ run, task: TASK, cwd, prompt: '', env })
      await one.prompt(run, 'which words?')
      await until(() => signals.some((s) => s.type === 'idle'), { timeout: 60_000 })
      const sent = JSON.stringify(mainRequest(model)?.messages ?? [])
      // Both sides, in the order the merge put them: the trunk, the marker, the copy.
      const order = [
        'heron',
        'wren',
        'this conversation went on on both mac and vps before each had all the other said',
        'kestrel',
        'which words?',
      ]
      const at = order.map((word) => sent.indexOf(word))
      expect(at.every((n) => n >= 0)).toBe(true)
      expect([...at].sort((x, y) => x - y)).toEqual(at)

      // Another machine's turn taken in between turns, and read again.
      const before = model.requests.length
      const more = [
        user(id(7), merged.fork.leaf, 'and the word plover', '2026-11-23T13:00:00.000Z', ''),
        reply(id(8), id(7), 'Noted: plover.', '2026-11-23T13:00:01.000Z', ''),
      ]
      // After the turn this process wrote: its own entries, then the other machine's on top.
      const tip = canonical(readFileSync(record, 'utf8').trim().split('\n')).at(-1) ?? ''
      const tipId = JSON.parse(tip).uuid as string
      more[0] = user(id(7), tipId, 'and the word plover', '2026-11-23T13:00:00.000Z', '')
      await replica.take(TASK, cwd, more, id(8))
      await replica.reload(run)
      signals.length = 0
      await one.prompt(run, 'and now?')
      await until(() => signals.some((s) => s.type === 'idle'), { timeout: 60_000 })
      const again = JSON.stringify(mainRequest(model, before)?.messages ?? [])
      expect(again).toContain('plover')
      expect(again).toContain('kestrel')
    }, 150_000)

    it('goes on from the end of a join after it is started again, tool calls and all', async () => {
      model = await startFakeAnthropic({ finalText: 'ok' })
      const account = tmp('tade-claude-branch-')
      writeFileSync(`${account}/settings.json`, JSON.stringify({ apiKeyHelper: 'echo sk-fake' }))
      writeFileSync(`${account}/.claude.json`, JSON.stringify({ hasCompletedOnboarding: true }))
      const cwd = await realpath(tmp('tade-claude-branch-work-'))
      const one = new ClaudeAdapter({ runDir: tmp('tcc-branch-'), configDir: account })
      adapter = one
      const { mac, vps } = branches(cwd, '/srv/tade')
      // The other side ends as a real turn does: a call, what it answered, and words.
      const tip = JSON.parse(canonical(vps).at(-1) ?? '{}').uuid as string
      const call = JSON.parse(reply(id(32), id(31), '', '2026-11-23T12:30:01.000Z', ''))
      call.message.content = [
        { type: 'tool_use', id: 'toolu_branch', name: 'Bash', input: { command: 'echo osprey' } },
      ]
      call.message.stop_reason = 'tool_use'
      const answer = JSON.parse(user(id(33), id(32), '', '2026-11-23T12:30:02.000Z', ''))
      answer.message.content = [
        { type: 'tool_result', tool_use_id: 'toolu_branch', content: 'osprey' },
      ]
      answer.sourceToolAssistantUUID = id(32)
      const ended = [
        ...vps,
        user(id(31), tip, 'which bird?', '2026-11-23T12:30:00.000Z', ''),
        JSON.stringify(call),
        JSON.stringify(answer),
        reply(id(34), id(33), 'The bird is a dunlin.', '2026-11-23T12:30:03.000Z', ''),
      ]
      const merged = mergeConversations(
        CLAUDE_CONVERSATION,
        { name: 'mac', lines: mac },
        { name: 'vps', lines: ended },
      )
      if (!merged.ok || !merged.fork) throw new Error('expected a fork')
      await one.conversation.take(TASK, cwd, merged.lines, merged.fork.leaf)

      const run = 'tade/orchestrator-test/branch'
      const signals: WorkerSignal[] = []
      one.onSignal(run, (signal) => signals.push(signal))
      const env = { ANTHROPIC_BASE_URL: model.url, CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1' }
      await one.start({ run, task: TASK, cwd, prompt: '', env })
      const seen: string[] = []
      for (const words of ['question one', 'question two', 'question three']) {
        const before = model.requests.length
        signals.length = 0
        await one.prompt(run, words)
        await until(() => signals.some((s) => s.type === 'idle'), { timeout: 60_000 })
        seen.push(JSON.stringify(mainRequest(model, before)?.messages ?? []))
        await one.conversation.reload(run)
      }
      for (const sent of seen) {
        const counted = ['wren', 'before each had all the other said', 'toolu_branch', 'dunlin']
        expect(counted.map((word) => sent.includes(word))).toEqual([true, true, true, true])
        // A call and what it answered: each once.
        expect(sent.split('toolu_branch')).toHaveLength(3)
        expect(sent.split('The bird is a dunlin.')).toHaveLength(2)
      }
      expect(seen[2]).toContain('question one')
    }, 150_000)

    it('goes on from the joined conversation where its own turn was the one copied', async () => {
      model = await startFakeAnthropic({ finalText: 'ok' })
      const account = tmp('tade-claude-other-')
      writeFileSync(`${account}/settings.json`, JSON.stringify({ apiKeyHelper: 'echo sk-fake' }))
      writeFileSync(`${account}/.claude.json`, JSON.stringify({ hasCompletedOnboarding: true }))
      const cwd = await realpath(tmp('tade-claude-other-work-'))
      const one = new ClaudeAdapter({ runDir: tmp('tcc-other-'), configDir: account })
      adapter = one
      const { mac, vps } = branches(cwd, '/srv/tade')
      await one.conversation.take(TASK, cwd, canonical(vps), null)
      const run = 'tade/orchestrator-test/other'
      const signals: WorkerSignal[] = []
      one.onSignal(run, (signal) => signals.push(signal))
      const env = { ANTHROPIC_BASE_URL: model.url, CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1' }
      await one.start({ run, task: TASK, cwd, prompt: '', env })
      const ask = async (words: string) => {
        const before = model?.requests.length ?? 0
        signals.length = 0
        await one.prompt(run, words)
        await until(() => signals.some((s) => s.type === 'idle'), { timeout: 60_000 })
        return JSON.stringify(mainRequest(model as FakeAnthropic, before)?.messages ?? [])
      }
      await ask('said on the vps')
      // The other machine joined the two and went on, and this one takes it in.
      const record = await one.conversation.recordFor(TASK, cwd)
      const mine = canonical(readFileSync(record, 'utf8').trim().split('\n'))
      const merged = mergeConversations(
        CLAUDE_CONVERSATION,
        { name: 'mac', lines: canonical(mac) },
        { name: 'vps', lines: mine },
      )
      if (!merged.ok || !merged.fork) throw new Error('expected a fork')
      expect(merged.fork.other).toBe('vps')
      const more = [
        user(id(41), merged.fork.leaf, 'and the word plover', '2027-01-01T13:00:00.000Z', ''),
        reply(id(42), id(41), 'Noted: plover.', '2027-01-01T13:00:01.000Z', ''),
      ]
      const appendix = appendixFor(CLAUDE_CONVERSATION, mine, [...merged.lines, ...more])
      await one.conversation.take(TASK, cwd, appendix, id(42))
      await one.conversation.reload(run)
      const sent = await ask('and now?')
      const lines = [...canonical(mac), ...mine, ...canonical(more)].map((line) => JSON.parse(line))
      const texts = lines
        .filter((one) => one.type === 'user' || one.type === 'assistant')
        .flatMap(({ message }) =>
          typeof message.content === 'string'
            ? [message.content]
            : message.content.map((part: { text?: string }) => part.text ?? ''),
        )
      expect(texts).toEqual(expect.arrayContaining(['said on the vps', 'Noted: plover.']))
      const there = JSON.parse(sent) as { content: unknown }[]
      const said = there.map((one) => JSON.stringify(one.content))
      for (const text of new Set(texts.filter((one) => one.length > 3))) {
        const word = JSON.stringify(text)
        expect([text, said.filter((one) => one.includes(word)).length]).toEqual([text, 1])
      }
    }, 150_000)

    // What went wrong on 5 December: a Tade from before copies had ids of their
    // own (1f3729a4) joined the conversation on another machine, and its copy
    // of this machine's own reply came back here under the original's message
    // id. Claude Code sends lines of one message id as one message, so the
    // model was shown that reply with every block twice — and from then on it
    // wrote each of its own replies twice, glued, and the window drew them so.
    it('sends a copy an older Tade made as a message of its own, never inside the original', async () => {
      model = await startFakeAnthropic({ finalText: 'ok' })
      const account = tmp('tade-claude-older-')
      writeFileSync(`${account}/settings.json`, JSON.stringify({ apiKeyHelper: 'echo sk-fake' }))
      writeFileSync(`${account}/.claude.json`, JSON.stringify({ hasCompletedOnboarding: true }))
      const cwd = await realpath(tmp('tade-claude-older-work-'))
      const one = new ClaudeAdapter({ runDir: tmp('tcc-older-'), configDir: account })
      adapter = one
      // Both had the heron. Then this machine compacted — a boundary with no
      // parent, its summary — and had a turn: a tool called, its answer, then
      // the reply, thinking first. The other machine heard about a kestrel.
      const { mac, vps } = branches(cwd, '/srv/tade')
      const boundary = JSON.stringify({
        parentUuid: null,
        logicalParentUuid: id(2),
        isSidechain: false,
        type: 'system',
        subtype: 'compact_boundary',
        content: 'Conversation compacted',
        level: 'info',
        compactMetadata: { trigger: 'auto', preTokens: 1000 },
        uuid: id(20),
        timestamp: '2026-11-23T10:30:00.000Z',
        userType: 'external',
        cwd,
        sessionId: SESSION,
        version: '2.1.326',
      })
      const summary = JSON.stringify({
        ...JSON.parse(
          user(
            id(21),
            id(20),
            'This session is being continued: the word was heron.',
            '2026-11-23T10:30:00.000Z',
            cwd,
          ),
        ),
        isCompactSummary: true,
        isVisibleInTranscriptOnly: true,
      })
      const asked = user(id(3), id(21), 'and the word wren', '2026-11-23T11:00:00.000Z', cwd)
      const called = assistant(
        id(30),
        id(3),
        'msg_called',
        { type: 'tool_use', id: 'toolu_wren', name: 'Bash', input: { command: 'true' } },
        cwd,
      )
      const answered = toolAnswer(id(31), id(30), 'toolu_wren', cwd)
      const thought = assistant(
        id(32),
        id(31),
        'msg_said',
        { type: 'thinking', thinking: '', signature: 'c2ln' },
        cwd,
      )
      const said = assistant(
        id(33),
        id(32),
        'msg_said',
        { type: 'text', text: 'Noted: wren.' },
        cwd,
        1,
      )
      const here = [...mac.slice(0, 2), boundary, summary, asked, called, answered, thought, said]
      await one.conversation.take(TASK, cwd, canonical(here), id(33))
      // An older Tade on the other machine joined the two with this machine's
      // as the branch to copy: a marker after the kestrel, then this machine's
      // messages word for word under ids of its own — each under the
      // original's message id, as copies were then. This machine takes in all
      // of that machine's record it lacks.
      const copied = (n: number) => `00000000-0000-5000-8000-${String(n).padStart(12, '0')}`
      const again = (line: string, n: number, parent: string) =>
        JSON.stringify({ ...JSON.parse(line), uuid: copied(n), parentUuid: parent, cwd: '' })
      const older = [
        ...canonical(vps.slice(2)),
        user(
          copied(1),
          id(6),
          '[Tade] what follows happened on the laptop',
          '2026-11-23T12:00:02.000Z',
          '',
        ),
        again(summary, 2, copied(1)),
        again(asked, 3, copied(2)),
        again(called, 4, copied(3)),
        again(answered, 5, copied(4)),
        again(thought, 6, copied(5)),
        again(said, 7, copied(6)),
      ]
      await one.conversation.take(TASK, cwd, older, copied(7))
      // And it is read back as that machine wrote it, so the two still compare equal.
      const record = await one.conversation.recordFor(TASK, cwd)
      const written = canonical(readFileSync(record, 'utf8').trim().split('\n'))
      expect(written.slice(-older.length)).toEqual(canonical(older))

      const run = 'tade/orchestrator-test/older'
      const signals: WorkerSignal[] = []
      one.onSignal(run, (signal) => signals.push(signal))
      const env = { ANTHROPIC_BASE_URL: model.url, CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1' }
      await one.start({ run, task: TASK, cwd, prompt: '', env })
      await one.prompt(run, 'and now?')
      await until(() => signals.some((s) => s.type === 'idle'), { timeout: 60_000 })
      const sent = (mainRequest(model)?.messages ?? []) as { role: string; content: unknown }[]
      const blocks = sent
        .filter((message) => message.role === 'assistant')
        .map((message) =>
          Array.isArray(message.content)
            ? message.content.flatMap((part: { type?: string; text?: string }) =>
                part.type === 'text' ? [part.text] : [],
              )
            : [message.content],
        )
      // The copy alone, past its summary: once, and never the original's
      // blocks put in beside it.
      expect(blocks.filter((texts) => texts.includes('Noted: wren.'))).toEqual([['Noted: wren.']])
    }, 150_000)
  })
})

function installed(): boolean {
  try {
    execFileSync('claude', ['--version'], { stdio: 'pipe', timeout: 10_000 })
    return true
  } catch {
    return false
  }
}

/** The last request the main conversation made (one with tools), from `from` on. */
function mainRequest(model: FakeAnthropic, from = 0): { messages?: unknown[] } | undefined {
  return model.requests
    .slice(from)
    .filter((request) => Array.isArray(request.tools) && request.tools.length > 0)
    .at(-1) as { messages?: unknown[] } | undefined
}

/** The entries the harness comes back along: from the leaf to the beginning. */
function onPath(lines: readonly string[], leaf: string): { message: { content: unknown } }[] {
  const entries = new Map(lines.map((line) => [JSON.parse(line).uuid as string, JSON.parse(line)]))
  const path = []
  for (let at = entries.get(leaf); at !== undefined; at = entries.get(at.parentUuid)) path.push(at)
  return path
}
