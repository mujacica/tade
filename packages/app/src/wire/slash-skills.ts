import { type AsTyped, printable } from '@tade/core/pure'
import type { SkillSaid, SkillsHere } from '@tade/harnesses-core'
import { inTime } from '@tade/web'
import { type Action, actions, isAction } from '../commands.ts'
import type { Frame } from '../frame.ts'
import { type AppState, channelTypedInto, initialState, threadTypedInto } from '../model.ts'
import { talkingTo } from '../talk-tab.ts'
import { notify, type Subject, type Wiring } from './context.ts'
import { skillFor } from './web-skills.ts'

// The skills the `/` menu lists after the commands, and sending one.
//
// The same sources the web's slash list reads (`web-halves.ts`): the orchestrator's skills
// (`Orchestrator.skills`) for its line, and a task's agent's (`agentSkills`) for a line that goes
// to that agent — a task's thread, or a topic with an agent of its own. A skill goes with the
// words as the web sends one: looked up again at the act (`skillFor`), never taken from the list,
// and put under the words by `withSkill` on the way to the model.
//
// **Nothing waits on the read.** Skills are files a harness lists, so the list is read when the
// menu opens, behind `inTime`, and the menu draws the last list it had meanwhile; a read past its
// deadline is let go, the last list stays offered, and the next time the menu opens asks again.

/** How long a read of the skills is waited for before the last list is offered instead. */
export const SKILLS_MS = 3_000

/** How much of what a skill does is said beside its name: a repository's words, on one row. */
const ABOUT_MOST = 160

/** Where a line typed now goes, as far as its skills are concerned. */
export type SkillsAt =
  | { to: 'talk'; id: string; thread: string | null; channel?: string }
  | { to: 'agent'; task: string; thread: string | null }

/**
 * Where a line typed now goes, as `say` sends it (`app.ts`): another machine's tab is that
 * machine's, and no skill of this one goes there; a thread's line lists its agent's, else its
 * orchestrator's, as a channel's does (`thread-skills.ts`); and the line is the orchestrator's in front
 * elsewhere. `whose` says whose a thread or a channel is.
 */
export function skillsAt(
  state: AppState,
  whose: (where: string) => string,
  /** The agent a thread is of (`agentOfThread`), or null for none. */
  agentIn: (thread: string) => string | null = () => null,
): SkillsAt | null {
  if (talkingTo(state) !== null) return null
  const thread = threadTypedInto(state)
  if (thread === null) {
    const channel = channelTypedInto(state)
    if (channel === null) return { to: 'talk', id: state.talking, thread: null }
    return { to: 'talk', id: whose(channel), thread: null, channel }
  }
  const own = agentIn(thread)
  if (own !== null) return { to: 'agent', task: own, thread }
  return { to: 'talk', id: whose(thread), thread }
}

export interface SlashSkillsDeps {
  /** Where the line would go now; null where no skill can go with it (another machine's tab). */
  at(state: AppState): SkillsAt | null
  /** The skills there, `taken` being the window's own command words. */
  read(at: SkillsAt, taken: readonly string[]): Promise<SkillsHere>
  /**
   * Where a line that calls a skill goes, once whom it asks is known: the first of them, whose
   * skill it is. Throws in words where it asks nobody.
   */
  asks?(
    at: SkillsAt,
    said: string,
    typed?: AsTyped,
  ): Promise<{ at: SkillsAt; to?: readonly string[] }>
  /** Send the words with the skill they call, to `to` where the line says whom it asks. */
  send(at: SkillsAt, said: string, skill: SkillSaid, to?: readonly string[]): void | Promise<void>
  within?: number
}

const keyOf = (at: SkillsAt) => (at.to === 'talk' ? `talk:${at.id}` : `agent:${at.task}`)

/** The window's own command words, which no skill may take. */
const TAKEN = actions(initialState()).map((one) => one.name.slice(1).toLowerCase())

/** A repository's words, made printable and put on one row. */
function oneRow(text: string, most = ABOUT_MOST): string {
  const flat = printable(text).replace(/\s+/g, ' ').trim()
  return flat.length > most ? `${flat.slice(0, most - 1).trimEnd()}…` : flat
}

