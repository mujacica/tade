import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { agentOfThread, TADE } from '@tade/core'
import type { Invocable, SkillSaid, SkillsHere } from '@tade/harnesses-core'
import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { chosenAction, couldHaveBeen, matchActions } from '../../src/commands.ts'
import { type AppState, initialState } from '../../src/model.ts'
import { talkTab } from '../../src/talk-tab.ts'
import { Router } from '../../src/wire/actions.ts'
import { type SkillsAt, SlashSkills, skillRows, skillsAt } from '../../src/wire/slash-skills.ts'

// The `/` menu lists the skills of the conversation the line goes to after the commands, and a
// line that calls one sends it with the words. Nothing the window draws waits on the read: the
// menu offers the last list it had, and a read past its deadline leaves that list standing.

/** A skill as a harness lists one; `path` is a real file where it is to be sent. */
function skill(word: string, extra: Partial<Invocable> = {}): Invocable {
  return {
    name: word,
    folder: word,
    about: `does ${word}`,
    path: `/nowhere/${word}/SKILL.md`,
    from: 'project',
    cwd: '/repo',
    off: null,
    word,
    whose: 'harbor',
    ...extra,
  }
}

/** A window that only holds a state and counts its frames. */
function windowOf(start: AppState = initialState()) {
  let state = start
  let drawn = 0
  const notes: unknown[] = []
  const wire = {
    get state() {
      return state
    },
    put: (next: AppState) => {
      state = next
    },
    draw: () => {
      drawn++
    },
    note: (err: unknown) => notes.push(err),
    now: () => 0,
  }
  return {
    wire,
    drawn: () => drawn,
    notes,
    set: (next: AppState) => {
      state = next
    },
  }
}

const TALK: SkillsAt = { to: 'talk', id: TADE, thread: null }
const typing = (line: string): AppState => ({ ...initialState(), dictation: line })
const settle = () => new Promise((done) => setImmediate(done))

describe('the menu’s rows for skills', () => {
  it('come after every command, and a letter still finds a command first', () => {
    const skills = skillRows({ skills: [skill('deploy'), skill('notes-tidy')], why: null })
    const all = matchActions(typing('/'), '/', skills)
    const names = all.map((one) => one.name)
    expect(names.indexOf('/deploy')).toBeGreaterThan(names.indexOf('/quit'))
    expect(names.slice(-2)).toEqual(['/deploy', '/notes-tidy'])
    // `/n` is the commands first (`/new`, then a thread's `/notify`), the skill after them.
    expect(matchActions(typing('/n'), '/n', skills).map((one) => one.name)).toEqual([
      '/new',
      '/notify',
      '/notes-tidy',
    ])
  })

  it('say whose each is and what it does, and why one cannot be used', () => {
    const [ready, off, untyped] = skillRows({
      skills: [
        skill('deploy'),
        skill('ship', { off: 'its agent is not running' }),
        skill('', { name: 'has spaces', off: 'its name cannot be typed after a slash' }),
      ],
      why: null,
    })
    expect(ready).toEqual({
      name: '/deploy',
      about: 'harbor skill · does deploy',
      ready: true,
      skill: true,
    })
    expect(off).toMatchObject({ ready: false, about: 'cannot be used: its agent is not running' })
    expect(untyped).toMatchObject({ name: '/has spaces', ready: false })
  })

  it('put a repository’s words on one printable row', () => {
    const [one] = skillRows({
      skills: [skill('deploy', { about: 'line one\n\x1b[31mred\x1b[0m\tand more' })],
      why: null,
    })
    expect(one?.about).not.toMatch(/\s{2}|\n|\t/)
    expect(one?.about).not.toContain('\x1b')
    expect(one?.about).toContain('line one')
  })

  it('never take a command’s word: the command is what it runs', () => {
    const [stop] = skillRows({ skills: [skill('stop')], why: null })
    expect(stop?.ready).toBe(false)
    expect(chosenAction(typing('/stop'), '/stop', [stop!])?.skill).toBeUndefined()
  })

  it('are carried out only by their whole word, never by a slip of the keys', () => {
    const skills = skillRows({ skills: [skill('deploy')], why: null })
    expect(chosenAction(typing('/deploy x'), '/deploy', skills)?.name).toBe('/deploy')
    // A prefix that is no command's is not taken for the skill it begins.
    expect(chosenAction(typing('/depl'), '/depl', skills)).toBeUndefined()
    expect(couldHaveBeen(typing('/deplyo'), '/deplyo', skills)).toEqual(['/deploy'])
  })
})

