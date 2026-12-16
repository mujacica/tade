import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { tmp } from '../../../../test/fixtures/mkrepo.ts'
import { formAsks, formIn, formOn } from '../src/form.ts'
import { sessionIdFor } from '../src/transcript.ts'

// Whether a question is up, out of transcripts shaped as the real Claude Code
// wrote them with its form up, answered, and put away (2.1.335, a scripted model).

const TASK = 'app/refunds'
const one = { question: 'Which?', multiSelect: false, options: [{ label: 'A' }, { label: 'B' }] }
const said = (content: unknown, more = {}) => ({
  type: 'user',
  message: { role: 'user', content },
  ...more,
})
const reply = (id: string, ...content: object[]) => ({
  type: 'assistant',
  message: { id, role: 'assistant', stop_reason: 'tool_use', content },
})
const call = (id: string, name: string, input: object = {}) => ({
  type: 'tool_use',
  id,
  name,
  input,
})
const asks = (id: string, questions: unknown = [one]) =>
  call(id, 'AskUserQuestion', { questions } as object)
const text = (words: string) => ({ type: 'text', text: words })
const result = (id: string) => said([{ type: 'tool_result', tool_use_id: id, content: 'x' }])
const CUT = said([text('[Request interrupted by user for tool use]')])
const ended = {
  type: 'assistant',
  message: { id: 'm3', role: 'assistant', stop_reason: 'end_turn', content: [text('Done.')] },
}
const LATER = [{ type: 'last-prompt' }, { type: 'mode', mode: 'normal' }, { type: 'attachment' }]

function wrote(entries: readonly object[], tail = '', account = tmp('tade-claude-form-')) {
  const dir = join(account, 'projects', '-work')
  mkdirSync(dir, { recursive: true })
  const file = join(dir, `${sessionIdFor(TASK)}.jsonl`)
  writeFileSync(file, entries.map((entry) => `${JSON.stringify(entry)}\n`).join('') + tail)
  return { file, account }
}
const inThese = (entries: readonly object[], tail = '') => formIn(wrote(entries, tail).file)

const up = (id: string, whole: boolean) => ({
  asking: expect.objectContaining({ call: id, whole }),
  turn: true,
})
const none = { asking: null, turn: expect.any(Boolean) }
const cannot = { why: expect.any(String) }

describe('the question a transcript says is up', () => {
  it.each([
    ['one with one answer', [said('go'), reply('m1', asks('a')), ...LATER], up('a', true)],
    ['several', [said('go'), reply('m1', asks('a', [one, one]))], up('a', false)],
    [
      'one of many answers',
      [reply('m1', asks('a', [{ ...one, multiSelect: true }]))],
      up('a', false),
    ],
    ['one of a shape nobody knows', [reply('m1', asks('a', 'x'))], up('a', false)],
    ['a plan', [reply('m1', call('p', 'ExitPlanMode'))], up('p', false)],
    [
      'one beside another call that is over, in lines of one reply',
      [reply('m1', asks('a')), reply('m1', call('b', 'Bash')), result('b')],
      up('a', true),
    ],
    [
      'one with a helper working on meanwhile',
      [reply('m1', asks('a')), { ...reply('m9', text('x')), isSidechain: true }],
      up('a', true),
    ],
  ])('is %s', async (_, entries, form) => {
    expect(await inThese(entries)).toEqual(form)
  })

  it.each([
    ['it was answered', [reply('m1', asks('a')), result('a'), ...LATER]],
    ['it was put away', [reply('m1', asks('a', [one, one])), result('a'), CUT]],
    ['another tool is running', [said('go'), reply('m1', call('b', 'Bash'))]],
    ['it replied since', [reply('m1', asks('a')), said('go'), reply('m2', text('Done.'))]],
    [
      'it made its notes shorter since',
      [reply('m1', asks('a')), said('x', { isCompactSummary: true })],
    ],
    ['nothing was said yet', []],
  ])('is none where %s', async (_, entries) => {
    expect(await inThese(entries)).toEqual(none)
  })

  it('cannot be told from a line half written, two at once, or words after one with no answer', async () => {
    expect(await inThese([said('go')], '{"type":"assistant","message":{"id":"m1"')).toEqual(cannot)
    expect(await inThese([said('go')], '[]\n')).toEqual(cannot)
    expect(await inThese([reply('m1', asks('a'), asks('b'))])).toEqual(cannot)
    expect(await inThese([reply('m1', asks('a')), said('are you there?')])).toEqual(cannot)
    // An old line nobody can read is behind what settles it.
    const { file } = wrote([])
    writeFileSync(
      file,
      `not json\n${JSON.stringify(reply('m1', text('Done.')))}\n${JSON.stringify(reply('m2', asks('a')))}\n`,
    )
    expect(await formIn(file)).toEqual(up('a', true))
  })

  it.each([
    ['nothing was said yet', [], false],
    ['it was told something', [said('go'), ...LATER], true],
    ['a tool is running', [reply('m1', call('b', 'Bash'))], true],
    ['its question was answered', [reply('m1', asks('a')), result('a'), ...LATER], true],
    ['its question was put away', [reply('m1', asks('a')), result('a'), CUT], false],
    ['its reply ended', [said('go'), ended], false],
    ['it ran a command of its own', [ended, said('<command-name>/rename</command-name>')], false],
  ])('says whether a turn is under way where %s', async (_, entries, turn) => {
    expect(await inThese(entries)).toEqual({ asking: null, turn })
  })

  it('carries the tool that put it up, what it was handed and when, so it can be said whole', async () => {
    const at = '2026-12-16T09:00:05.000Z'
    const stamped = { ...reply('m1', asks('a')), timestamp: at }
    expect(await inThese([said('go'), stamped])).toEqual({
      asking: {
        call: 'a',
        whole: true,
        tool: 'AskUserQuestion',
        input: { questions: [one] },
        at: Date.parse(at),
      },
      turn: true,
    })
    const unstamped = await inThese([reply('m1', call('p', 'ExitPlanMode', { plan: 'x' }))])
    expect(unstamped).toMatchObject({
      asking: { tool: 'ExitPlanMode', input: { plan: 'x' }, at: null },
    })
  })

  it('is found behind more than is read at a time', async () => {
    const long = said([{ type: 'tool_result', tool_use_id: 'b', content: 'é'.repeat(150_000) }])
    expect(await inThese([reply('m1', asks('a')), reply('m1', call('b', 'Bash')), long])).toEqual(
      up('a', true),
    )
  })
})

