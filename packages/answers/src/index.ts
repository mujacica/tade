// Answers (Tade Server design §5.1, §5.4): the task kinds that answer rather
// than change, and `@tade how does repo A integrate with repo B` end to end —
// gather from the knowledge layer with no model, draft cheap, Jev's grounding
// check, re-draft dear on doubt, research beyond that — with citations at a
// commit, *Correct this* becoming a note, proposed notes, and an eval set of
// questions per project.

export * from './answer.ts'
export * from './citations.ts'
export * from './drafter.ts'
export * from './evals.ts'
export * from './gather.ts'
export * from './grounding.ts'
export * from './proposals.ts'
export * from './record.ts'
export * from './reply.ts'
