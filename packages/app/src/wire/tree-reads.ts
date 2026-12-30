import {
  TREE_CHECKS_MOST,
  TREE_COMMENT_MOST,
  TREE_COMMENTS_MOST,
  TREE_FAILING_MOST,
  TREE_FILES_MOST,
  TREE_FINDINGS_MOST,
  TREE_REVIEWS_MOST,
  TREE_SAID,
  TREE_SOURCE_LINES_MOST,
  TREE_THREADS_MOST,
  TREE_WORDS_MOST,
  type TreeKindSaid,
  type TreePieceSaid,
  type TreeSourceSaid,
  treeAsked,
} from '@tade/protocol/trees'
import {
  NOTHING,
  TREE_WHYS,
  type TreeAnswers,
  type TreeKind,
  type TreePiece,
  type TreeWanted,
  treeWanted,
  type WebTrees,
} from '@tade/web'
import type { WebTreeReads } from '@tade/web/reads'
import { languageOf } from '../highlight.ts'
import { framed, linesSpans } from '../spans.ts'

// What a project's work has come to, as `tade/1` reads it (`tree`, `trees`,
// `@tade/protocol`'s `trees.ts`): **the very halves this machine's away view
// answers `GET /api/tree/:kind` with** (`web-trees.ts`, `web-reviews.ts`) —
// asked with the route's own query through the route's own parser
// (`treeWanted`), cleaned there of keys and of where this machine keeps things —
// said in the protocol's words and fitted to one frame. Nothing here runs git,
// reads a log or asks a forge itself.
//
// **Fitted, never wrong**: a list keeps its first rows and says where the next
// page starts, as the page's own reader carries on (`from` + rows); a piece of a
// log or a patch is cut at a line's end and says the lines of the machine's
// piece already sent (`next.skip`), so asking again from there carries on where
// this one stopped. A line too long for a frame is cut and counted (`cut`).
//
// **All of a file, to be edited** (`source`), comes a run of whole lines at a time, never a line
// cut: what is saved is all of it. Each run says the blob id of the writing it is of (`was`), and
// one asked with another's is `moved`. Its lines carry the TUI's colours, the file coloured whole
// so a comment that opens on one run is still a comment on the next.

/** What a frame holds besides a piece's words: the rest of its answer, and the frame around it. */
const AROUND = 2 * 1024

/** The protocol's `tree` read over this machine's own trees half. */
export function treeReads(half: () => WebTrees | undefined): WebTreeReads {
  return {
    async read(task, query, most) {
      const asked = treeAsked({ task, query, n: null })
      if (asked === null) return null
      // `skip` is the protocol's, never the route's: the lines of a piece already sent.
      const skip = asked.rest.get('skip') ?? '0'
      if (!/^\d{1,9}$/.test(skip) || asked.rest.getAll('skip').length > 1) return null
      if (asked.kind !== 'log' && asked.kind !== 'patch' && asked.rest.has('skip')) return null
      // `from` and `was` are the protocol's on `source`: the line a run starts at, and the writing.
      const from = asked.rest.get('from') ?? '0'
      const was = asked.rest.get('was') ?? ''
      if (asked.kind === 'source') {
        if (!/^\d{1,9}$/.test(from) || asked.rest.getAll('from').length > 1) return null
        if (!/^(?:[0-9a-f]{40,64})?$/.test(was) || asked.rest.getAll('was').length > 1) return null
      }
      const rest = new URLSearchParams(asked.rest)
      rest.delete('skip')
      if (asked.kind === 'source') {
        rest.delete('from')
        rest.delete('was')
      }
      rest.set('project', asked.project)
      if (asked.task !== '') rest.set('task', asked.task)
      const wanted = treeWanted(asked.kind, rest)
      if (wanted === null) return null
      const trees = half()
      const answer =
        trees === undefined ? NOTHING[asked.kind]('off') : await read(trees, asked.kind, wanted)
      if (asked.kind === 'source')
        return JSON.stringify(
          sourceSaid(answer as TreeAnswers['source'], { from: Number(from), was }, most),
        )
      return JSON.stringify(said(asked.kind, answer, Number(skip), most))
    },
  }
}

// One call per kind keeps `TreeWanted<K>` and `TreeAnswers[K]` tied together for the compiler.
function read<K extends TreeKind>(
  trees: WebTrees,
  kind: K,
  wanted: TreeWanted<K>,
): Promise<TreeAnswers[K]> {
  return trees.read(kind, wanted)
}

/** A why in the page's words, cut to what the protocol carries; null stays null. */
function whyOf(why: string | null): string | null {
  if (why === null) return null
  return (TREE_WHYS[why as keyof typeof TREE_WHYS] ?? why).slice(0, 300)
}

