import { COMMIT_SUBJECT_MOST, COMMITS_READ_MOST, type CommitsSaid } from '@tade/protocol/commits'
import { TREE_WHYS, type WebTrees } from '@tade/web'
import type { WebCommitReads } from '@tade/web/reads'

// One task's newest commits, as `tade/1` reads them (`commits`,
// `@tade/protocol`'s `commits.ts`): **the very read this machine's own Desk
// lists a task's commits with** (`web-trees.ts`'s `commits`) — the
// trailer-filtered `git log` the window's ACTIONS tab reads, subjects cleaned
// there — said in the protocol's words and cut to the newest
// `COMMITS_READ_MOST`, so a laptop's Away and a Tade Server's held Tade answer
// an approval's detail the same way. Nothing here runs git itself.

/** The protocol's `commits` read over this machine's own trees half. */
export function commitReads(half: () => WebTrees | undefined): WebCommitReads {
  return {
    async newest(task) {
      const trees = half()
      if (trees === undefined) return JSON.stringify(none(TREE_WHYS.off))
      const project = task.split('/')[0] ?? ''
      // A project named alone is its own checkout's newest (`sides`), as GIT's log reads them.
      const page = await trees.read('commits', {
        project,
        task: task.includes('/') ? task : '',
        from: 0,
      })
      if (page.why !== null)
        return JSON.stringify(none(TREE_WHYS[page.why as keyof typeof TREE_WHYS] ?? page.why))
      const said: CommitsSaid = {
        commits: page.commits.slice(0, COMMITS_READ_MOST).map((one) => ({
          sha: one.sha,
          short: one.sha.slice(0, 7),
          subject: one.subject.slice(0, COMMIT_SUBJECT_MOST),
          at: one.at,
        })),
        more: page.commits.length > COMMITS_READ_MOST || page.next !== null,
        why: null,
      }
      return JSON.stringify(said)
    },
  }
}

function none(why: string): CommitsSaid {
  return { commits: [], more: false, why: why.slice(0, 300) }
}
