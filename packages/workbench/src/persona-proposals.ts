import { existsSync } from 'node:fs'
import { mkdir, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { BUILT_IN_PERSONAS, parsePersona, personaDirs } from '@tade/core'
import { stringify } from 'yaml'
import type { EventStore } from './events.ts'

// Proposing a persona and deciding one: the two acts behind
// `tade_persona_propose`, `tade_persona_decide` and a press in the Inbox, one
// implementation for all three (`@tade/core`'s `persona-proposals.ts` has the
// loop and why it never waits on the person).
//
// **A proposal is held to the persona rule before it is written.** Only a
// name, a title and the words an agent is told are taken — never a done rule,
// a document, a model or anything else a persona file could carry — and the
// file is read back through `parsePersona`, so a persona that says what an
// agent is *allowed* is refused here the way it is refused everywhere
// (`PERSONA_RULE`). A model writes these, and a model reads attacker-shaped
// text all day: the words it may propose are what an agent is told, which it
// can already tell any agent it starts, and nothing more.
//
// **Deciding moves a file, and keeps the one it replaces.** Used, the
// proposal goes to `active/`, where it is read in place of Tade's own of the
// same name for tasks made from then on; the persona it replaced, if one was
// active, is kept in `rejected/` under a dated name rather than overwritten.
// Left, it goes to `rejected/`, which is how the same idea is not proposed
// twice. Tasks already made keep the words they were made with.

interface Place {
  home: string
  log: EventStore
}

const NAME = /^[a-z0-9][a-z0-9-]{0,47}$/

/** The file a persona is written as: its block, then what its agent is told. */
function fileOf(name: string, title: string, prompt: string): string {
  return `---\n${stringify({ persona: name, title }).trimEnd()}\n---\n\n${prompt.trim()}\n`
}

/** Propose a persona: checked by the rule, written to `proposed/`, and said in the journal. */
export async function proposePersona(
  place: Place,
  input: { name: string; title: string; prompt: string; why: string; by: string },
): Promise<string> {
  const name = input.name.trim()
  if (!NAME.test(name)) {
    throw new Error(`"${name}" is not a persona name: lowercase letters, digits and -`)
  }
  const why = input.why.trim()
  if (!why) throw new Error('say why, in a sentence: what in how its tasks went this answers')
  const text = fileOf(name, input.title.trim() || name, input.prompt)
  const read = parsePersona(name, text)
  if (!read.ok) throw new Error(`not proposed: ${read.problems.join('; ')}`)
  const dirs = personaDirs(place.home)
  await mkdir(dirs.proposed, { recursive: true })
  await writeFile(join(dirs.proposed, `${name}.md`), text)
  const replaces = name in BUILT_IN_PERSONAS || existsSync(join(dirs.active, `${name}.md`))
  await place.log.append({
    type: 'persona_proposed',
    detail: { name, title: read.persona.title, why, replaces, by: input.by },
  })
  return `Proposed the persona ${name}${replaces ? `, in place of the ${name} in use` : ''}. It waits with you in the Inbox: decide it with tade_persona_decide.`
}

/** Decide a proposed persona: use it or leave it, with a sentence why. */
export async function decidePersona(
  place: Place,
  input: { name: string; decision: string; because: string; by: string },
  now: Date = new Date(),
): Promise<string> {
  const name = input.name.trim()
  const decision = input.decision.trim()
  if (decision !== 'use' && decision !== 'leave') {
    throw new Error('decide it as use or leave')
  }
  const because = input.because.trim()
  if (!because) throw new Error('say why, in a sentence somebody can read later')
  const dirs = personaDirs(place.home)
  const proposed = join(dirs.proposed, `${name}.md`)
  if (!NAME.test(name) || !existsSync(proposed)) {
    throw new Error(`no persona called ${name} is proposed`)
  }
  await mkdir(dirs.rejected, { recursive: true })
  if (decision === 'use') {
    await mkdir(dirs.active, { recursive: true })
    const active = join(dirs.active, `${name}.md`)
    if (existsSync(active)) {
      const stamp = now.toISOString().replace(/[:.]/g, '-')
      await rename(active, join(dirs.rejected, `${name}.replaced-${stamp}.md`))
    }
    await rename(proposed, active)
  } else {
    await rename(proposed, join(dirs.rejected, `${name}.md`))
  }
  await place.log.append({
    type: 'persona_decided',
    detail: { name, decision, because, by: input.by },
  })
  return decision === 'use'
    ? `The persona ${name} is in use: tasks made from now on are told it. Work already made keeps what it was told.`
    : `Left the persona ${name}: it is kept aside so the same idea is not proposed again.`
}
