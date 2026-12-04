import { accessSync, constants, mkdirSync, realpathSync, writeFileSync } from 'node:fs'
import { delimiter, join } from 'node:path'

// No test may reach a tmux server outside its run's temp root.
//
// Tade's own lanes are on `-L tade`, in `/tmp/tmux-<uid>`, and so is a test's
// that names that socket: only `TMUX_TMPDIR` (`own-tmp.ts`) keeps the two
// apart. tmux skips a `TMUX_TMPDIR` it cannot resolve and uses `/tmp` — a
// folder that has gone, an environment that never had it (a session through a
// test's `sshd`, a child given an environment of its own) — and the same
// `kill-server` or `kill-session` then reaches the machine's own server. On
// 4 December an agent's measuring script ended that way, with
// `tmux -L tade kill-server` run without its `TMUX_TMPDIR`, and every agent on
// the machine ended with the server.
//
// So the run's PATH starts with a `tmux` that works out the socket a call
// would reach, as tmux does — `-S` as given; otherwise the socket in `TMUX`
// where no `-L` is named, or `<TMUX_TMPDIR, else /tmp>/tmux-<uid>/<label>` —
// and refuses one outside the root before the real tmux is ever started. `-V`
// reaches no server and always passes.

/** The real tmux on `path`, or null where there is none. */
function realTmux(path: string | undefined): string | null {
  for (const dir of (path ?? '').split(delimiter)) {
    if (!dir) continue
    const found = join(dir, 'tmux')
    try {
      accessSync(found, constants.X_OK)
      return found
    } catch {
      // Not in this one.
    }
  }
  return null
}

/** A value as sh reads it, whatever is in it. */
const sh = (value: string) => `'${value.replace(/'/g, `'\\''`)}'`

/** The guard, as a POSIX shell script. */
export function guardScript(opts: { roots: readonly string[]; real: string; uid: number }): string {
  const inside = opts.roots.map((root) => `${sh(root)}|${sh(root)}/*`).join('|')
  return `#!/bin/sh
# test/own-tmux.ts: this run's tmux, which reaches no server outside its temp root.
want=''
label=''
socket=''
for arg do
  if [ -n "$want" ]; then
    case $want in label) label=$arg ;; socket) socket=$arg ;; esac
    want=''
    continue
  fi
  case $arg in
    -V) exec ${sh(opts.real)} "$@" ;;
    -L) want=label ;;
    -L*) label=\${arg#-L} ;;
    -S) want=socket ;;
    -S*) socket=\${arg#-S} ;;
    -f|-c|-T) want=skip ;;
    --) break ;;
    -*) ;;
    *) break ;;
  esac
done
if [ -n "$socket" ]; then
  where=$socket
elif [ -z "$label" ] && [ -n "$TMUX" ]; then
  where=\${TMUX%%,*}
else
  base=$(cd "\${TMUX_TMPDIR:-/tmp}" 2>/dev/null && pwd -P) || base=/tmp
  where=$base/tmux-${opts.uid}/\${label:-default}
fi
case $where in /*) ;; *) where=$PWD/$where ;; esac
dir=$(cd "\${where%/*}" 2>/dev/null && pwd -P) && where=$dir/\${where##*/}
case $where in
  */../*|*/./*) ;;
  ${inside}) exec ${sh(opts.real)} "$@" ;;
esac
echo "tmux refused by the test suite: $where is outside this run's temp root, and may be a real Tade's server (test/own-tmux.ts)" >&2
exit 1
`
}

/**
 * Put the guard first on `env.PATH`, in `root`, and answer how to take it off
 * again. Where there is no tmux there is nothing to guard.
 */
export function guardTmux(env: NodeJS.ProcessEnv, root: string): () => void {
  const real = realTmux(env.PATH)
  if (real === null) return () => {}
  const bin = join(root, '.tmux-guard')
  mkdirSync(bin, { recursive: true })
  const roots = [...new Set([root, realpathSync(root)])]
  writeFileSync(
    join(bin, 'tmux'),
    guardScript({ roots, real: realpathSync(real), uid: process.getuid?.() ?? 0 }),
    { mode: 0o755 },
  )
  const was = env.PATH
  env.PATH = [bin, was].filter(Boolean).join(delimiter)
  return () => {
    if (was === undefined) delete env.PATH
    else env.PATH = was
  }
}