/** An answer in the protocol's words, within its caps and one frame, or why it could not be. */
export function said(kind: TreeKindSaid, answer: unknown, skip: number, most: number): unknown {
  const out = shaped(kind, answer, skip, most)
  const checked = TREE_SAID[kind].safeParse(out)
  if (checked.success) return checked.data
  // Something the machine read that the protocol cannot carry: said, never sent half-checked.
  const none = shaped(kind, NOTHING[kind]('that could not be said to a device'), 0, most)
  return TREE_SAID[kind].parse(none)
}

function shaped(kind: TreeKindSaid, answer: unknown, skip: number, most: number): unknown {
  switch (kind) {
    case 'log':
    case 'patch':
      return pieceSaid(answer as TreePiece, skip, most)
    case 'source':
      return sourceSaid(answer as TreeAnswers['source'], { from: skip, was: '' }, most)
    case 'reviews': {
      const page = answer as TreeAnswers['reviews']
      const rows = page.reviews.slice(0, TREE_REVIEWS_MOST).map((one) => ({
        ...one,
        title: one.title.slice(0, 1_000),
        blocked: one.blocked.slice(0, 300),
      }))
      return shrink(
        { ...page, reviews: rows, more: page.reviews.length - rows.length, why: whyOf(page.why) },
        'reviews',
        most,
        (out, dropped) => ({ ...out, more: out.more + dropped }),
      )
    }
    case 'review': {
      const page = answer as TreeAnswers['review']
      const comment = <C extends { body: string }>(one: C) => ({
        ...one,
        body: one.body.slice(0, TREE_COMMENT_MOST),
        cut: Math.max(0, one.body.length - TREE_COMMENT_MOST),
      })
      const out = {
        ...page,
        review:
          page.review === null
            ? null
            : { ...page.review, title: page.review.title.slice(0, 1_000) },
        verdicts: page.verdicts.slice(0, TREE_COMMENTS_MOST),
        checks: page.checks
          .slice(0, TREE_CHECKS_MOST)
          .map((one) => ({ ...one, summary: one.summary.slice(0, 1_000) })),
        files: page.files.slice(0, TREE_FILES_MOST),
        threads: page.threads.slice(0, TREE_THREADS_MOST).map((one) => ({
          ...one,
          comments: one.comments.slice(0, TREE_COMMENTS_MOST).map(comment),
          more: Math.max(0, one.comments.length - TREE_COMMENTS_MOST),
        })),
        // The newest, as the page keeps them: newest last.
        remarks:
          page.remarks === null ? null : page.remarks.slice(-TREE_COMMENTS_MOST).map(comment),
        older: page.older || (page.remarks?.length ?? 0) > TREE_COMMENTS_MOST,
        unmerged: page.unmerged.slice(0, 1_000),
        why: whyOf(page.why),
      }
      // Its conversations go first, then its files, from the far end: a device asks on from `from`.
      return shrink(shrink(out, 'threads', most), 'files', most)
    }
    case 'checks': {
      const page = answer as TreeAnswers['checks']
      return shrink(
        {
          ...page,
          checks: page.checks.slice(0, TREE_CHECKS_MOST).map((one) => ({
            ...one,
            run: one.run.slice(0, 1_000),
            summary: one.summary.slice(0, 1_000),
            failing: one.failing.slice(0, TREE_FAILING_MOST),
            more: one.more + Math.max(0, one.failing.length - TREE_FAILING_MOST),
          })),
          unread: page.unread.slice(0, 50).map((one) => one.slice(0, 1_000)),
          overruled:
            page.overruled === null
              ? null
              : { ...page.overruled, reason: page.overruled.reason.slice(0, 1_000) },
          why: whyOf(page.why),
        },
        'checks',
        most,
      )
    }
    case 'findings': {
      const page = answer as TreeAnswers['findings']
      return shrink(
        {
          ...page,
          findings: page.findings.slice(0, TREE_FINDINGS_MOST).map((one) => ({
            ...one,
            asked: one.asked.slice(0, 2_000),
            account:
              one.account === null
                ? null
                : { ...one.account, said: one.account.said.slice(0, 2_000) },
          })),
          part: page.part.slice(0, 1_000),
          trouble: page.trouble.slice(0, 1_000),
          why: whyOf(page.why),
        },
        'findings',
        most,
      )
    }
    case 'commit': {
      const page = answer as TreeAnswers['commit']
      return shrink(
        {
          ...page,
          commit:
            page.commit === null
              ? null
              : { ...page.commit, subject: page.commit.subject.slice(0, 400) },
          files: page.files.slice(0, TREE_FILES_MOST),
          why: whyOf(page.why),
        },
        'files',
        most,
      )
    }
  }
}

