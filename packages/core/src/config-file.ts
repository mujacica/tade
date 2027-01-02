import { mkdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import {
  type Document,
  isMap,
  isScalar,
  parseDocument,
  parse as parseYaml,
  YAMLParseError,
} from 'yaml'
import type { z } from 'zod'
import { accountUseWarnings } from './account-use.ts'
import { awayProblems } from './away.ts'
import { companyWarnings } from './companies.ts'
import { type Config, ConfigSchema } from './config.ts'
import { allowWarnings } from './given.ts'
import { dropGone } from './gone.ts'
import { defaultConfigPath } from './home.ts'
import { linkRowWarnings } from './link-rows.ts'
import { linkWarnings } from './links.ts'
import { nameThisMachine } from './machine-name.ts'
import { tadeHeld } from './orchestrators.ts'
import { ownSignInWarnings } from './own-sign-in.ts'
import { narrowSync } from './private.ts'
import { pushProblems } from './project.ts'
import { renameSync } from './rename.ts'

// The file `ConfigSchema` is read out of and written back to. Its own file
// because the schema is the half that grows with every setting anybody adds,
// and this half needs nothing of it but its name.

export interface ConfigIssue {
  /** Dotted path to the offending key, e.g. `workspace.driver`. Empty for file-level errors. */
  path: string
  message: string
}

export type ConfigResult =
  | {
      ok: true
      config: Config
      path: string
      exists: boolean
      warnings: string[]
      /** Dotted paths of the keys this Tade has no setting for, dropped and said in `warnings`. */
      unknown: string[]
    }
  | {
      ok: false
      path: string
      issues: ConfigIssue[]
      /**
       * The file is there and could not be read — not ours to read, a folder —
       * so nothing is known of whether it is valid (`configRefused`).
       */
      unreadable?: true
    }

/**
 * What a command says when it cannot go on without the config. A file that
 * could not be read is said as unreadable, never as invalid: run as another
 * Unix user, "invalid config" sent somebody looking for a typo in a file
 * they were not allowed to open.
 */
export function configRefused(result: Extract<ConfigResult, { ok: false }>): string {
  if (result.unreadable) return `${result.path}: ${result.issues[0]?.message ?? 'cannot read it'}`
  return `${result.path}: invalid config (run \`tade config --check\`)`
}

/**
 * What is said of a key this Tade has no setting for. Two things write one:
 * a hand that misspelt a setting, and a newer Tade — its CLI writing the
 * file while a window on this one holds the home.
 */
export function unknownSays(path: string): string {
  return `${path} is ignored: this Tade has no such setting — a newer Tade may have written it, or it is misspelt`
}

/**
 * `boxed`: whoever reads it starts every agent in a box (a Tade Server's held
 * Tade), where each works on a branch of its own whatever a project says.
 */
export interface ReadFor {
  boxed?: boolean
}

export function parseConfig(text: string, path = '<inline>', read: ReadFor = {}): ConfigResult {
  let raw: unknown
  try {
    raw = parseYaml(text) ?? {}
  } catch (err) {
    const message = err instanceof YAMLParseError ? err.message : String(err)
    return { ok: false, path, issues: [{ path: '', message: `invalid YAML: ${message}` }] }
  }
  const warnings = dropGone(raw)
  // A key this Tade has no setting for is dropped and said, like one that is
  // gone, rather than refusing the file: a newer Tade's CLI writing a key of
  // its own took away every setting from a window on this one holding the
  // home, and every change in its Settings after it. A typo is still named by
  // its dotted path here, and `tade config --check` still fails on it.
  const unknown: z.core.$ZodIssue[] = []
  let parsed = ConfigSchema.safeParse(raw)
  // Each round can only take keys away, and a parent refused for its own value
  // hides what is under it, so it stops when a round finds none.
  for (let round = 0; !parsed.success && round < 8; round++) {
    const found = parsed.error.issues.filter((i) => i.code === 'unrecognized_keys')
    if (found.length === 0 || !found.every((i) => dropKeys(raw, i))) break
    unknown.push(...found)
    parsed = ConfigSchema.safeParse(raw)
  }
  if (!parsed.success) {
    return {
      ok: false,
      path,
      issues: [...parsed.error.issues, ...unknown].map((i) => ({
        path: issuePath(i),
        message: i.message,
      })),
    }
  }
  const unknownPaths = unknown.flatMap((i) => issuePath(i).split(', '))
  warnings.push(...unknownPaths.map(unknownSays))
  // A push mode that cannot mean what it says is said here rather than
  // refused: it resolves to pushing nothing, and refusing the file would take
  // away everything else somebody wrote in it.
  warnings.push(...pushProblems(parsed.data, read.boxed === true))
  // The away view's own keys that are on and cannot mean what they say, said
  // the same way and for the same reason: a setting Tade accepts and ignores
  // is worse than one it does not have.
  warnings.push(...awayProblems(parsed.data.surfaces.web))
  // What would run as an own sign-in that is off. Said rather than refused: a
  // file refused is a window on the defaults, whose own sign-in is on.
  warnings.push(...ownSignInWarnings(parsed.data))
  // A link that does not do what it reads like, and what links decide instead of it.
  warnings.push(...linkWarnings(parsed.data), ...linkRowWarnings(parsed.data))
  warnings.push(...allowWarnings(parsed.data))
  warnings.push(...companyWarnings(parsed.data))
  // Nothing said of who something runs as, once there is more than one it could be.
  warnings.push(...accountUseWarnings(parsed.data))
  // Tade on an account that may not carry what it hears of, before the send that would be refused.
  const held = tadeHeld(parsed.data)
  if (held !== null) warnings.push(`orchestrator.account: ${held}`)
  return { ok: true, config: parsed.data, path, exists: true, warnings, unknown: unknownPaths }
}

/**
 * Write one setting back into the file as a document, not as data: parsing to
 * an object and printing it again loses every comment in the file, and the
 * file belongs to whoever wrote those comments.
 */
export function writeSetting(
  path: string,
  key: string,
  value:
    | string
    | number
    | boolean
    | readonly (string | Readonly<Record<string, unknown>>)[]
    | Readonly<Record<string, unknown>>
    | undefined,
): void {
  // A credential is written here like anything else. It used to be refused —
  // the config was "a file people read out loud" — which sent every key to the
  // keychain, where it could not be read back, checked or copied. The file is
  // `0600` (`ownerOnly`), which keeps it from other people and not from the
  // agents you run, which can read it (`KEYS_AND_AGENTS`).
  let text = ''
  try {
    text = readFileSync(path, 'utf8')
  } catch {
    // No file yet: this starts it.
  }
  // A plain `Document`, not a parsed one, so a `null` file's contents can be replaced by a mapping.
  const doc: Document = parseDocument(text)
  const at = key.split('.')
  // `workers.sizes.<size>` may be written as a bare string (`small: openrouter/…`)
  // in an existing file. Writing one of its fields (`thinking`, `provider`,
  // `account`, `model`) promotes that string to `{ model: … }` in place so no
  // existing choice is lost; deleting `model` off a bare string deletes the size.
  const sizeField = at.length === 4 && at[0] === 'workers' && at[1] === 'sizes'
  const sizeParent = sizeField ? at.slice(0, 3) : null
  const existingSize = sizeParent ? doc.getIn(sizeParent, true) : undefined
  // Taking away what is not there is nothing to do: `deleteIn` throws on a
  // path whose parents are missing, which made `tade accounts use claude-code`
  // fail on a machine that never chose another account for it.
  //
  // Nor is anything written for it: an empty document prints as `null`, and a
  // file holding `null` is one no later `setIn` can set into ("Expected a YAML
  // collection") — what unsetting a key on a home with no config left behind.
  if (value === undefined || value === '') {
    if (sizeParent && isScalar(existingSize) && typeof existingSize.value === 'string') {
      if (at[3] !== 'model') return
      doc.deleteIn(sizeParent)
    } else {
      if (!doc.hasIn(at)) return
      doc.deleteIn(at)
      if (sizeParent) {
        const left = doc.getIn(sizeParent, true)
        if (isMap(left) && left.items.length === 0) doc.deleteIn(sizeParent)
      }
    }
  } else {
    // A file that is only `null` (or a comment and `null`), as that wrote,
    // is an empty mapping to set into.
    if (isScalar(doc.contents) && doc.contents.value === null) {
      const empty = doc.createNode({})
      empty.commentBefore = doc.contents.commentBefore
      doc.contents = empty
    }
    if (sizeParent && isScalar(existingSize) && typeof existingSize.value === 'string') {
      doc.setIn(sizeParent, doc.createNode({ model: existingSize.value }))
    }
    doc.setIn(at, typeof value === 'object' ? doc.createNode(value) : value)
  }
  // A home nothing has written yet — `tade web on` on a new box before setup —
  // is made here rather than an ENOENT out of a stack trace.
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
  ownerOnly(path, doc.toString())
}

/**
 * Keep the config from other people: where somebody's projects are, which
 * Sentry they watch, a DSN anybody holding it could send events to, and the
 * keys they pasted in. `0600` is the whole of what that buys — the agents they
 * run run as them and can read it like any other file of theirs, which is said
 * where somebody is deciding (`KEYS_AND_AGENTS`). One that was already there
 * keeps whatever the owner may do with it and loses what everybody else could.
 *
 * Written whole beside it and renamed over, so a crash mid-write leaves the old
 * file rather than half of the new one, and the new text is never readable by
 * anybody else: `mode` on a write only applies to a file being made, so writing
 * in place into a `0644` config held the new key world-readable until it was
 * narrowed afterwards. A symlinked config — kept in somebody's dotfiles — is
 * written through, never replaced by a file.
 */
function ownerOnly(path: string, text: string): void {
  let target = path
  let mode = 0o600
  try {
    target = realpathSync(path)
    mode = statSync(target).mode & 0o700
  } catch {
    // No file yet: it is made `0600`.
  }
  const temp = `${target}.${process.pid}.tmp`
  rmSync(temp, { force: true })
  try {
    writeFileSync(temp, text, { mode, flag: 'wx' })
    narrowSync(temp, mode)
    renameSync(temp, target)
  } catch (err) {
    rmSync(temp, { force: true })
    throw err
  }
}

/** Load config from disk. A missing file is not an error: defaults apply. */
export async function loadConfig(
  path = defaultConfigPath(),
  read: ReadFor = {},
): Promise<ConfigResult> {
  const loaded = await readConfig(path, read)
  // What this machine is called is the file's, the moment it is read: every
  // `machineLabel` after this reads it, and nothing holds a copy (`machine-name.ts`).
  if (loaded.ok) nameThisMachine(loaded.config.machine.name)
  return loaded
}

async function readConfig(path: string, read: ReadFor): Promise<ConfigResult> {
  let text: string
  try {
    text = await readFile(path, 'utf8')
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
      return {
        ok: true,
        config: ConfigSchema.parse({}),
        path,
        exists: false,
        warnings: [],
        unknown: [],
      }
    }
    return { ok: false, path, issues: [{ path: '', message: cannotRead(err) }], unreadable: true }
  }
  return parseConfig(text, path, read)
}

