import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { type Config, ConfigSchema } from '@tade/core'
import { noFacts, taskRev } from '@tade/web'
import { afterEach, describe, expect, it } from 'vitest'
import { tmp } from '../../../../test/fixtures/mkrepo.ts'
import { DurableAdapter } from '../../../harnesses/durable/src/adapter.ts'
import { Orchestrator } from '../../../orchestrator/src/orchestrator.ts'
import { FakeAdapter } from '../../../workbench/test/workers-harness.ts'
import { threadCommandsFor } from '../../src/commands.ts'
import { type ActingDeps, steer } from '../../src/wire/web-acting.ts'
import { talkSkills, webAsking } from '../../src/wire/web-asking.ts'
import { skillFor, webSkills } from '../../src/wire/web-skills.ts'

// The skills each conversation is offered, over real skill folders, and what is sent when one is
// called: the harness's own reading of the folders, the orchestrator's, and the two doors a page's
// message comes in by.

const started: Orchestrator[] = []
afterEach(async () => {
  for (const one of started.splice(0)) await one.stop()
})

function skill(root: string, name: string, head = '', body = `# How to ${name}`): string {
  const dir = join(root, name)
  mkdirSync(dir, { recursive: true })
  writeFileSync(
    join(dir, 'SKILL.md'),
    `---\nname: ${name}\ndescription: Does ${name}.\n${head}---\n\n${body}\n`,
  )
  return dir
}

/** Two projects, an account and what Tade ships, each with a skill of its own. */
function world() {
  const [harbor, tides, account, runDir] = ['harbor', 'tides', 'account', 'run'].map((name) =>
    tmp(`tade-skills-${name}-`),
  ) as [string, string, string, string]
  skill(join(harbor, '.claude', 'skills'), 'add-berth')
  skill(join(harbor, '.agents', 'skills'), 'secret', 'user-invocable: false\n')
  skill(join(tides, '.claude', 'skills'), 'close-lock')
  skill(join(account, 'skills'), 'my-review')
  const shipped = skill(tmp('tade-skills-shipped-'), 'linear')
  const durable = new DurableAdapter({
    runDir,
    home: tmp('tade-skills-home-'),
    env: { CLAUDE_CONFIG_DIR: account },
  })
  return { harbor, tides, shipped, durable }
}

async function orchestrator(at: ReturnType<typeof world>) {
  // Its harness reads the folders for real; the process that would answer is a fake's.
  const adapter = new FakeAdapter()
  adapter.capabilities.mcp = true
  const sent: { message: string; skill: string | undefined }[] = []
  Object.assign(adapter, {
    skills: (_run: string, cwds: readonly string[]) => at.durable.skills('talk/agent', cwds),
    prompt: async (
      _run: string,
      message: string,
      _images: unknown,
      opts?: { skill?: { text: string } },
    ) => {
      sent.push({ message, skill: opts?.skill?.text })
    },
  })
  const cwd = tmp('tade-skills-talk-')
  const one = await Orchestrator.start({
    home: tmp('tade-skills-tade-'),
    socket: '/nowhere.sock',
    runDir: cwd,
    cwd,
    config: ConfigSchema.parse({}),
    adapter,
  })
  started.push(one)
  return { one, sent }
}

describe('the skills of one conversation', () => {
  it('are the asked project’s, its account’s and Tade’s, and no other project’s', async () => {
    const { harbor, shipped, durable } = world()
    const run = 'harbor/berths/agent'
    durable.launchSpec({
      run,
      task: 'harbor/berths' as never,
      cwd: harbor,
      prompt: '',
      extras: { skills: [shipped] },
    })
    const found = await durable.skills(run, [harbor])
    expect(found.map((one) => [one.name, one.from, one.off])).toEqual([
      ['add-berth', 'project', null],
      ['secret', 'project', 'its file says it is not to be called by name'],
      ['linear', 'tade', null],
      ['my-review', 'account', null],
    ])
    expect(JSON.stringify(found)).not.toContain('close-lock')
  })

  it('are only its own projects’ for the orchestrator, each saying whose it is', async () => {
    const at = world()
    const { one } = await orchestrator(at)
    const mine = await one.skills({ harbor: at.harbor }, [])
    expect(mine.skills.map((each) => each.word)).toEqual(['add-berth', 'secret', 'my-review'])
    const both = await one.skills({ harbor: at.harbor, tides: at.tides }, ['add-berth'])
    expect(both.skills.map((each) => [each.word, each.whose])).toEqual([
      ['harbor:add-berth', 'harbor'],
      ['secret', 'harbor'],
      ['close-lock', 'tides'],
      ['my-review', 'your account'],
    ])
  })

  it('are listed with no path, and in one line of text', async () => {
    const at = world()
    const { one } = await orchestrator(at)
    skill(join(at.harbor, '.claude', 'skills'), 'wide', `about: ${at.harbor}\n`)
    const half = webSkills({
      agent: async () => ({ skills: [], why: 'no agent has worked on this yet' }),
      talk: () => talkSkills({ skills: (taken) => one.skills({ harbor: at.harbor }, taken) }),
      known: () => [],
    })
    const out = await half.talk()
    expect(out.skills[0]).toEqual({
      word: 'add-berth',
      name: 'add-berth',
      about: 'Does add-berth.',
      from: 'harbor',
      off: null,
    })
    expect(out.commands.map((each) => each.word)).toEqual(['login'])
    expect(JSON.stringify(out)).not.toContain(at.harbor)
    expect(await half.agent('harbor/berths')).toEqual({
      skills: [],
      commands: [],
      why: 'no agent has worked on this yet',
    })
  })
})

