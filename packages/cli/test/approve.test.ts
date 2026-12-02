import { spawnSync } from 'node:child_process'
import { PassThrough } from 'node:stream'
import { fileURLToPath } from 'node:url'
import type { PendingApproval, Workbench } from '@tade/workbench'
import { beforeEach, describe, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { approve, type Typing, typed } from '../src/approve.ts'

// What lets a waiting command run from a shell. A dangerous one takes its
// phrase, typed at a terminal, and nothing is approved from an
// agent’s lane.

const command = (over: Partial<PendingApproval> = {}): PendingApproval =>
  ({
    run: 'app/one/agent',
    task: 'app/one',
    requestId: 'q1',
    tool: 'bash',
    summary: 'bash: git push --force origin main',
    tier: 'hard',
    rule: 'force-push',
    reason: 'force push',
    at: 1,
    ...over,
  }) as PendingApproval

let waiting: PendingApproval[] = []
let decided: { request: string; allow: boolean; said?: string | undefined }[] = []
let asked: string[] = []

const tade = {
  pendingApprovals: () => [...waiting],
  decideApproval: async (
    _run: string,
    request: string,
    decision: { allow: boolean; said?: string },
  ) => {
    if (!waiting.some((one) => one.requestId === request)) {
      throw new Error(`no pending permission request: ${request}`)
    }
    decided.push({ request, allow: decision.allow, said: decision.said })
  },
} as unknown as Workbench

beforeEach(() => {
  waiting = [command()]
  decided = []
  asked = []
})

const types = (said: string | null, meanwhile = () => {}): Typing => ({
  terminal: true,
  ask: async (question) => {
    asked.push(question)
    meanwhile()
    return said
  },
})
const nobody: Typing = {
  terminal: false,
  ask: async () => {
    throw new Error('asked where there is no terminal')
  },
}
const run = (typing: Typing, env: NodeJS.ProcessEnv = {}, request = 'q1') =>
  approve(tade, 'app/one/agent', request, typing, env)

describe('approving a dangerous command in a shell', () => {
  it('is done on its phrase, typed after the whole command is shown', async () => {
    await run(types('Confirm force push'))
    expect(decided).toEqual([{ request: 'q1', allow: true, said: 'Confirm force push' }])
    expect(asked[0]).toContain('git push --force origin main')
  })

  it('is refused on anything else, and at the end of input', async () => {
    for (const said of ['y', 'yes', '', 'confirm', 'force push', 'confirm drop database', null]) {
      await expect(run(types(said)), String(said)).rejects.toThrow('Not approved')
    }
    expect(decided).toEqual([])
  })

  it('is refused where there is no terminal, saying where to do it', async () => {
    await expect(run(nobody)).rejects.toThrow('press Allow on its card')
    expect(decided).toEqual([])
  })

  it('is refused in an agent’s lane, and never asked, saying where to do it', async () => {
    for (const name of ['TADE_RUN_ID', 'TADE_TASK_ID', 'TADE_RUN_SOCKET']) {
      const there = run(types('confirm force push'), { [name]: 'x' })
      await expect(there, name).rejects.toThrow('inside an agent')
      await expect(run(nobody, { [name]: 'x' })).rejects.toThrow('press Allow on its card')
    }
    expect(asked).toEqual([])
    expect(decided).toEqual([])
  })

  it('counts one whose tier cannot be read as dangerous', async () => {
    for (const tier of [undefined, null, '', 'HARD', 'none']) {
      waiting = [command({ tier: tier as never })]
      await expect(run(nobody)).rejects.toThrow('dangerous')
    }
    expect(decided).toEqual([])
  })

  it('is refused when the phrase fits another command too', async () => {
    waiting.push(command({ requestId: 'q2', summary: 'bash: git push --force origin dev' }))
    await expect(run(types('confirm force push'))).rejects.toThrow('no other one waiting')
    await run(types('confirm force push main'))
    expect(decided).toHaveLength(1)
  })

  it('is refused when another command took its place while it was asked', async () => {
    const swap = () => {
      waiting = [command({ summary: 'bash: git push --force origin dev' })]
    }
    await expect(run(types('confirm force push', swap))).rejects.toThrow('no longer')
    expect(decided).toEqual([])
  })
})

describe('the phrase typed at a terminal', () => {
  const streams = (input: boolean, output: boolean) => ({
    input: Object.assign(new PassThrough(), { isTTY: input }),
    output: Object.assign(new PassThrough(), { isTTY: output }),
  })

  it('is asked only where what is read and what is written are both a terminal', () => {
    for (const [input, output] of [
      [true, true],
      [true, false],
      [false, true],
      [false, false],
    ] as const) {
      const at = streams(input, output)
      expect(typed(at.input, at.output).terminal, `${input} ${output}`).toBe(input && output)
    }
  })

  it('is the first line typed, after the question is shown', async () => {
    const at = streams(false, false)
    const answer = typed(at.input, at.output).ask('What does it do? ')
    expect(String(at.output.read())).toContain('What does it do? ')
    at.input.write('confirm force push\nconfirm something else\n')
    expect(await answer).toBe('confirm force push')
  })

  it('approves nothing when the input ends with nothing typed', async () => {
    const at = streams(true, true)
    const ended = run(typed(at.input, at.output))
    at.input.end()
    await expect(ended).rejects.toThrow('Not approved')
    expect(decided).toEqual([])
  })

  it('lets a dangerous command run once it is the command’s own phrase', async () => {
    const at = streams(true, true)
    const done = run(typed(at.input, at.output))
    at.input.write('confirm force push\n')
    await done
    expect(decided).toEqual([{ request: 'q1', allow: true, said: 'confirm force push' }])
  })
})

describe('approving an ordinary command in an agent’s lane', () => {
  it('is refused, and never asked, saying where to do it', async () => {
    for (const tier of ['soft', 'auto'] as const) {
      waiting = [command({ tier, summary: 'bash: npm install left-pad' })]
      for (const name of ['TADE_RUN_ID', 'TADE_TASK_ID', 'TADE_RUN_SOCKET']) {
        const there = run(types('confirm npm install'), { [name]: 'x' })
        await expect(there, name).rejects.toThrow('inside an agent')
        await expect(run(nobody, { [name]: 'x' })).rejects.toThrow('press Allow on its card')
      }
    }
    expect(asked).toEqual([])
    expect(decided).toEqual([])
  })
})

describe('what stays as it was', () => {
  it('approves an ordinary command in a person’s own shell, with nobody asked', async () => {
    waiting = [command({ tier: 'soft' })]
    await run(nobody)
    expect(decided).toEqual([{ request: 'q1', allow: true, said: undefined }])
  })

  it('says a request nobody waits on is not there', async () => {
    const bin = fileURLToPath(new URL('../src/bin.ts', import.meta.url))
    const home = tmp('tade-approve-cli-')
    const ended = spawnSync(process.execPath, [bin, 'approve', 'app/one/agent', 'q1'], {
      env: { ...process.env, TADE_HOME: home, HOME: home, TADE_NO_GH: '1' },
      encoding: 'utf8',
      timeout: 60_000,
    })
    expect(ended.status).toBe(1)
    expect(ended.stderr).toContain('no pending permission request: q1')
  })
})
