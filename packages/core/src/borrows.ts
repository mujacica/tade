// Harnesses that run on another harness's sign-ins rather than having their own: a durable agent
// on Claude reaches it through the Claude Code a person is signed in to, so its accounts are
// Claude Code's — the same names, chosen by the same settings, moved the same way.
//
// A leaf, importing nothing: `limits.ts` reads it, and `config.ts` and `project.ts` import each
// other, which only works while `config.ts` is evaluated first.

const BORROWS: Readonly<Record<string, string>> = { durable: 'claude-code' }

/** The harness whose sign-ins this harness runs on: itself, unless it borrows another's. */
export function signsInAs(harness: string): string {
  return BORROWS[harness] ?? harness
}
