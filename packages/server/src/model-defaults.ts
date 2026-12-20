import { readFileSync } from 'node:fs'
import { type Config, loadConfig } from '@tade/core'
import { writeSetting } from '@tade/core/config-file'

// The model defaults a fresh server is given (`server-setup-simple.md` §6.3,
// decided 20 Dec): the first time a way to Anthropic's models is kept and no
// route is written yet, three routes — `opus` (Opus 5.5, thinking hard),
// `sonnet` and `haiku` — and who uses which: Opus for changing code, plans and
// research, Sonnet for talking to Tade and for answers, every inbound source
// by kind of work. Each is a setting like any other, written through the one
// write path, and nothing is written where anybody wrote a route already: a
// default is never laid over somebody's choice.

/** Each setting the defaults write, in the order they are written. */
export const MODEL_DEFAULTS: ReadonlyArray<[path: string, value: string]> = [
  ['workers.routes.opus.model', 'claude-opus-5-5'],
  ['workers.routes.opus.thinking', 'high'],
  ['workers.routes.sonnet.model', 'claude-sonnet-5-5'],
  ['workers.routes.haiku.model', 'claude-haiku-5-5'],
  ['workers.default', 'opus'],
  ['workers.roles.act', 'opus'],
  ['workers.roles.plan', 'opus'],
  ['workers.roles.research', 'opus'],
  ['workers.roles.answer', 'sonnet'],
  ['orchestrator.model', 'claude-sonnet-5-5'],
]

/** Whether a config is fresh enough to be given the defaults: no route and no orchestrator model written. */
export function wantsDefaults(config: Config, written: string): boolean {
  return (
    !/^\s*routes\s*:/m.test(written) &&
    Object.keys(config.workers.roles).length === 0 &&
    !config.orchestrator.model
  )
}

/**
 * Give a fresh server's config the model defaults, each written as a desk
 * write is and said as `config_changed`. Answers the paths written; none where
 * the config was not fresh, or would not load with them, which puts it back.
 */
export async function giveModelDefaults(
  configPath: string,
  noted: (path: string, now: string) => Promise<void>,
): Promise<string[]> {
  let text = ''
  try {
    text = readFileSync(configPath, 'utf8')
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err
  }
  const before = await loadConfig(configPath)
  if (!before.ok || !wantsDefaults(before.config, text)) return []
  for (const [path, value] of MODEL_DEFAULTS) writeSetting(configPath, path, value)
  const after = await loadConfig(configPath)
  if (!after.ok) {
    const { writeFileSync } = await import('node:fs')
    writeFileSync(configPath, text)
    return []
  }
  for (const [path, value] of MODEL_DEFAULTS) await noted(path, value)
  return MODEL_DEFAULTS.map(([path]) => path)
}
