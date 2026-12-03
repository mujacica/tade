import type { JudgeFinding, JudgeReading } from '@tade/extensions-core'
import { cleanText, type FindingsPage, NOTHING, TREE_PAGES, type TreeWanted } from '@tade/web'
import { type TreesHeld, treeAt } from './web-trees.ts'

// What the automatic review (a judge) asked about an agent's change, for the
// page that draws its checks. Read out of the judge's own record and never by
// asking it, and only ever read: an answer is the agent's to give and a verdict
// is somebody else's, each through its own tool.
//
// **How sure it was does not cross.** A probability is not a reason. And four
// things are never drawn as "nothing found": nothing here reads changes, this
// change was never read, part of it was not, and the record could not be asked.

/** What a judge's record says, asked for once by one read. */
export interface Judged {
  findings(): Promise<{ findings: JudgeFinding[]; problems: string[]; asked: number }>
  readings(): Promise<{ readings: JudgeReading[]; problems: string[]; asked: number }>
}

type Held = Pick<TreesHeld, 'config' | 'live' | 'judged' | 'known'>

export async function findingsAt(
  held: Held,
  wanted: TreeWanted<'findings'>,
): Promise<FindingsPage> {
  if (held.config().projects[wanted.project] === undefined) return NOTHING.findings('none')
  const judged = held.judged()
  if (judged === null) return NOTHING.findings(null)
  const [found, made] = await Promise.all([judged.findings(), judged.readings()])
  const { task, project } = wanted
  const clean = (text: string): string => cleanText(text, held.known()).text
  const about = (one: { project: string; tasks: readonly string[] }) =>
    one.project === project && (task === '' || one.tasks.includes(task))
  const open = (one: JudgeFinding) => one.stillThere && one.verdict === null
  const all = found.findings
    .filter(about)
    .sort((a, b) => Number(open(b)) - Number(open(a)) || b.at - a.at)
  const newest = made.readings.filter(about).sort((a, b) => b.at - a.at)[0]
  // A reading says which commit it got to: in a tree of the task's own, a newer one is unread.
  const tree = task === '' || newest === undefined ? null : await treeAt(held, wanted)
  const own = tree !== null && !tree.head.shared
  const trouble = [...new Set([...found.problems, ...made.problems])].map(clean).join('; ')
  return {
    findings: all.slice(wanted.from, wanted.from + TREE_PAGES.findings).map((one) => ({
      key: one.key,
      asked: clean(one.asked ?? one.question),
      file: clean(one.file),
      task: one.tasks.filter((name) => name.startsWith(`${project}/`)).join(', '),
      at: timeOf(one.at),
      stands: one.stillThere,
      account: one.account && {
        did: one.account.did,
        said: clean(one.account.said),
        at: one.account.at,
      },
      verdict: one.verdict && { was: one.verdict.was, at: one.verdict.at },
    })),
    all: all.length,
    open: all.filter(open).length,
    from: wanted.from,
    judge: found.asked > 0 || made.asked > 0 ? 'here' : 'none',
    read:
      task === '' || newest === undefined
        ? null
        : {
            at: timeOf(newest.at),
            commit: newest.head,
            files: newest.files,
            moved: own && newest.head !== '' && newest.head !== tree.head.head,
          },
    part: task === '' ? '' : clean(newest?.part ?? ''),
    trouble,
    why: null,
  }
}

const timeOf = (ms: number): string => (ms > 0 ? new Date(ms).toISOString() : '')
