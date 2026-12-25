// What a Tade Server's surface layer puts in the owner's Inbox
// (`packages/server/src/surfaces.ts`, `askInInbox`): a proposal kept on the
// desk alone — "Is Amir in Acme on Slack you?" — written as a `question_asked`,
// because every Inbox (the window's, a paired device's, the server's own Tade)
// is a fold over those lines and nothing else. Its answer is read by the
// surfaces, which link the account and run what was said; nobody else acts
// on it, so the orchestrator is not told it to act on a second time.

/** What such a question's id begins with; the rest is a hash, so it fits the protocol's id. */
export const SURFACE_QUESTION = 'surface-proposal:'

/** Whether a question is one the surface layer put to the owner, answered by the surfaces alone. */
export function surfaceQuestion(id: string): boolean {
  return /^surface-proposal:[0-9a-f]{24}$/.test(id)
}