/** How many bytes an answer is once it rides in a frame: as `readHere` measures it. */
const sized = (value: unknown): number =>
  new TextEncoder().encode(JSON.stringify(JSON.stringify(value))).length

/** Rows dropped from the far end of one list until the answer fits a frame; `dropped` says how many went. */
function shrink<T extends Record<string, unknown>>(
  out: T,
  key: keyof T & string,
  most: number,
  dropped: (out: T, dropped: number) => T = (kept) => kept,
): T {
  const rows = out[key] as unknown[]
  let keep = rows.length
  let fitted = out
  while (keep > 0 && sized(fitted) > most) {
    keep = Math.floor(keep / 2)
    fitted = dropped({ ...out, [key]: rows.slice(0, keep) }, rows.length - keep)
  }
  return fitted
}

/** A line's own bytes inside an answer that rides in a frame: escaped twice, its quotes not its own. */
const lineBytes = (line: string): number => sized(line) - 6

/**
 * One piece of the machine's, past the `skip` lines already sent, cut at a line's end to what one
 * frame holds; a line too long for a frame alone is cut and counted.
 */
export function pieceSaid(piece: TreePiece, skip: number, most: number): TreePieceSaid {
  const lines = piece.words.match(/[^\n]*\n|[^\n]+$/g) ?? []
  const room = Math.max(1_024, most - AROUND)
  let used = 0
  let taken = 0
  const kept: string[] = []
  let cut = 0
  for (const line of lines.slice(skip)) {
    const size = lineBytes(line)
    if (used + size > room || kept.join('').length + line.length > TREE_WORDS_MOST) {
      if (kept.length === 0) {
        // One line past a frame: as much of it as fits, the rest counted.
        let end = Math.min(line.length, TREE_WORDS_MOST)
        while (end > 0 && lineBytes(line.slice(0, end)) > room) end = Math.floor(end * 0.75)
        const high = line.charCodeAt(end - 1)
        if (end > 0 && high >= 0xd800 && high <= 0xdbff) end -= 1
        kept.push(line.slice(0, end))
        cut = line.length - end
        taken = 1
      }
      break
    }
    kept.push(line)
    used += size
    taken += 1
  }
  const all = skip + taken >= lines.length
  return {
    words: kept.join(''),
    from: piece.from,
    skip,
    next: all
      ? piece.next === null
        ? null
        : { from: piece.next, skip: 0 }
      : { from: piece.from, skip: skip + taken },
    before: piece.before,
    bytes: piece.bytes,
    mark: piece.mark.slice(0, 80),
    going: piece.going,
    cut,
    why: whyOf(piece.why),
  }
}

/**
 * A run of a file's whole lines from `at.from`, as many as one frame holds with their colours, and
 * where the next starts; `moved` where `at.was` names another writing of it, and `long line` where
 * one line alone is more than a frame, since a line is never sent cut to be saved.
 */
export function sourceSaid(
  page: TreeAnswers['source'],
  at: { from: number; was: string },
  most: number,
): TreeSourceSaid {
  const head = {
    path: page.path.slice(0, 2_000),
    was: page.why === null ? page.blob : '',
    crlf: page.crlf,
    bytes: page.bytes,
  }
  const none = (why: string | null): TreeSourceSaid => ({
    ...head,
    ...(why === null ? {} : { was: '' }),
    from: at.from,
    lines: [],
    next: null,
    why: whyOf(why),
  })
  if (page.why !== null) return none(page.why)
  if (at.was !== '' && at.was !== page.blob) return none('moved')
  const all = page.text.split('\n')
  if (at.from > all.length) return none('none')
  const language = languageOf(page.path)
  // Coloured whole, once: a comment opened on one run is still one on the next.
  const spans = linesSpans(all, language)
  const room = Math.max(1_024, most - AROUND)
  const lines: string[] = []
  let used = framed({ ...head, from: at.from, lines: [], next: 0, language, spans: [], why: null })
  let n = at.from
  while (n < all.length && lines.length < TREE_SOURCE_LINES_MOST) {
    const line = all[n] ?? ''
    // Its words, escaped twice as they ride, and its colours, which never need escaping.
    const cost = framed(line) - 2 + (spans ? JSON.stringify(spans[n] ?? []).length + 1 : 0) + 4
    if (line.length > TREE_WORDS_MOST || used + cost > room) break
    used += cost
    lines.push(line)
    n += 1
  }
  if (lines.length === 0 && n < all.length) return none('long line')
  return {
    ...head,
    from: at.from,
    lines,
    next: n < all.length ? n : null,
    language,
    ...(spans === null ? {} : { spans: spans.slice(at.from, n) }),
    why: null,
  }
}