describe('the question a task’s agent has up', () => {
  it('is read wherever its transcript is, and is none where it has none', async () => {
    expect(await formOn(TASK, wrote([reply('m1', asks('a'))]).account)).toEqual(up('a', true))
    expect(await formOn(TASK, tmp('tade-claude-form-'))).toEqual(none)
  })

  it('cannot be told where a transcript, or a folder that may hold it, cannot be read', async () => {
    const dir = tmp('tade-claude-form-')
    mkdirSync(join(dir, 'projects', '-work', `${sessionIdFor(TASK)}.jsonl`), { recursive: true })
    expect(await formOn(TASK, dir)).toEqual(cannot)
    const gone = wrote([])
    expect(await formOn(TASK, gone.account, join(gone.account, 'gone.jsonl'))).toEqual(cannot)
    const looped = tmp('tade-claude-form-')
    symlinkSync(join(looped, 'projects'), join(looped, 'projects'))
    expect(await formOn(TASK, looped)).toEqual(cannot)
  })

  it('cannot be told once its lane is in another conversation, as `/clear` leaves it', async () => {
    const { account } = wrote([reply('m1', text('Done.'))])
    const running = (pid: number, sessionId: string) => {
      mkdirSync(join(account, 'sessions'), { recursive: true })
      writeFileSync(join(account, 'sessions', `${pid}.json`), JSON.stringify({ pid, sessionId }))
    }
    running(process.pid, 'e9c37fa0-b5f4-4604-a4b7-15f13321ba9a')
    expect(await formOn(TASK, account)).toEqual(cannot)
    // One that is not running says nothing.
    running(2 ** 30, sessionIdFor(TASK))
    expect(await formOn(TASK, account)).toEqual(cannot)
    running(process.pid, sessionIdFor(TASK))
    expect(await formOn(TASK, account)).toEqual(none)
  })
})

describe('what a form asks, in one line', () => {
  it('reads the first question and counts the rest, never the JSON', () => {
    expect(formAsks('AskUserQuestion', { questions: [one] })).toBe('Which?')
    expect(formAsks('AskUserQuestion', { questions: [one, one, one] })).toBe('Which? (+2 more)')
    expect(formAsks('AskUserQuestion', { questions: 'nonsense' })).toBe('a question')
    expect(formAsks('ExitPlanMode', { plan: '# Plan' })).toBe('a plan to approve')
    expect(formAsks('Bash', { command: 'ls' })).toBeNull()
  })

  it('keeps a long question to one short line', () => {
    const asked = formAsks('AskUserQuestion', { questions: [{ question: `${'x '.repeat(200)}` }] })
    expect(asked?.length).toBe(160)
    expect(asked?.endsWith('…')).toBe(true)
  })
})
