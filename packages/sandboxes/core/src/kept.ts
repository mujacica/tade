import { chmod, writeFile } from 'node:fs/promises'
import { isMissing } from './collect.ts'

// A box's environment holds no key: a subscription's long-lived token is one
// of its secrets (`SandboxSpec.secrets`), which nothing kept holds. A box an
// older node made held it in its environment, so every file a provider keeps
// that in — `box.json`, a bundle's `config.json` — is still kept as a key is:
// `0600`, narrowed on every write, since `writeFile`'s mode only applies to a
// file it creates; and what is now a secret is taken out of it as such a box
// is taken back (`withoutSecrets`).

/** A file holding a box's environment written for the node's user alone. */
export async function writeKept(path: string, text: string): Promise<void> {
  await writeFile(path, text, { mode: 0o600 })
  await chmod(path, 0o600)
}

/**
 * One such file a provider wrote wider before it kept them so, narrowed —
 * where a box made then is taken back. One that is not there is left so.
 */
export async function narrowKept(path: string): Promise<void> {
  try {
    await chmod(path, 0o600)
  } catch (cause) {
    if (!isMissing(cause)) throw cause
  }
}

/**
 * A kept environment without the names now handed to its box as secrets
 * (`SandboxSpec.secrets`), which a box an older node made kept in the open;
 * null where it holds none of them, and there is nothing to write again.
 */
export function withoutSecrets(
  env: Readonly<Record<string, string>>,
  secrets: Readonly<Record<string, string>> | undefined,
): Record<string, string> | null {
  const held = Object.keys(secrets ?? {}).filter((name) => name in env)
  if (held.length === 0) return null
  return Object.fromEntries(Object.entries(env).filter(([name]) => !held.includes(name)))
}
