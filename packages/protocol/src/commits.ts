import { z } from 'zod'

// One task's recent commits, as `tade/1` reads them (`place.ts`'s `commits`
// read): what an approval's detail draws under the command — a short sha, the
// subject and when — made by the machine that holds the task, out of the very
// read its own Away's Desk lists a task's commits with (`web-trees.ts`'s
// `commits`), which is the trailer-filtered `git log` the window's ACTIONS tab
// reads: in a shared checkout a task's commits are the ones whose `Tade-Task:`
// trailer names it, in a worktree those since it branched. Subjects cleaned
// there, keys out, before anything leaves it.
//
// **Bounded, never paged**: the newest `COMMITS_READ_MOST`, and `more` says
// whether there were others. The whole list is the Desk's, on the machine.

/** The most commits one `commits` read answers: the newest, and `more` says there are others. */
export const COMMITS_READ_MOST = 10

/** The most of a commit's subject one answer carries. */
export const COMMIT_SUBJECT_MOST = 200

/** One commit of a task's, newest first. */
export const CommitSaid = z.strictObject({
  /** Its whole id, which the Desk's `commit` read names. */
  sha: z.string().regex(/^[0-9a-f]{40,64}$/),
  /** The first seven of it, as the window draws one. */
  short: z.string().regex(/^[0-9a-f]{7}$/),
  /** Its subject, cleaned there and cut to `COMMIT_SUBJECT_MOST`. */
  subject: z.string().max(COMMIT_SUBJECT_MOST),
  /** When it was committed, as an ISO date: its age is the reader's to say. */
  at: z.string().max(40),
})
export type CommitSaid = z.infer<typeof CommitSaid>

/** A `commits` read's answer: the newest of a task's commits, or why there are none to say. */
export const CommitsSaid = z.strictObject({
  commits: z.array(CommitSaid).max(COMMITS_READ_MOST),
  /** Whether it has more than these. */
  more: z.boolean(),
  /** Why nothing could be said, in words; null where the list is the answer, empty or not. */
  why: z.string().max(300).nullable(),
})
export type CommitsSaid = z.infer<typeof CommitsSaid>
