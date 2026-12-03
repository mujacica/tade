import type { Patch, Review, ReviewDetail } from '@tade/status'
import {
  cleanAway,
  cleanPiece,
  cleanText,
  NOTHING,
  noTreePiece,
  pieceFrom,
  type ReviewRow,
  type ReviewsPage,
  type ReviewThread,
  reviewRev,
  TREE_PAGES,
  type TreeAnswers,
  type TreePiece,
  type TreeWanted,
} from '@tade/web'

// A project's reviews as a page reads them (`@tade/web`'s `trees.ts`): the list,
// one with its conversations, and what one changes.
//
// **The review extension's own tools are asked**, as anybody here asks them: the
// list is its one shared poll, so a page costs the forge nothing of its own, and
// one review is asked for again only once `KEPT_MS` has gone by.
//
// Everything in one was written by somebody else. It leaves as words: keys out,
// characters that are not text out, and never as an address but the forge's own.

/** How long one review's answer stands before it is asked for again. */
export const KEPT_MS = 20_000
/** How many are kept, the oldest gone first. */
const KEPT = 12

export interface ReviewsHeld {
  config(): { extensions: Record<string, unknown> }
  /** One of the extensions' tools, run as it runs for the orchestrator. Throws in words. */
  call(tool: string, input: Record<string, unknown>): Promise<{ data?: unknown }>
  known(): readonly string[]
  now(): number
}

/** Whether the person's merge setting lets anything merge (`extensions.review.merge`). */
export function mergesIn(config: { extensions: Record<string, unknown> }): boolean {
  const review = config.extensions.review
  return (
    typeof review === 'object' &&
    review !== null &&
    (review as { merge?: unknown }).merge === 'when green and approved'
  )
}

/** Why a review cannot be merged now, in words, or the empty string. Merging asks it again. */
export function unmergedWhy(
  one: Pick<Review, 'state' | 'decision' | 'checks' | 'conflicts'>,
  merges: boolean,
): string {
  if (one.state !== 'open') return one.state === 'draft' ? 'It is a draft.' : `It is ${one.state}.`
  if (!merges) return 'Merging from Tade is off. You turn it on in Settings, under Reviews.'
  if (one.conflicts) return 'It conflicts with what it merges into.'
  if (one.checks === 'failed') return 'Its checks are red.'
  if (one.checks === 'running') return 'Its checks are still running.'
  if (one.checks !== 'passed') return 'No checks have run on it, so Tade does not know.'
  if (one.decision === 'changes requested') return 'Somebody asked for changes.'
  if (one.decision !== 'approved') return 'Nobody has approved it yet.'
  return ''
}

/** What is kept of one ask: the answer, or the ask under way. */
interface Kept<T> {
  at: number
  answer: Promise<T>
}

export class ReviewReads {
  private readonly held: ReviewsHeld
  private readonly details = new Map<string, Kept<ReviewDetail>>()
  private readonly patches = new Map<string, Kept<Patch>>()

  constructor(held: ReviewsHeld) {
    this.held = held
  }

  async reviews({ project }: TreeWanted<'reviews'>): Promise<ReviewsPage> {
    try {
      const got = await this.held.call('review_list', { who: 'both', project })
      const rows = (got.data as (Review & { project: string | null })[]) ?? []
      return {
        ...NOTHING.reviews(null),
        reviews: rows.filter((one) => one.project === project).map((one) => this.row(one)),
        one: 'pull request',
        many: 'pull requests',
      }
    } catch (err) {
      return NOTHING.reviews(this.clean(words(err)))
    }
  }

  async review(wanted: TreeWanted<'review'>): Promise<TreeAnswers['review']> {
    const { project, number, from } = wanted
    let one: ReviewDetail
    try {
      one = await this.detail(project, number)
    } catch (err) {
      return NOTHING.review(this.clean(words(err)))
    }
    // What nobody answered first, each half as the forge has it.
    const threads = [...one.threads].sort((a, b) => Number(a.resolved) - Number(b.resolved))
    const page: ReviewThread[] = []
    for (const thread of threads.slice(from, from + TREE_PAGES.threads)) {
      const comments: ReviewThread['comments'] = []
      for (const said of thread.comments) {
        comments.push({
          by: this.clean(said.by),
          bot: said.bot,
          at: said.at,
          body: (await cleanAway(said.body, this.held.known())).text,
        })
      }
      page.push({
        id: thread.id,
        path: this.clean(thread.path ?? ''),
        line: thread.line,
        resolved: thread.resolved,
        outdated: thread.outdated,
        comments,
      })
    }
    return {
      review: this.row(one),
      verdicts: one.verdicts.map((each) => ({
        by: this.clean(each.by),
        bot: each.bot,
        kind: each.kind,
        at: each.at ?? '',
      })),
      checks: one.checksRan.map((run) => ({
        name: this.clean(run.check),
        state: run.state,
        summary: this.clean(run.summary ?? ''),
        url: run.where.kind === 'forge' ? address(run.where.url ?? '') : '',
      })),
      files: one.files.map((each) => ({
        path: each.path,
        was: '',
        what: 'changed',
        added: each.added,
        removed: each.removed,
      })),
      threads: page,
      all: threads.length,
      open: threads.filter((each) => !each.resolved).length,
      from,
      unmerged: unmergedWhy(one, mergesIn(this.held.config())),
      rev: revOf(one),
      why: null,
    }
  }

