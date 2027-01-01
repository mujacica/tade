// Only local main is pushed to a remote's main.
//
// Commits pushed from a detached worktree straight to origin's main left the
// main here behind; agents went on committing on it, the two parted, and Tade
// proposed a merge every time. So a push that updates a remote's `main` is
// refused unless it pushes exactly what `refs/heads/main` is here, from
// whichever worktree it is run.
//
// One rule, run from two places:
//
// - **Every command an agent or the orchestrator runs**, in every project:
//   git is told of the hook in the command's environment (`withMainPush`), so
//   nothing is written in a project or in the person's own git config. A hook
//   declared in config runs beside the one in the project's hooks folder,
//   never instead of it, which `core.hooksPath` would be. Git before 2.54 does
//   not know such hooks and runs none.
// - **This repository's own `.githooks/pre-push`** (`scripts/push-guard.ts`),
//   which holds a person's push too.
//
// `git push --no-verify` goes past both, as it does past any hook.

/**
 * The rule, in `sh`: what git hands a pre-push hook on stdin, and the remote's
 * name as `$1`. Git puts the hook's arguments after the last word, so that is
 * the function's name. CI pushes what it is told to, and a clone with no local
 * main has nothing to put the work on first. What is left on stdin is read all the same: whoever
 * is still writing it would find the pipe broken, and a push that may go would fail.
 */
export const MAIN_PUSH_HOOK = String.raw`tade_main_push() {
  case "$CI" in '' | 0 | false) ;; *) cat >/dev/null; return 0 ;; esac
  here=$(git rev-parse --verify --quiet refs/heads/main) || { cat >/dev/null; return 0; }
  while read -r from sha to was; do
    [ "$to" = refs/heads/main ] || continue
    [ "$sha" = "$here" ] && continue
    echo "pre-push: refused: only local main is pushed to main, and $sha is not what main is here ($here)." >&2
    echo "Put the work on local main first: in the checkout that has main, git merge --ff-only <commit>, or git cherry-pick <commit> where main has moved on." >&2
    echo "Then push main: git push $1 main" >&2
    cat >/dev/null
    return 1
  done
}
tade_main_push`

const EVENT = 'hook.tade-main-push.event'
const COMMAND = 'hook.tade-main-push.command'

/** An environment whose git runs the rule before every push, after whatever git config it already carries. */
export function withMainPush<Env extends Readonly<Record<string, string | undefined>>>(
  env: Env,
): Env & Record<string, string> {
  const had = Number(env.GIT_CONFIG_COUNT)
  const count = Number.isInteger(had) && had > 0 ? had : 0
  for (let at = 0; at < count; at += 1) {
    // Handed on by a Tade this one was started under.
    if (env[`GIT_CONFIG_KEY_${at}`] === COMMAND) return env as Env & Record<string, string>
  }
  return {
    ...env,
    GIT_CONFIG_COUNT: String(count + 2),
    [`GIT_CONFIG_KEY_${count}`]: EVENT,
    [`GIT_CONFIG_VALUE_${count}`]: 'pre-push',
    [`GIT_CONFIG_KEY_${count + 1}`]: COMMAND,
    [`GIT_CONFIG_VALUE_${count + 1}`]: MAIN_PUSH_HOOK,
  }
}