/** The menu's rows for the skills of one conversation. */
export function skillRows(here: SkillsHere): Action[] {
  // None, and why, as the page says it under its box: never a list that is only shorter.
  if (here.skills.length === 0 && here.why !== null)
    return [{ name: '/skills', about: `none here: ${oneRow(here.why)}`, ready: false, skill: true }]
  const taken = new Set(TAKEN)
  return here.skills.map((one) => {
    const shadowed = one.word !== '' && taken.has(one.word.toLowerCase())
    const off = one.off ?? (shadowed ? 'a command of the window has its name' : null)
    const ready = off === null && one.word !== ''
    return {
      name: `/${one.word === '' ? oneRow(one.name, 40) : one.word}`,
      about: ready
        ? `${oneRow(one.whose, 40)} skill · ${oneRow(one.about)}`
        : `cannot be used: ${oneRow(off ?? 'its name cannot be typed after a slash')}`,
      ready,
      skill: true,
    }
  })
}

export class SlashSkills implements Subject {
  private readonly wire: Wiring
  private readonly deps: SlashSkillsDeps
  /** The last list read for each conversation, by `keyOf`. */
  private readonly kept = new Map<string, readonly Action[]>()
  /** Conversations a read is out for, until it answers or its deadline passes. */
  private readonly asking = new Set<string>()
  /** Which conversation the menu was open on at the last frame; null while it was shut. */
  private openOn: string | null = null

  constructor(wire: Wiring, deps: SlashSkillsDeps) {
    this.wire = wire
    this.deps = deps
  }

  facts(): Partial<Frame> {
    const state = this.wire.state
    const at = isAction(state.dictation) ? this.deps.at(state) : null
    const key = at === null ? null : keyOf(at)
    // Read each time the menu opens, or opens on another conversation: never on a beat.
    if (at !== null && key !== this.openOn) this.look(at)
    this.openOn = key
    return key === null ? {} : { slashSkills: this.kept.get(key) ?? [] }
  }

  /** The skills the menu lists now, for a key or a line that chooses among them. */
  shown(): readonly Action[] {
    const at = this.deps.at(this.wire.state)
    return at === null ? [] : (this.kept.get(keyOf(at)) ?? [])
  }

  /** Send a line that calls a skill: looked up again, read, and sent with the words. */
  async send(said: string, typed?: AsTyped): Promise<void> {
    const here = this.deps.at(this.wire.state)
    if (here === null) {
      notify(this.wire, 'only words go to another machine: its skills are not called from here')
      this.wire.draw()
      return
    }
    // Its words are put back on the line, still as they were: what was refused was never said.
    const refused = (why: string) => {
      if (this.wire.state.dictation === '') this.wire.put({ ...this.wire.state, dictation: said })
      notify(this.wire, why)
      this.wire.draw()
    }
    let going: { at: SkillsAt; to?: readonly string[] }
    try {
      going = (await this.deps.asks?.(here, said, typed)) ?? { at: here }
    } catch (err) {
      return refused(`Not sent: ${err instanceof Error ? err.message : String(err)}`)
    }
    const { at, to } = going
    const called = await skillFor(said, () => this.read(at))
    if ('refused' in called || called.skill === undefined)
      return refused('refused' in called ? called.refused : `no command like ${said}`)
    await this.deps.send(at, said, called.skill, to)
  }

  /** The read, begun now; one that throws rather than rejecting is a rejection all the same. */
  private reading(at: SkillsAt): Promise<SkillsHere> {
    return new Promise((done) => done(this.deps.read(at, TAKEN)))
  }

  /** The skills there, within the deadline, or a throw that says it was not. */
  private async read(at: SkillsAt): Promise<SkillsHere> {
    const late = Symbol('late')
    const reading = this.reading(at)
    const got = await inTime<SkillsHere | typeof late>(reading, this.deps.within ?? SKILLS_MS, late)
    if (got === late) throw new Error('they took too long to read')
    return got
  }

  /**
   * Read the list for the menu. The deadline frees the next opening to ask again; a read that
   * answers after it is still kept, since it is the newest list there is.
   */
  private look(at: SkillsAt): void {
    const key = keyOf(at)
    if (this.asking.has(key)) return
    this.asking.add(key)
    const reading = this.reading(at).then(
      (here) => {
        this.kept.set(key, skillRows(here))
        this.wire.draw()
      },
      // Failed: the last list stays offered, and the next opening asks again.
      (err: unknown) => this.wire.note(err),
    )
    void inTime(reading, this.deps.within ?? SKILLS_MS, undefined).then(() =>
      this.asking.delete(key),
    )
  }
}
