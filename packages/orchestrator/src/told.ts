import { createHash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import {
  composePrompt,
  livingSkills,
  NOTES_IN_CONVERSATION,
  readYouProfile,
  type ToldPrint,
} from '@tade/core'
import { composeBriefing } from './briefing.ts'
import { activeSkills } from './extensions.ts'
import { skillsRoot } from './launch.ts'
import type { OrchestratorOptions } from './orchestrator.ts'

// What the orchestrator is told when it starts, composed once and
// fingerprinted, so whether its conversation holds it can be asked
// (`Holding`, `heldIn` and the rest in `core/src/told.ts`).
//
// The briefing is said at every launch and is not in any fingerprint: it is a
// snapshot with times on it, different every time, and a conversation that
// kept an old one has been told since what happened.
//
// **And it is never in the instructions**, which are the head of every request
// a harness sends: anything in them that differs from one start to the next
// is a new prefix, and the whole conversation is written to the model's cache
// again — six restarts and 2.1 million tokens on 2 December 2026, in Claude
// Code, which renders the system prompt afresh on every request
// (`SNAPSHOT_OPTION`). So the briefing goes at the end of the conversation
// instead, with the first thing said after a start (`Orchestrator.framing`),
// and the instructions are the same bytes every start while nothing they say
// has changed.
//
// **Nor are the notes**, for the same reason: a note arrives while it runs,
// from this machine or another, and each was a new prefix (6 of the 22 times
// the system prompt changed between 2 and 4 December 2026). The instructions
// say where they are instead (`NOTES_IN_CONVERSATION`), and each one it has
// not heard is said once in the conversation (`notesToSay`, `Orchestrator.say`).

/** What a launch says, and its fingerprint. */
export interface Telling {
  /**
   * Appended to the harness's own instructions, never replacing them: what is
   * true whenever it is read, and nothing that differs from one start to the
   * next while that has not changed.
   */
  instructions: string
  /** Where things stood as this launch began, said once at the end of the conversation, or null. */
  briefing: string | null
  told: ToldPrint
}

export type TellingInput = Pick<
  OrchestratorOptions,
  | 'config'
  | 'activity'
  | 'now'
  | 'extensions'
  | 'journal'
  | 'queue'
  | 'efforts'
  | 'person'
  | 'personas'
  | 'whose'
  | 'tells'
> & {
  home: string
  /** The tools it wrote for itself that load beside Tade's own. */
  written?: readonly string[]
}

function fingerprint(text: string): string {
  return createHash('sha256').update(text).digest('hex').slice(0, 16)
}

/**
 * What a launch says and what it is told, composed once.
 *
 * What it is, and where things stood: one is true whenever it is read, the
 * other a snapshot with times on it, so they are said apart. The notes are in
 * neither (`notesToSay`): their part of the fingerprint is the sentence the
 * instructions say about them, so a note moves nothing here and starts nothing
 * again.
 */
export function tellingOf(opts: TellingInput): Telling {
  const now = opts.now ?? Date.now()
  const config = opts.config
  const briefing = composeBriefing({
    now,
    events: opts.journal ?? [],
    projects: Object.keys(config?.projects ?? {}),
    ...(opts.efforts ? { efforts: opts.efforts } : {}),
    ...(opts.queue ? { queue: opts.queue } : {}),
  })
  // A persona's record, where it says its briefs keep being rewritten: the
  // evidence it may propose a better one from (`persona-proposals.ts`).
  const personas = personasSaid(opts.personas ?? [])
  // Only the lessons that still apply: one about a project nobody has touched
  // in a month is noise in every prompt.
  const skills = config
    ? livingSkills(
        activeSkills(skillsRoot(opts)).filter(
          // Where something is kept from it, one that says it is about a project of its own.
          (skill) =>
            !opts.tells ||
            (Object.hasOwn(config.projects, skill.about?.split('/')[0] ?? '') &&
              opts.tells(skill.text)),
        ),
        opts.activity ?? { lastSeenAt: {}, known: Object.keys(config.projects) },
        now,
      )
    : []
  // Read, never counted here: what it is told must be the same bytes at every
  // start while nothing changed, and counting is `keepYou`'s, at a fresh start.
  const you =
    config?.orchestrator.personality === 'you' && config.orchestrator.learn_you
      ? readYouProfile(opts.home, opts.person)
      : null
  const standing = config
    ? composePrompt({
        config,
        skills,
        you,
        ...(opts.extensions?.prompt ? { extensions: opts.extensions.prompt } : {}),
      })
    : ''
  const extra = opts.extensions?.extras.instructions ?? ''
  const notes = config ? NOTES_IN_CONVERSATION : ''
  return {
    instructions: [opts.whose, standing, notes, extra].filter(Boolean).join('\n\n'),
    briefing: personas ? [briefing, personas].filter(Boolean).join('\n\n') : briefing,
    told: {
      tools: fingerprint(toolsSaid(opts)),
      instructions: fingerprint(
        [...(opts.whose ? [opts.whose] : []), standing, extra].join('\n\n'),
      ),
      notes: fingerprint(notes),
    },
  }
}

/** Where Tade's own tools are declared: `tools-extension.ts` and the files it gathers from. */
const HERE = fileURLToPath(new URL('.', import.meta.url))

/**
 * Every tool it is handed, as what declares them: the files Tade's own are
 * written in, the extensions' listed for this run, and the ones it wrote for
 * itself.
 *
 * The source, not `orchestratorTools()`: that is agent-side code, kept out of
 * the window's process (`index.ts`), and it reads the list of extension tools
 * from whatever environment Tade was opened in. A change to a comment there
 * reads as a change to the tools, which costs a harness that pins one
 * compaction and costs any other nothing.
 */
function toolsSaid(opts: TellingInput): string {
  const read = (path: string) => {
    try {
      return readFileSync(path, 'utf8')
    } catch {
      // Not there is no tools, which is what the harness gets too.
      return ''
    }
  }
  const own = readdirSync(HERE)
    .filter((name) => /^tools-.*\.ts$/.test(name))
    .sort()
    .map((name) => read(`${HERE}${name}`))
  const listed = opts.extensions?.extras.tools ? read(opts.extensions.extras.tools) : ''
  return JSON.stringify([own, listed, opts.written ?? []])
}

/**
 * The personas worth another look, as the briefing says them: counts, and
 * what it may do about them — propose a better one and decide it itself, or
 * leave it. Nothing when there are none.
 */
export function personasSaid(lines: readonly string[]): string | null {
  if (lines.length === 0) return null
  return [
    'Personas whose tasks keep having their briefs rewritten, over the last 30 days:',
    ...lines.map((line) => `- ${line}`),
    'Where a better brief would have saved those rewrites, propose it with tade_persona_propose and decide it yourself with tade_persona_decide; where the rewrites were the work changing rather than the brief being wrong, leave it. tade_personas has the whole record.',
  ].join('\n')
}
