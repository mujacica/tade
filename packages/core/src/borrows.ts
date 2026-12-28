// Sign-ins an older Tade filed under a harness that is gone. Pi Durable is the only harness now,
// and on Claude it runs on the Claude Code a person is signed in to — the same sign-ins, in the
// same folders, that Tade's Claude Code harness ran on. So a plan reading, an account or a swap an
// older Tade wrote down as Claude Code's is Pi Durable's sign-in, and is read as one.
//
// A leaf, importing nothing: `limits.ts` reads it, and `config.ts` reads `project.ts`, which
// takes from here what it would otherwise need of `config.ts`.

const WAS: Readonly<Record<string, string>> = { 'claude-code': 'durable' }

/** The harness whose sign-in this is: itself, unless an older Tade filed it under one now gone. */
export function signsInAs(harness: string): string {
  return WAS[harness] ?? harness
}

/**
 * What a project says one harness's new agents run as: an account by its name,
 * or `default` for the harness's own sign-in — which is how a project on a
 * machine whose agents run as `work` says that its own run as you. Unset is the
 * machine's answer (`workers.accounts`), read through `accountFor`.
 */
export const OWN_SIGN_IN = 'default'