describe('where a line’s skills come from', () => {
  const opened = (thread: string): AppState => ({
    ...typing('/'),
    side: 'threads',
    typingIn: thread,
    threads: { place: null, thread },
  })

  it('is the orchestrator in front, for its own line', () => {
    expect(skillsAt(typing('/'), () => 'nobody')).toEqual(TALK)
  })

  it('is the task’s agent, in a task’s thread, and a topic’s own agent, in a topic', () => {
    const inThread = (thread: string) => opened(thread)
    expect(skillsAt(inThread('task:harbor/berths'), () => TADE, agentOfThread)).toEqual({
      to: 'agent',
      task: 'harbor/berths',
      thread: 'task:harbor/berths',
    })
    expect(
      skillsAt(
        inThread('topic:k7f2'),
        () => TADE,
        () => 'here/k7f2',
      ),
    ).toMatchObject({
      to: 'agent',
      thread: 'topic:k7f2',
    })
    // One with no agent of its own lists its orchestrator's.
    expect(skillsAt(inThread('topic:k7f2'), () => TADE, agentOfThread)).toMatchObject({
      to: 'talk',
    })
  })

  it('is whoever’s the thread is, in a channel', () => {
    const state: AppState = {
      ...typing('/'),
      side: 'threads',
      typingIn: 'channel:releases',
      threads: { place: 'channel:releases', thread: null },
    }
    expect(skillsAt(state, () => 'acme')).toEqual({
      to: 'talk',
      id: 'acme',
      thread: null,
      channel: 'channel:releases',
    })
  })

  it('is nobody on another machine’s tab: only words go there', () => {
    expect(skillsAt({ ...typing('/'), bottom: talkTab('box') }, () => TADE)).toBeNull()
  })
})

describe('reading the skills', () => {
  it('is asked once when the menu opens, never on a frame, and drawn when it answers', async () => {
    const world = windowOf(typing('/'))
    let asked = 0
    const skills = new SlashSkills(world.wire as never, {
      at: () => TALK,
      read: async () => {
        asked++
        return { skills: [skill('deploy')], why: null }
      },
      send: () => {},
    })
    expect(skills.facts()).toEqual({ slashSkills: [] })
    skills.facts()
    skills.facts()
    await settle()
    expect(asked).toBe(1)
    expect(world.drawn()).toBe(1)
    expect(skills.facts().slashSkills?.map((one) => one.name)).toEqual(['/deploy'])
    // Shut, nothing is asked or drawn; opened again, it asks again.
    world.set(initialState())
    expect(skills.facts()).toEqual({})
    world.set(typing('/'))
    skills.facts()
    await settle()
    expect(asked).toBe(2)
  })

  it('offers the last list while a read is late, and asks again on the next opening', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    onTestFinished(() => {
      vi.useRealTimers()
    })
    const world = windowOf(typing('/'))
    let answer: SkillsHere = { skills: [skill('deploy')], why: null }
    let hang = false
    let asked = 0
    const skills = new SlashSkills(world.wire as never, {
      at: () => TALK,
      read: () => {
        asked++
        return hang ? new Promise<SkillsHere>(() => {}) : Promise.resolve(answer)
      },
      send: () => {},
      within: 5,
    })
    skills.facts()
    await settle()
    hang = true
    answer = { skills: [], why: null }
    world.set(initialState())
    skills.facts()
    world.set(typing('/'))
    skills.facts()
    // The read hangs: the menu has the list it had, at once.
    expect(skills.facts().slashSkills?.map((one) => one.name)).toEqual(['/deploy'])
    // Paced by the deadline itself, never by a sleep.
    await vi.advanceTimersByTimeAsync(5)
    world.set(initialState())
    skills.facts()
    world.set(typing('/'))
    skills.facts()
    expect(asked).toBe(3)
    expect(skills.shown().map((one) => one.name)).toEqual(['/deploy'])
  })

  it('keeps the last list where a read fails, and says what failed', async () => {
    const world = windowOf(typing('/'))
    let fail = false
    const skills = new SlashSkills(world.wire as never, {
      at: () => TALK,
      read: async () => {
        if (fail) throw new Error('the folder went')
        return { skills: [skill('deploy')], why: null }
      },
      send: () => {},
    })
    skills.facts()
    await settle()
    fail = true
    world.set(initialState())
    skills.facts()
    world.set(typing('/'))
    skills.facts()
    await settle()
    expect(skills.shown().map((one) => one.name)).toEqual(['/deploy'])
    expect(String(world.notes[0])).toContain('the folder went')
  })
})

