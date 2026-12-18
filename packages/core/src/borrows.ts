// Sign-ins an older Tade filed under a harness that is gone. Pi Durable is the only harness now,
// and on Claude it runs on the Claude Code a person is signed in to — the same sign-ins, in the
// same folders, that Tade's Claude Code harness ran on. So a plan reading, an account or a swap an
// older Tade wrote down as Claude Code's is Pi Durable's sign-in, and is read as one.
//
// A leaf, importing nothing: `limits.ts` reads it, and `config.ts` and `project.ts` import each
// other, which only works while `config.ts` is evaluated first.

const WAS: Readonly<Record<string, string>> = { 'claude-code': 'durable' }

/** The harness whose sign-in this is: itself, unless an older Tade filed it under one now gone. */
export function signsInAs(harness: string): string {
  return WAS[harness] ?? harness
}