describe('what is sent', () => {
  const PHONE = '00112233445566aa'

  async function talking() {
    const at = world()
    const { one, sent } = await orchestrator(at)
    const said: string[] = []
    const asking = webAsking({
      talking: () => true,
      devices: () => [{ id: PHONE, revoked: null, owner: false } as never],
      seen: () => ({ busy: false }),
      ask: (words, arm, _files, called) =>
        one.askFrom(words, arm, [], undefined, called ? { skill: called } : {}),
      skills: () => talkSkills({ skills: (taken) => one.skills({ harbor: at.harbor }, taken) }),
      stop: async () => true,
      said: (words) => said.push(words),
      theirs: () => {},
      now: () => 0,
    })
    const ask = (words: string) =>
      asking.ask({ was: '', said: words }, { how: 'remote', device: PHONE })
    return { at, sent, said, ask }
  }

  it('to the orchestrator is the words, with the skill’s own file beside them', async () => {
    const { ask, sent, said } = await talking()
    expect((await ask('/add-berth at the north quay')).did).toBe(true)
    expect(sent).toHaveLength(1)
    expect(sent[0]?.message).toMatch(/What they said:\n\/add-berth at the north quay$/)
    expect(sent[0]?.skill).toBe('# How to add-berth')
    expect(said).toEqual(['/add-berth at the north quay'])
  })

  it('is only words for a path, a sentence and another project’s skill', async () => {
    for (const words of ['/tmp/add-berth', 'use /add-berth', '/close-lock now']) {
      const { ask, sent } = await talking()
      await ask(words)
      expect(
        sent.map((one) => one.skill),
        words,
      ).toEqual([undefined])
      expect(sent[0]?.message.endsWith(words), words).toBe(true)
    }
  })

  it('is nothing where the skill cannot be used, and says why', async () => {
    const { ask, sent, said } = await talking()
    const got = await ask('/secret please')
    expect(got).toMatchObject({ did: false })
    expect(got.said).toContain('/secret cannot be used: its file says')
    expect([sent, said]).toEqual([[], []])
  })

  it('to an agent carries its skill the same, and nothing where the file has gone', async () => {
    const { harbor } = world()
    const dir = join(harbor, '.claude', 'skills', 'add-berth')
    const one = {
      name: 'add-berth',
      folder: 'add-berth',
      word: 'add-berth',
      about: '',
      path: join(dir, 'SKILL.md'),
      from: 'project',
      cwd: harbor,
      whose: 'harbor',
      off: null,
    } as const
    const told: unknown[] = []
    const facts = { ...noFacts(), agents: 1 }
    const deps = {
      seen: () => facts,
      steering: () => ({ how: 'now', why: '' }),
      skills: async () => ({ skills: [one], why: null }),
      tade: { steerAgent: async (...args: unknown[]) => void told.push(args) },
      config: () => ({}) as Config,
    } as unknown as ActingDeps
    const call = { task: 'harbor/berths', was: taskRev(facts), said: '/add-berth now' }
    const from = { how: 'remote', device: PHONE } as const
    expect((await steer(deps, call, from)).did).toBe(true)
    expect(told).toEqual([
      [
        'harbor/berths',
        '/add-berth now',
        {
          by: `device ${PHONE}`,
          skill: { name: 'add-berth', path: one.path, text: '# How to add-berth' },
        },
      ],
    ])
    rmSync(dir, { recursive: true })
    const got = await steer(deps, call, from)
    expect(got).toMatchObject({ did: false })
    expect(got.said).not.toContain(harbor)
    expect(told).toHaveLength(1)
  })

  it('is nothing where the skills could not be looked up', async () => {
    const got = await skillFor('/add-berth', () => Promise.reject(new Error('the disk is busy')))
    expect(got).toEqual({
      refused: 'The skills here could not be looked up: the disk is busy. Nothing was sent.',
    })
  })

  it('lists a thread’s own commands after its skills, in the window’s words, and Tade’s box none of them', async () => {
    const half = webSkills({
      agent: async () => ({ skills: [], why: null }),
      talk: async () => ({ skills: [], why: null }),
      thread: async () => ({ skills: [], why: null }),
      threadCommands: (thread) => threadCommandsFor(thread, true),
      known: () => [],
    })
    const words = (await half.thread?.('topic:k7f2'))?.commands.map((one) => one.word) ?? []
    expect(words).toEqual(expect.arrayContaining(['owner', 'pin', 'move', 'agent', 'fresh']))
    const owner = (await half.thread?.('topic:k7f2'))?.commands.find((one) => one.word === 'owner')
    expect(owner?.about).toBe('whose this channel is, and so who answers in it: /owner northwind')
    expect((await half.talk()).commands.map((one) => one.word)).toEqual(['login'])
  })
})
