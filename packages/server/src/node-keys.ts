import { chmodSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

// A node's keys: the model routes its egress proxy attaches outside its boxes,
// one `TADE_NODE_KEY_<NAME>=…` line each in `<node home>/keys.env`, `0600`
// (`@tade/node`'s `run.ts` reads them; harnesses-in-sandboxes notes, §7.3).
//
// **One reader and one writer, here**, because two processes use the file: the
// node, which reads a key **every time it attaches one** — so a key the
// wizard keeps is used by the next call, with no restart — and the server's
// wizard (`setup.ts`), which writes one for a node on its own machine, run as
// the same user. A variable set in the node's environment wins over the file,
// as a variable wins over the config everywhere in Tade (`findSecret`).

/** The file's name in the node's home. */
export const KEYS_FILE = 'keys.env'

export const keysPath = (nodeHome: string) => join(nodeHome, KEYS_FILE)

/** The variable a credential is read from: `anthropic` → `TADE_NODE_KEY_ANTHROPIC`. */
export function keyVariable(name: string): string {
  return `TADE_NODE_KEY_${name.toUpperCase().replace(/[^A-Z0-9]+/g, '_')}`
}

/** The file's lines as variables; nothing where there is no file. A line that is not one is skipped. */
export function readNodeKeys(path: string): Map<string, string> {
  let text = ''
  try {
    text = readFileSync(path, 'utf8')
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err
  }
  const keys = new Map<string, string>()
  for (const line of text.split('\n')) {
    const one = /^\s*(TADE_NODE_KEY_[A-Z0-9_]+)=(.*)$/.exec(line)
    if (!one) continue
    const value = (one[2] as string).trim().replace(/^(['"])(.*)\1$/, '$2')
    if (value !== '') keys.set(one[1] as string, value)
  }
  return keys
}

/**
 * Keep one key, or take it away (`undefined`), leaving every other line as it
 * was. Written beside and renamed over, `0600` before it holds anything.
 */
export function writeNodeKey(path: string, name: string, value: string | undefined): void {
  if (value !== undefined && /[\n\r]/.test(value)) throw new Error('a key is one line')
  const variable = keyVariable(name)
  let text = ''
  try {
    text = readFileSync(path, 'utf8')
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err
  }
  const kept = text.split('\n').filter((line) => line !== '' && !line.startsWith(`${variable}=`))
  if (value !== undefined) kept.push(`${variable}=${value}`)
  const beside = `${path}.new`
  writeFileSync(beside, '', { mode: 0o600 })
  chmodSync(beside, 0o600)
  writeFileSync(beside, kept.length === 0 ? '' : `${kept.join('\n')}\n`)
  renameSync(beside, path)
}

/**
 * A credential by name: the node's environment first, then its file, read
 * again on every ask.
 */
export function secretsFrom(
  env: NodeJS.ProcessEnv,
  file?: string,
): (name: string) => string | undefined {
  return (name) => {
    const variable = keyVariable(name)
    const value = env[variable]
    if (value !== undefined && value !== '') return value
    return file === undefined ? undefined : readNodeKeys(file).get(variable)
  }
}
