import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { type Persona, parsePersona } from './personas.ts'
import { BUILT_IN_PERSONAS } from './personas-builtin.ts'

// Where personas live: Tade's own (`personas-builtin.ts`), then the ones in
// `<TADE_HOME>/personas/active/<name>.md`, which win — nothing in a repository,
// so no project is touched and none needs an ignore rule.

export interface PersonaDirs {
  root: string
  active: string
}

export function personaDirs(home: string): PersonaDirs {
  const root = join(home, 'personas')
  return {
    root,
    active: join(root, 'active'),
  }
}

/** Something that is there and will not read, named rather than passed over. */
export interface Broken {
  name: string
  /** Where it is, as a person would go and look. */
  where: string
  problems: string[]
}

export interface PersonasRead {
  personas: Map<string, Persona>
  /** Which of them Tade ships, and which the person wrote. */
  source: Map<string, 'built-in' | 'yours'>
  broken: Broken[]
  /** One of yours standing in for one of Tade's, which is allowed and said. */
  overridden: string[]
}

/** The files in one directory with one extension, in a stable order. */
async function filesIn(dir: string, extension: string): Promise<string[]> {
  try {
    return (await readdir(dir))
      .filter((name) => name.endsWith(extension))
      .filter((name) => !name.startsWith('.') && !name.startsWith('_'))
      .sort((a, b) => a.localeCompare(b))
  } catch {
    // No directory is none of them, and nothing is wrong with that.
    return []
  }
}

/**
 * Every persona there is: Tade's own, then the ones in `active/`, which win.
 *
 * A persona of yours standing in for one of Tade's is allowed on purpose —
 * "implementer should always say this here" is the main thing anybody wants —
 * and it is *said* rather than silent. It cannot reach back into anything
 * already made, because a task keeps the words it was made with (`TaskFile.persona`).
 */
export async function readPersonas(home: string): Promise<PersonasRead> {
  const personas = new Map<string, Persona>()
  const source = new Map<string, 'built-in' | 'yours'>()
  const broken: Broken[] = []
  const overridden: string[] = []
  for (const [name, text] of Object.entries(BUILT_IN_PERSONAS)) {
    const read = parsePersona(name, text)
    // A built-in that will not parse is Tade's own bug, and it is named here
    // rather than thrown: one broken persona must not stop the others loading.
    if (!read.ok) broken.push({ name, where: 'built in', problems: read.problems })
    else {
      personas.set(name, read.persona)
      source.set(name, 'built-in')
    }
  }
  const dirs = personaDirs(home)
  for (const file of await filesIn(dirs.active, '.md')) {
    const name = file.slice(0, -'.md'.length)
    const where = join(dirs.active, file)
    let text: string
    try {
      text = await readFile(where, 'utf8')
    } catch (err) {
      broken.push({ name, where, problems: [(err as Error).message] })
      continue
    }
    const read = parsePersona(name, text)
    if (!read.ok) {
      broken.push({ name, where, problems: read.problems })
      continue
    }
    if (source.get(name) === 'built-in') overridden.push(name)
    personas.set(name, read.persona)
    source.set(name, 'yours')
  }
  return { personas, source, broken, overridden }
}