describe('sending a skill', () => {
  async function skillFile(): Promise<string> {
    const dir = await mkdtemp(join(tmpdir(), 'tade-slash-'))
    await mkdir(join(dir, 'deploy'))
    const path = join(dir, 'deploy', 'SKILL.md')
    await writeFile(path, '---\nname: deploy\ndescription: ships it\n---\nRun the release.\n')
    return path
  }

  it('reads it again at the act and hands it, whole, to where the line goes', async () => {
    const path = await skillFile()
    const world = windowOf(typing('/deploy the harbor'))
    const sent: { at: SkillsAt; said: string; skill: SkillSaid }[] = []
    const skills = new SlashSkills(world.wire as never, {
      at: () => TALK,
      read: async () => ({ skills: [skill('deploy', { path })], why: null }),
      send: (at, said, one) => {
        sent.push({ at, said, skill: one })
      },
    })
    await skills.send('/deploy the harbor')
    expect(sent).toEqual([
      {
        at: TALK,
        said: '/deploy the harbor',
        skill: { name: 'deploy', path, text: 'Run the release.' },
      },
    ])
  })

  it('sends nothing, and says why, for one that cannot be used or could not be read', async () => {
    const world = windowOf(typing('/deploy'))
    let sent = 0
    let state: 'off' | 'late' = 'off'
    const skills = new SlashSkills(world.wire as never, {
      at: () => TALK,
      read: () =>
        state === 'late'
          ? new Promise<SkillsHere>(() => {})
          : Promise.resolve({
              skills: [skill('deploy', { off: 'its agent is not running' })],
              why: null,
            }),
      send: () => {
        sent++
      },
      within: 5,
    })
    await skills.send('/deploy')
    expect(world.wire.state.notice).toContain('its agent is not running')
    state = 'late'
    await skills.send('/deploy')
    expect(world.wire.state.notice).toContain('took too long')
    expect(sent).toBe(0)
  })

  it('sends nothing to another machine, and says only words go there', async () => {
    const world = windowOf(typing('/deploy'))
    let sent = 0
    const skills = new SlashSkills(world.wire as never, {
      at: () => null,
      read: async () => ({ skills: [], why: null }),
      send: () => {
        sent++
      },
    })
    await skills.send('/deploy')
    expect(sent).toBe(0)
    expect(world.wire.state.notice).toContain('only words go to another machine')
  })

  it('is what the router does with a line naming a skill, and never a command’s table', async () => {
    const world = windowOf(typing('/deploy now'))
    const sent: string[] = []
    const rows = skillRows({ skills: [skill('deploy')], why: null })
    const router = new Router(
      world.wire as never,
      {
        subjects: () => [],
        skills: () => rows,
        sendSkill: async (said: string) => {
          sent.push(said)
        },
        onScreen: async () => {
          throw new Error('a skill is not a screen')
        },
      } as never,
    )
    await router.act('/deploy now')
    expect(sent).toEqual(['/deploy now'])
  })

  it('is looked up at the act for a word typed before the list was read', async () => {
    const world = windowOf(typing('/deploy'))
    const sent: string[] = []
    const router = new Router(
      world.wire as never,
      {
        subjects: () => [],
        skills: () => [],
        sendSkill: async (said: string) => {
          sent.push(said)
        },
      } as never,
    )
    await router.act('/deploy it')
    // A slip near a command is still said as one, and sends nothing.
    await router.act('/pinn')
    expect(sent).toEqual(['/deploy it'])
    expect(world.wire.state.notice).toContain('did you mean /pin')
  })

  it('says there is no command like it where no skill has the word either', async () => {
    const world = windowOf(typing('/zzz'))
    const skills = new SlashSkills(world.wire as never, {
      at: () => TALK,
      read: async () => ({ skills: [], why: null }),
      send: () => {
        throw new Error('nothing to send')
      },
    })
    await skills.send('/zzz')
    expect(world.wire.state.notice).toContain('no command like /zzz')
  })
})
