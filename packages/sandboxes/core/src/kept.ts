import { chmod, writeFile } from 'node:fs/promises'
import { isMissing } from './collect.ts'

// A box's environment may hold a key: a subscription whose vendor's binary
// takes a long-lived token of its own is handed it there (`SUBSCRIPTIONS`,
// `routeEnv`). So every file a provider keeps it in — `box.json`, a bundle's
// `config.json` — is kept as a key is: `0600`, and narrowed on every write,
// since `writeFile`'s mode only applies to a file it creates.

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
