import { lstat } from 'node:fs/promises'
import { git, gitBytes } from '@tade/status'
import type { From, Outcome, ReviewCall, WebActing } from '@tade/web'
import { forAgent, hunkFor, type LineComment } from '../comments.ts'
import { parseDiff } from '../diff.ts'
import { type ActingDeps, onTask } from './web-acting.ts'
import { type SendDeps, sendTo } from './web-send.ts'
import {
  gone,
  measuredFrom,
  PLAIN,
  type Tree,
  type TreesHeld,
  treeAt,
  within,
} from './web-trees.ts'

// The window's end of Send all on a page (`review`): every comment written on
// the lines of a task's change, said to its agent as **one** message.
//
// **Said by `comments.ts`, as the window's own Send says it.** A device sends
// where each comment is and the person's words, and nothing of the source; the
// hunk each was written on is read here, out of git, at the act — the same
// question the page's diff was the answer to (`web-trees.ts`) — and cut by
// `hunkFor`, so an agent is shown git's drawing of its work and never text a
// device sent as if git had drawn it. A file git cannot be asked about now (it
// has gone, or it was never this tree's) leaves that comment its anchor and
// its words, and no hunk.
//
// **The door is `web-send.ts`'s**: `steer`'s while an agent is running — the
// same two looks before anything goes, an agent and a harness that can take a
// message (`steering`), and the same refusal where it went between the look
// and the write — and where it has stopped, the message it is opened again
// with, where it left off, if it was told something before; never the first
// thing an agent is told. Like `steer`, it writes no line of its own:
// `web_did` is the record, and the words are in the conversation the agent
// read them in.

export type ReviewActing = Pick<WebActing, 'review'>

export interface ReviewDeps extends Pick<ActingDeps, 'seen'>, SendDeps {
  held: Pick<TreesHeld, 'config' | 'live'>
}

/** The most of git's answer about one file that is read for its hunks. */
export const HUNKS_MOST = 1024 * 1024

export function reviewActing(deps: ReviewDeps): ReviewActing {
  return { review: (call, from) => review(deps, call, from) }
}

async function review(deps: ReviewDeps, call: ReviewCall, from: From): Promise<Outcome> {
  return onTask(deps, call, async (facts) => {
    const comments = await withHunks(deps, call)
    const count = `${comments.length} comment${comments.length === 1 ? '' : 's'}`
    return sendTo(deps, call.task, facts, from, forAgent(comments, call.task, 'desk'), count)
  })
}

/** Each comment with the hunk git draws round its line now; git asked once a file. */
export async function withHunks(
  deps: Pick<ReviewDeps, 'held'>,
  call: ReviewCall,
): Promise<LineComment[]> {
  const project = call.task.slice(0, call.task.indexOf('/'))
  const tree = await treeAt(deps.held, { project, task: call.task })
  const asked = new Map<string, Promise<string | null>>()
  const diffOf = (path: string, commit: string) => {
    const key = `${commit}\0${path}`
    let one = asked.get(key)
    if (one === undefined) {
      one = tree === null ? Promise.resolve(null) : diffIn(tree, path, commit)
      asked.set(key, one)
    }
    return one
  }
  return Promise.all(
    call.comments.map(async (one) => {
      const text = await diffOf(one.path, one.commit)
      const diff = text === null ? null : parseDiff(text)
      const line = diff?.lines.find((each) => each.kind !== 'hunk' && each[one.side] === one.line)
      const hunk = line === undefined ? [] : hunkFor(diff, { side: one.side, git: one.line }, '')
      return {
        task: call.task,
        path: one.path,
        line: one.line,
        side: one.side,
        ...(one.commit === '' ? {} : { commit: one.commit }),
        hunk,
        // Exactly as typed: nothing here trims, tidies or rewords it.
        words: one.words,
        to: { agent: call.task },
      }
    }),
  )
}

/**
 * git's answer for one file of a tree: its change as it stands, measured as
 * the page's was, or what one commit did to it. Null where git has none.
 */
async function diffIn(tree: Tree, path: string, commit: string): Promise<string | null> {
  const paths = [`:(top,literal)${path}`]
  if (commit !== '') {
    const sha = await git(tree.root, ['rev-parse', '--verify', '-q', `${commit}^{commit}`])
    if (!sha.ok) return null
    const id = sha.stdout.trim()
    return said(tree, ['show', '--format=', '-m', '--first-parent', ...PLAIN, id, '--', ...paths])
  }
  // A shared checkout's uncommitted work is nobody's, and its page drew none.
  if (tree.head.shared) return null
  const since = await measuredFrom(tree)
  const tracked = await git(tree.root, ['ls-files', '--error-unmatch', '--', ...paths])
  if (tracked.ok) return said(tree, ['diff', ...PLAIN, since, '--', ...paths])
  // Git never heard of it, so all of it is new: a file of its own, and never what a link leads to.
  const real = await within(tree.root, path)
  const now = real === null ? null : await lstat(real).catch(gone)
  if (now === null || !now.isFile()) {
    // Gone since: what the change took out of git's own copy, if it had one.
    return said(tree, ['diff', ...PLAIN, since, '--', ...paths])
  }
  return said(tree, ['diff', ...PLAIN, '--no-index', '--', '/dev/null', path], [0, 1])
}

async function said(
  tree: Tree,
  args: readonly string[],
  exits: readonly number[] = [0],
): Promise<string | null> {
  const got = await gitBytes(tree.root, args, { from: 0, length: HUNKS_MOST }, { exits })
  if (!got.ok) return null
  const text = Buffer.from(got.bytes).toString('utf8')
  return text === '' ? null : text
}
