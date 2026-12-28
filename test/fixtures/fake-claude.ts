import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmp } from './mkrepo.ts'

// A `claude` that signs in and out by a file, and is asked who it is signed in as and which models it has, each out of the folder
// it runs in (`CLAUDE_CONFIG_DIR`), and writes down everything it was asked — so a test holds two
// accounts with different lists, changes one, breaks one, and sees that no turn was ever sent.

/** A row of Claude Code's own list, as `initialize` hands it over. */
export function claudeRow(value: string, id: string, words: string): Record<string, unknown> {
  return {
    value,
    resolvedModel: id,
    displayName: value,
    description: `${words} · For a test`,
    supportsEffort: true,
    supportedEffortLevels: ['low', 'medium', 'high'],
    supportsAdaptiveThinking: true,
    supportsThinkingOff: false,
  }
}

export const OPUS_56 = claudeRow('opus', 'claude-opus-5-6', 'Opus 5.6')
export const OPUS_55 = claudeRow('claude-opus-5-5', 'claude-opus-5-5', 'Opus 5.5')
export const SONNET_55 = claudeRow('sonnet', 'claude-sonnet-5-5', 'Sonnet 5.5')
/** The row that names what the account runs where nobody chooses. */
export const defaultOf = (row: Record<string, unknown>) => ({ ...row, value: 'default' })

/** The program, in a folder of its own to put on the PATH, and the lines it was handed. */
export function fakeClaude(): { bin: string; asked(): string[] } {
  const bin = tmp('tade-fake-claude-')
  const log = join(bin, 'asked')
  writeFileSync(
    join(bin, 'claude'),
    `#!/bin/sh
dir="\${CLAUDE_CONFIG_DIR:-${bin}}"
echo "$*" >> '${log}'
if [ "$1" = --version ]; then echo '2.1.0 (Claude Code)'; exit 0; fi
if [ "$1" = auth ]; then
  if [ "$2" = login ]; then echo 'new@example.com' > "$dir/signed-in"; exit 0; fi
  if [ "$2" = logout ]; then rm -f "$dir/signed-in"; exit 0; fi
  if [ -f "$dir/signed-in" ]; then
    echo "{\\"loggedIn\\":true,\\"email\\":\\"$(cat "$dir/signed-in")\\",\\"subscriptionType\\":\\"max\\",\\"authMethod\\":\\"claude.ai\\"}"
    exit 0
  fi
  echo '{"loggedIn":false}'; exit 1
fi
while IFS= read -r line; do
  printf '%s\\n' "$line" >> '${log}'
  case "$line" in *'"initialize"'*)
    if [ ! -f "$dir/models" ]; then echo 'the list is broken' >&2; exit 1; fi
    id=$(printf '%s' "$line" | sed 's/.*"request_id":"\\([^"]*\\)".*/\\1/')
    printf '{"type":"control_response","response":{"subtype":"success","request_id":"%s","response":{"models":%s}}}\\n' "$id" "$(cat "$dir/models")"
  ;; esac
done
`,
  )
  chmodSync(join(bin, 'claude'), 0o755)
  return {
    bin,
    asked: () => (existsSync(log) ? readFileSync(log, 'utf8').split('\n').filter(Boolean) : []),
  }
}

/** Have an account's folder signed in, with these models; null is a list it cannot say. */
export function claudeHas(
  dir: string,
  who: string,
  rows: readonly Record<string, unknown>[] | null,
): void {
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'signed-in'), who)
  if (rows) writeFileSync(join(dir, 'models'), JSON.stringify(rows))
  else rmSync(join(dir, 'models'), { force: true })
}
