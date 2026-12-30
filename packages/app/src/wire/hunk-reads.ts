import type { Shell } from '@tade/checks-core'
import { HUNK_READ_MOST, type HunksSaid, hunksFrom, noHunks } from '@tade/protocol/hunks'
import { READ_MOST } from '@tade/protocol/place'
import { gitBytes } from '@tade/status'
import { cleanPiece, TREE_WHYS, TreePath } from '@tade/web'
import type { WebHunkReads } from '@tade/web/reads'
import { languageOf } from '../highlight.ts'
import { diffSpans, framed, spansThatFit } from '../spans.ts'
import { measuredFrom, PLAIN, placesOnly, type TreesHeld, treeAt, within } from './web-trees.ts'

// One file's diff in a task's work as hunks, as `tade/1` reads them (`hunks`,
// `@tade/protocol`'s `hunks.ts`): **the diff this machine's own side reads of
// that file** — from where the task branched to its tree as it stands, a file
// git never heard of all new (the window's `diffAt`, the Desk's `diff`) — with
// git's own options only (`PLAIN`: no external diff, no textconv), read no
// further than `HUNK_READ_MOST`, and every line the Desk's cleaning would
// change withheld whole (`cleanPiece`, where this machine keeps things too).
//
// **A task in a box works on its node**, so its diff is read in the box, by a
// line its shell runs there, as a peek reads its checkout (`peek-said.ts`);
// nothing of the box's tree is read here. A task in the project's shared
// checkout has no changes of its own — what is not committed there is
// nobody's — and says so, as the Desk does. A project named alone is its own
// checkout (`sides`): what it holds since its last commit, as CHANGES lists it.
//
// **Coloured as the TUI colours the file** (`spans.ts`): what is there now as the new file, what
// was taken out as the old one, as many lines as fit a frame; `serve.ts` takes them off for a
// device whose hello did not say `spans`.

/** How long a line in a box that reads one file's diff may take. */
const BOX_LINE_MS = 15_000

/** Why a task's diff is not read: it shares the checkout, where what is not committed is nobody's. */
export const SHARED_HUNKS =
  'it works in the project’s shared checkout, where what is not committed is nobody’s'

/** What of the window's trees a hunk is read through: where each tree is, and what is cleaned out. */
export type HunkHeld = Pick<TreesHeld, 'config' | 'live' | 'known' | 'places'>

/** What reading a hunk needs beside the window's trees: a box, where the task's agent works in one. */
export interface HunkDoors {
  held: () => HunkHeld | undefined
  /** A shell in a task's box, in its checkout; null where none holds it. Absent: no task here is in one. */
  inBox?: (task: string) => Promise<Shell | null>
  /** The branch a task's changes are counted from, for a box. */
  baseOf?: (task: string) => string | null
}

/** The protocol's `hunks` read over this machine's own trees. */
export function hunkReads(doors: HunkDoors): WebHunkReads {
  return {
    async of(task, path, was) {
      const said = (why: string) => JSON.stringify(noHunks(path, was, why))
      if (!TreePath.safeParse(path).success || (was !== null && !TreePath.safeParse(was).success))
        return said('that is not a file’s path inside its tree')
      const project = task.split('/')[0] ?? ''
      // A project by its name alone is its own checkout (`sides`): what it holds uncommitted, never a box's.
      const own = !task.includes('/')
      if (doors.inBox !== undefined && !own) {
        const shell = await doors.inBox(task).catch((err: Error) => err)
        if (shell instanceof Error) return said(`its box could not be found: ${shell.message}`)
        if (shell !== null)
          return JSON.stringify(colouredHunks(await inBox(shell, doors, task, path, was)))
      }
      const held = doors.held()
      if (held === undefined) return said(TREE_WHYS.off)
      const tree = await treeAt(held, { project, task: own ? '' : task })
      if (tree === null) return said(TREE_WHYS.none)
      if (tree.head.shared) return said(SHARED_HUNKS)
      const since = await measuredFrom(tree)
      const paths = [path, ...(was === null ? [] : [was])].map((one) => `:(top,literal)${one}`)
      const tracked = await gitBytes(tree.root, ['diff', '-M', ...PLAIN, since, '--', ...paths], {
        from: 0,
        length: HUNK_READ_MOST + 1,
      })
      let diff = tracked.ok ? tracked.bytes : null
      if (diff !== null && diff.length === 0) {
        // Nothing from `git diff` is a file git tracks that nobody changed, or one it never heard of.
        const known = await gitBytes(
          tree.root,
          ['ls-files', '--error-unmatch', '--', `:(top,literal)${path}`],
          { from: 0, length: 1 },
          { exits: [0] },
        )
        const real = known.ok ? null : await within(tree.root, path)
        if (real !== null) {
          const added = await gitBytes(
            tree.root,
            ['diff', ...PLAIN, '--no-index', '--', '/dev/null', path],
            { from: 0, length: HUNK_READ_MOST + 1 },
            { exits: [0, 1] },
          )
          diff = added.ok ? added.bytes : null
        }
      }
      if (diff === null) return said(TREE_WHYS.unread)
      const places = held.places(own ? '' : task)
      return JSON.stringify(
        colouredHunks(
          hunksOf(diff, { path, was }, held.known(), (words) =>
            placesOnly(words, tree.root, places),
          ),
        ),
      )
    },
  }
}