/** Why a config that is there could not be read, in words that say what to do. */
function cannotRead(err: unknown): string {
  const code = (err as NodeJS.ErrnoException).code
  if (code === 'EACCES' || code === 'EPERM')
    return `cannot read it: permission denied (${code}) — run this as a user who may read it, or check its owner and mode`
  if (code === 'EISDIR') return 'cannot read it: it is a folder, not a file (EISDIR)'
  return `cannot read it: ${err instanceof Error ? err.message : String(err)}`
}

/**
 * Take the keys one `unrecognized_keys` issue names out of what was parsed.
 * False where its path does not lead to an object, which is then left to be
 * refused as it was.
 */
function dropKeys(raw: unknown, issue: z.core.$ZodIssue): boolean {
  if (issue.code !== 'unrecognized_keys') return false
  let node = raw
  for (const at of issue.path) {
    if (typeof node !== 'object' || node === null) return false
    node = (node as Record<PropertyKey, unknown>)[at as PropertyKey]
  }
  if (typeof node !== 'object' || node === null || Array.isArray(node)) return false
  for (const key of issue.keys) delete (node as Record<string, unknown>)[key]
  return true
}

function issuePath(issue: z.core.$ZodIssue): string {
  const segments = [...issue.path]
  // Unrecognized keys report their names separately from the path.
  if (issue.code === 'unrecognized_keys') {
    return issue.keys.map((k) => [...segments, k].join('.')).join(', ')
  }
  return segments.map(String).join('.')
}