  async patch(wanted: TreeWanted<'patch'>): Promise<TreePiece> {
    const { project, number, path, from, mark } = wanted
    let read: Patch
    try {
      read = await this.kept(this.patches, `${project}#${number}`, async () => {
        const got = await this.held.call('review_patch', {
          review: `#${number}`,
          project,
          files: 300,
        })
        return got.data as Patch
      })
    } catch (err) {
      return noTreePiece(this.clean(words(err)))
    }
    const head = read.head.slice(0, 12)
    if (mark !== '' && mark !== head) return noTreePiece('moved')
    const found = read.files.find((one) => one.path === path)
    if (found === undefined) {
      return noTreePiece(read.more ? 'more files changed than the forge handed over' : 'none')
    }
    // Not given is never drawn as not changed.
    if (found.patch === null) return noTreePiece('the forge hands no change over for this file')
    const bytes = Buffer.from(found.patch)
    const cut = await pieceFrom(
      { bytes: bytes.length, read: async (at, most) => bytes.subarray(at, at + most) },
      from,
    )
    if (typeof cut === 'string') return noTreePiece(cut)
    return {
      ...noTreePiece(null),
      words: cleanPiece(cut, this.held.known()).text,
      from,
      next: cut.next,
      before: from > 0 ? from : null,
      bytes: bytes.length,
      mark: head,
    }
  }

  /** One review, asked of the forge unless it was just now. Throws in words. */
  detail(project: string, number: number, keptMs = KEPT_MS): Promise<ReviewDetail> {
    return this.kept(
      this.details,
      `${project}#${number}`,
      async () => {
        const got = await this.held.call('review_show', { review: `#${number}`, project })
        return got.data as ReviewDetail
      },
      keptMs,
    )
  }

  /** What was read of one is no longer how it stands: an act on it was made. */
  forget(project: string, number: number): void {
    this.details.delete(`${project}#${number}`)
  }

  private kept<T>(
    all: Map<string, Kept<T>>,
    key: string,
    ask: () => Promise<T>,
    keptMs = KEPT_MS,
  ): Promise<T> {
    const was = all.get(key)
    if (was !== undefined && this.held.now() - was.at < keptMs) return was.answer
    // One that failed is asked again by the next reader rather than kept.
    const answer: Promise<T> = ask().catch((err: unknown) => {
      if (all.get(key)?.answer === answer) all.delete(key)
      throw err
    })
    all.delete(key)
    all.set(key, { at: this.held.now(), answer })
    while (all.size > KEPT) all.delete([...all.keys()][0] ?? '')
    return answer
  }

  private clean(text: string): string {
    return cleanText(text, this.held.known()).text
  }

  private row(one: Review): ReviewRow {
    return {
      number: one.ref.number,
      said: `#${one.ref.number}`,
      title: this.clean(one.title),
      url: address(one.url),
      author: this.clean(one.author),
      mine: one.mine,
      waitingOnYou: one.waitingOnYou,
      state: one.state,
      checks: one.checks,
      decision: one.decision,
      conflicts: one.conflicts,
      blocked: this.clean(one.blocked ?? ''),
      branch: this.clean(one.head.branch),
      base: this.clean(one.base.branch),
      task: one.task ?? '',
      opened: one.openedAt ?? '',
      updated: one.updatedAt,
    }
  }
}

/** What a merge of it must still find true. */
export const revOf = (one: Review): string =>
  reviewRev({ head: one.head.sha, state: one.state, decision: one.decision })

/** An address a page may link to: `https`, and nothing else. */
const address = (url: string): string => (/^https:\/\/[^\s"'<>]+$/.test(url) ? url : '')

const words = (err: unknown): string => (err instanceof Error ? err.message : String(err))
