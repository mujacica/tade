import { join } from 'node:path'
import { findSecret, loadConfig } from '@tade/core'
import { COPY, COPY_AT } from '@tade/extension-jev'
import type { ExtensionContext } from '@tade/extensions-core'
import type { Judge } from '@tade/judges-core'
import { makeJudge } from '@tade/workbench/judges'
import type { Point } from './verdict.ts'

// Jev's copy questions, asked of the words a finished UI task put on a screen
// (`COPY`, in Jev's own questions file): does it read as generated, and is
// there more of it than a person needs. Text, cheap, and the half the
// pictures' checker missed in the test (design §10.4).
//
// **A probability alone never holds a task.** A question over its bar becomes a
// point that can't be told, with the question's own words as its evidence and
// the probability beside them: there to read in the verdict, and no red. It
// reads source lines, so it has seen no screen; a screen whose words really are
// too many is the checker's to grade, from its picture. One under its bar, a
// judge with no key or a judge that fails adds nothing and takes nothing away.
//
// The key is Jev's: `$TYPESAFE_API_KEY`, else what Jev has in the config.

/** The text a person reads, out of added source lines: what is between tags and in quotes. */
export function wordsIn(added: string): string {
  const pieces: string[] = []
  // Between tags: `>Plans for every team<`.
  for (const match of added.matchAll(/>([^<>{}\n]{3,})</g)) pieces.push(match[1] ?? '')
  // Quoted strings with a space in them, which identifiers and classes rarely have.
  for (const match of added.matchAll(/(['"`])((?:(?!\1)[^\n\\]){8,})\1/g)) {
    const said = match[2] ?? ''
    if (
      /\s/.test(said) &&
      /[a-z]{3}/i.test(said) &&
      !/[{};=]|^\s*[.#]?[\w-]+(\s+[.#]?[\w-]+)*\s*$/.test(said)
    ) {
      pieces.push(said)
    }
  }
  return [...new Set(pieces.map((one) => one.trim()).filter(Boolean))].join('\n')
}

/** Jev's key, as Jev reads it: the environment, then its own setting in this home's config. */
async function jevKey(ctx: Pick<ExtensionContext, 'env' | 'home'>): Promise<string | null> {
  const env = findSecret({
    settings: {},
    key: 'key',
    env: ctx.env,
    variables: ['TYPESAFE_API_KEY'],
  })
  if (env) return env.value
  const read = await loadConfig(join(ctx.home, 'config.yaml'))
  if (!read.ok) return null
  return findSecret({ settings: read.config.extensions.jev, key: 'key', env: {} })?.value ?? null
}

/** The points Jev adds about the words, or none. Never throws: no judge is no points, said in them. */
export async function copyPoints(
  ctx: Pick<ExtensionContext, 'env' | 'home' | 'fetch' | 'settings' | 'outside'>,
  /** Whose words they are: who they may be sent to is asked about it. */
  project: string,
  added: string,
  /** Who answers: Jev on its key unless a caller hands one (a test's table). */
  given?: Judge,
): Promise<Point[]> {
  if (ctx.settings.copy === false) return []
  const text = wordsIn(added)
  if (text.trim() === '') return []
  let judge = given
  if (!judge) {
    const key = await jevKey(ctx)
    if (!key) return []
    judge = makeJudge('jev', { key, fetch: ctx.fetch }, ctx.outside)
  }
  const words = (text.match(/\S+/g) ?? []).length
  let answers: Awaited<ReturnType<typeof judge.ask>>['answers']
  try {
    answers = (
      await judge.ask({
        state: { added_text: text, words },
        questions: COPY,
        about: { projects: [project] },
      })
    ).answers
  } catch (err) {
    return [
      {
        id: 'copy',
        point: 'the words on the screen',
        grade: "can't tell",
        evidence:
          `Jev could not be asked: ${err instanceof Error ? err.message : String(err)}`.slice(
            0,
            200,
          ),
      },
    ]
  }
  const out: Point[] = []
  for (const question of COPY) {
    const answer = answers[question.id]
    if (answer?.kind !== 'yes-no' || answer.probability < COPY_AT) continue
    out.push({
      id: question.id,
      point: 'the words on the screen',
      grade: "can't tell",
      evidence: `Jev says ${answer.probability.toFixed(2)} to "${question.ask}"`,
    })
  }
  return out
}
