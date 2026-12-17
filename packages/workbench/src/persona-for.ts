import { personaByOrigin, personaSnapshot, readPersonas, type TaskPersona } from '@tade/core'

// The persona a new task is told as, by where it came from (`personaByOrigin`,
// `@tade/core`): the rule picks a name, and the persona of that name — yours in
// `<TADE_HOME>/personas/active/` where you wrote one, Tade's own otherwise —
// is snapshotted into the task file, so a persona changed later never changes
// what a task already made was told.
//
// Never a reason a task is not made: a persona that will not read, or a name
// nobody has, is a task made without one — what the agent is told is then
// what it was always told, which is the state every task was in before — and
// it is said, as a warning in the journal, never passed over.

/** The persona a task's origin calls for, snapshotted, or none. */
export async function personaFor(
  home: string,
  origin: { by?: string | undefined; kind?: string | undefined; produces?: string | undefined },
  /** Where a persona that could not be had is said: never a reason a task is not made, never silent. */
  warn?: (text: string) => void,
): Promise<TaskPersona | undefined> {
  const chosen = personaByOrigin({
    by: origin.by,
    kind: origin.kind as Parameters<typeof personaByOrigin>[0]['kind'],
    produces: origin.produces,
  })
  if (!chosen) return undefined
  try {
    const persona = (await readPersonas(home)).personas.get(chosen.name)
    if (persona) return personaSnapshot(persona, chosen.why)
    warn?.(
      `${chosen.name}, the persona ${chosen.why}, is not one there is: the task was made without one`,
    )
    return undefined
  } catch (err) {
    warn?.(
      `the personas could not be read (${err instanceof Error ? err.message : String(err)}): the task was made without one`,
    )
    return undefined
  }
}