/** A diff's bytes as hunks: read no further than `HUNK_READ_MOST`, and cleaned as the Desk cleans a piece. */
function hunksOf(
  bytes: Uint8Array,
  of: { path: string; was: string | null },
  known: readonly string[],
  shown: (words: string) => string = (words) => words,
): HunksSaid {
  const cut = bytes.length > HUNK_READ_MOST
  const text = Buffer.from(bytes.subarray(0, HUNK_READ_MOST)).toString('utf8')
  return hunksFrom(
    text,
    { ...of, cut },
    (whole) => cleanPiece({ before: '', piece: whole, after: '' }, known).text,
    shown,
  )
}

/** Quoted for `sh`, whatever it says. */
const quoted = (text: string) => `'${text.replaceAll("'", `'\\''`)}'`

/** One file's diff read in a task's box: the same diff, by the same options, its output bounded there. */
async function inBox(
  shell: Shell,
  doors: HunkDoors,
  task: string,
  path: string,
  was: string | null,
): Promise<HunksSaid> {
  const base = doors.baseOf?.(task) ?? null
  const from = base ? `$(git merge-base HEAD ${quoted(base)} 2>/dev/null || echo HEAD)` : 'HEAD'
  const paths = [path, ...(was === null ? [] : [was])].map((one) => quoted(`:(top,literal)${one}`))
  const most = HUNK_READ_MOST + 1
  const line = [
    `from=${from}`,
    `out=$(git diff -M ${PLAIN.join(' ')} "$from" -- ${paths.join(' ')} 2>/dev/null | head -c ${most})`,
    `if [ -z "$out" ] && ! git ls-files --error-unmatch -- ${quoted(`:(top,literal)${path}`)} >/dev/null 2>&1 && [ -f ${quoted(path)} ]; then git diff ${PLAIN.join(' ')} --no-index -- /dev/null ${quoted(path)} 2>/dev/null | head -c ${most}; else printf '%s' "$out"; fi`,
  ].join('; ')
  const ran = await shell.run(line, { ms: BOX_LINE_MS }).catch((err: Error) => err)
  if (ran instanceof Error) return noHunks(path, was, `its box could not be read: ${ran.message}`)
  if (ran.code !== 0 && ran.code !== 1)
    return noHunks(
      path,
      was,
      ran.timedOut ? 'its box took too long to say its diff' : 'its box could not say its diff',
    )
  const bytes = new TextEncoder().encode(ran.output)
  return hunksOf(bytes, { path, was }, doors.held()?.known() ?? [])
}

/**
 * A file's hunks with the TUI's colours on their lines, as many as fit a read: each hunk coloured
 * on its own, since what lies between two is not sent, and a line too long to send whole plain.
 */
export function colouredHunks(said: HunksSaid, most = READ_MOST): HunksSaid {
  if (said.why !== null || said.binary || said.hunks.length === 0) return said
  const language = languageOf(said.path)
  const base = { ...said, language }
  if (language === null) return base
  const spans: number[][] = []
  for (const hunk of said.hunks) {
    const one = diffSpans(
      hunk.lines.map((line) => ({ kind: line.kind, text: line.cut ? null : line.text })),
      language,
    )
    spans.push(...(one ?? hunk.lines.map(() => [])))
  }
  // Each line names its own `"spans":`, escaped once more in the frame.
  const kept = spansThatFit(spans, framed(base), most, 14)
  if (kept === null) return base
  let at = 0
  return {
    ...base,
    hunks: said.hunks.map((hunk) => ({
      ...hunk,
      lines: hunk.lines.map((line) => {
        const one = kept[at++] ?? []
        return one.length > 0 ? { ...line, spans: one } : line
      }),
    })),
  }
}
