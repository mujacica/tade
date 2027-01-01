import { randomUUID } from 'node:crypto'
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { EventInput } from '@tade/core/events'
import { serversForgottenSpool } from '@tade/core/home'
import { rename } from '@tade/core/rename'
import { EventLog } from './events.ts'
import { HomeBusyError, lockHome } from './lock.ts'

// A linked Tade Server forgotten on this machine (`tade server unlink`, and
// Forget on its name in the window), written down as `server_unlinked`.
//
// **One writer numbers the journal** (`config-changes.ts` makes the argument),
// so a terminal that forgets a server while a window holds the home puts the
// line in a spool, and the window writes it down on its beat — which is also
// how that window learns to drop the server's tabs, since the folder it read
// them from is gone. Where nobody holds the home, the terminal takes the lock
// and writes it itself. A spool file is the whole of one line, renamed into
// place once complete, and taken away only once it is in the journal.

/** One server forgotten here, as its `server_unlinked` line says it. */
export interface Forgotten {
  /** What this machine called it: the folder under `servers/` it was kept in. */
  server: string
  url: string
  /** This machine's device there. */
  device: string
  /** `window` or `cli`. */
  by: string
  /** What the server said: it let the device go, knew none, or could not be asked. */
  letGo: 'left' | 'gone' | 'unsure'
  /** Why it could not be asked, where it could not. */
  why?: string
  /** When it was forgotten, in this machine's clock. */
  at: number
}

/** The journal line a server forgotten here is. */
export function forgottenLine(one: Forgotten): EventInput {
  return {
    type: 'server_unlinked',
    detail: {
      server: one.server,
      url: one.url,
      device: one.device,
      by: one.by,
      letGo: one.letGo,
      ...(one.why !== undefined ? { why: one.why } : {}),
      at: one.at,
    },
  }
}

/**
 * Write a forgotten server down in this home's journal: now, holding the lock,
 * where nobody holds the home — `'journal'` — or on the next beat of the window
 * that does — `'spool'`. Throws where it could be neither.
 */
export async function recordForgotten(home: string, one: Forgotten): Promise<'journal' | 'spool'> {
  const dir = serversForgottenSpool(home)
  await mkdir(dir, { recursive: true, mode: 0o700 })
  const file = join(dir, `${one.at}-${one.server}.json`)
  const draft = join(dir, `.${randomUUID()}.draft`)
  await writeFile(draft, JSON.stringify(one), { mode: 0o600 })
  await rename(draft, file)
  let lock: Awaited<ReturnType<typeof lockHome>>
  try {
    lock = await lockHome(home)
  } catch (err) {
    if (err instanceof HomeBusyError) return 'spool'
    throw err
  }
  try {
    const log = await EventLog.open({ path: join(home, 'events.jsonl') })
    try {
      const { trouble } = await foldForgotten(home, (line) => log.append(line))
      if (trouble !== null) throw new Error(`${trouble}; it waits in ${dir} for the next window`)
    } finally {
      await log.close()
    }
  } finally {
    await lock.release()
  }
  return 'journal'
}

/**
 * Append every forgotten server waiting in the spool to the journal its caller
 * holds, oldest first, each file taken away once its line is written. Never
 * throws: what stopped it is handed back, and what was not written stays for
 * the next fold. What was written is handed back too, so a window drops those
 * servers. A spool that is not there costs one look at a directory.
 */
export async function foldForgotten(
  home: string,
  append: (line: EventInput) => Promise<unknown>,
): Promise<{ taken: Forgotten[]; trouble: string | null }> {
  const dir = serversForgottenSpool(home)
  const taken: Forgotten[] = []
  let names: string[]
  try {
    names = (await readdir(dir)).filter((name) => !name.startsWith('.') && name.endsWith('.json'))
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return { taken, trouble: null }
    return { taken, trouble: `could not read ${dir}: ${String(err)}` }
  }
  for (const name of names.sort()) {
    const file = join(dir, name)
    try {
      const one = forgottenFrom(await readFile(file, 'utf8'))
      if (one === null) {
        // Not one Tade spooled: said, and set aside rather than read again every beat.
        await append({
          type: 'warning',
          detail: {
            message: `${file} is not a forgotten server Tade spooled, so nothing in it was written down; it is kept as ${name}.unread`,
          },
        })
        await rename(file, `${file}.unread`)
        continue
      }
      await append(forgottenLine(one))
      await rm(file, { force: true })
      taken.push(one)
    } catch (err) {
      return { taken, trouble: `could not write down ${file}: ${String(err)}` }
    }
  }
  return { taken, trouble: null }
}

/** A spool file read back, or null where it is not one this file wrote. */
function forgottenFrom(text: string): Forgotten | null {
  let raw: Record<string, unknown>
  try {
    raw = JSON.parse(text) as Record<string, unknown>
  } catch (err) {
    // Not JSON is not one of ours, and is set aside and said by the fold; anything else throws.
    if (err instanceof SyntaxError) return null
    throw err
  }
  if (typeof raw !== 'object' || raw === null) return null
  const { server, url, device, by, letGo, why, at } = raw
  if (typeof server !== 'string' || typeof url !== 'string' || typeof device !== 'string')
    return null
  if (typeof by !== 'string' || typeof at !== 'number') return null
  if (letGo !== 'left' && letGo !== 'gone' && letGo !== 'unsure') return null
  return {
    server,
    url,
    device,
    by,
    letGo,
    ...(typeof why === 'string' ? { why } : {}),
    at,
  }
}
