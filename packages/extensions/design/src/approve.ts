import { approveHouseDraft, dropHouseDraft, houseDraftOf, saysYes, theirWords } from '@tade/core'
import { journalLines } from '@tade/extension-done-gate'

// The person's answer about a draft, carried out by rule: a yes puts exactly the
// draft they were shown in use, a no drops it. It is read out of the journal and
// never taken from whoever calls, so no agent can say yes for them.

export const USE = 'Use it'
export const KEEP = 'Keep what there is'
export const questionOf = (project: string, mark: string) => `house-style:${project}:${mark}`

/** What they said of this very draft: yes, no, or null where they have not, or in other words. */
export async function answerTo(home: string, project: string, mark: string) {
  const id = questionOf(project, mark)
  const line = (await journalLines(home)).findLast(
    (one) => one.type === 'question_answered' && one.detail.id === id,
  )
  if (line === undefined) return null
  const own = theirWords([line])
  // The orchestrator answers for them only with their own line, checked as it was written (`said`).
  const theirs =
    own.said.length + own.pressed.length > 0 ||
    (typeof line.detail.said === 'string' && line.detail.said.trim() !== '')
  if (!theirs) return null
  const picked = line.detail.picked
  if (typeof picked === 'number') return picked === 0
  const said = String(line.detail.answer).trim().toLowerCase()
  if (said.startsWith(USE.toLowerCase())) return true
  return said.startsWith(KEEP.toLowerCase()) ? false : saysYes(said)
}

/** Put the waiting draft in use or drop it, where they have answered. */
export async function settleDraft(home: string, project: string): Promise<void> {
  const draft = await houseDraftOf(home, project)
  if (draft === null) return
  const yes = await answerTo(home, project, draft.mark)
  if (yes === true) await approveHouseDraft(home, project, draft.mark)
  if (yes === false) await dropHouseDraft(home, project)
}
