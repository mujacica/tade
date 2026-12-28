import type { ExtensionContext, ToolContext } from '@tade/extensions-core'
import { TASK_BRANCH_PREFIX } from '@tade/status'
import type { Where } from './forge.ts'

// A task's branch pushed to its forge as the forge's app — where nobody is
// signed in to push as, which is a Tade Server (design §8.3): its agents work
// in boxes with no key, and its GitHub App is what puts their work up for
// review.
//
// **From the project's own repository, never from the box.** A boxed agent's
// branch is first brought back to the project's repository (`bringBack`, a
// fetch the master makes, fast-forward only), and the push is made there. A
// box's checkout is a repository its agent writes, config and hooks included:
// git run in it with a token in hand would run whatever hook the agent wrote,
// and send the token wherever a `url.<x>.insteadOf` it wrote points. The
// project's repository is the server's own.
//
// **Only the task's own branch, never forced.** `tade/<task>` is the one ref
// pushed, to the same name, without `--force`: a branch somebody else moved on
// the forge is refused by git, in git's words, and stays theirs. The proxy
// holds a box's own pushes to `tade/*` the same way (§13).
//
// **The credential is handed to git for one push and is nowhere else**: in
// the program's environment (`http.extraHeader`), never on its command line,
// which anybody on the machine can read, and never in any config file. Hooks
// are off for the push, the project's own included: this push is the App's,
// and a pre-push hook is a person's check of their own push.

/** How long a push may take. */
const PUSH_MS = 120_000

/** The branch a task's agent works on: `tade/<name>`. */
export function branchOfTask(task: string): string {
  return `${TASK_BRANCH_PREFIX}${task.slice(task.indexOf('/') + 1)}`
}

/**
 * The environment one push is given: the credential as git's own header for
 * that one address, and no helper that could answer for it instead — an
 * editor's askpass included, which VS Code sets in every shell of its: it would
 * sign the push in as somebody else, or wait for a password nobody is there to
 * type. Empty, it also keeps git from `core.askPass` and `SSH_ASKPASS`.
 */
export function pushEnv(
  url: string,
  push: { user: string; secret: string },
): Record<string, string> {
  const basic = Buffer.from(`${push.user}:${push.secret}`, 'utf8').toString('base64')
  return {
    GIT_TERMINAL_PROMPT: '0',
    GIT_ASKPASS: '',
    GIT_CONFIG_COUNT: '2',
    // An empty helper clears every helper configured before it: nothing else answers.
    GIT_CONFIG_KEY_0: 'credential.helper',
    GIT_CONFIG_VALUE_0: '',
    GIT_CONFIG_KEY_1: `http.${url}.extraHeader`,
    GIT_CONFIG_VALUE_1: `Authorization: Basic ${basic}`,
  }
}

/**
 * Push `task`'s branch to its forge as the app, and say which branch: null
 * where the app may not push to this repository — nobody's push to make here,
 * which the caller says in its own words. Thrown, in git's words, where the
 * push was tried and refused.
 */
export async function pushAsTheApp(
  ctx: ExtensionContext | ToolContext,
  where: Where,
  task: string,
): Promise<{ branch: string; sha: string } | null> {
  // No app connected here is nothing to push as: the person pushes, as always.
  if (!where.forge.capabilities.apps || !ctx.apps?.().length) return null
  const push = await where.forge.appPush(where.repo)
  if (!push) return null
  const branch = branchOfTask(task)
  // Its work out of its box first, where it has one: what is pushed is what it
  // did. Where it could not be brought, the repository's branch is whatever
  // it was before — main's commit, for an agent that moved its branch onto
  // another — and pushing that as its work is how a review came to hold main.
  const tade = 'tade' in ctx ? ctx.tade : null
  const left = await tade?.bringBack?.(task)
  if (left) throw new Error(`${left}. So ${branchOfTask(task)} was not pushed`)
  const root = where.project.root
  const ref = `refs/heads/${branch}`
  const at = await ctx.exec('git', ['-C', root, 'rev-parse', '--verify', '--quiet', ref], {
    timeoutMs: 10_000,
  })
  const sha = at.stdout.trim()
  if (at.code !== 0 || !sha) {
    throw new Error(
      `${root} has no ${branch} to push: ${task} has committed nothing there yet, or its work is still in its box`,
    )
  }
  const url = `https://${where.host}/${where.repo}.git`
  const pushed = await ctx.exec(
    'git',
    [
      '-C',
      root,
      '-c',
      'core.hooksPath=/dev/null',
      'push',
      '--no-verify',
      '--quiet',
      '--no-follow-tags',
      url,
      `${ref}:${ref}`,
    ],
    { timeoutMs: PUSH_MS, env: pushEnv(url, push) },
  )
  if (pushed.code !== 0) {
    const said =
      pushed.stderr
        .trim()
        .split('\n')
        .filter((line) => !line.startsWith('hint:'))
        .slice(-2)
        .join(' ') || `git ended with ${pushed.code}`
    throw new Error(
      /non-fast-forward|fetch first|rejected/i.test(pushed.stderr)
        ? `${branch} on ${where.repo} has commits ${task} does not, so it was not pushed over them: ${said}`
        : `${branch} could not be pushed to ${where.repo}: ${said}`,
    )
  }
  return { branch, sha }
}
