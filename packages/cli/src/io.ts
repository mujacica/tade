/** Exit codes shared by every command. */
export const Exit = {
  ok: 0,
  error: 1,
  invalidInput: 2,
} as const

export interface Io {
  out: (line: string) => void
  err: (line: string) => void
}

export const defaultIo: Io = {
  out: (l) => process.stdout.write(`${l}\n`),
  err: (l) => process.stderr.write(`${l}\n`),
}

/**
 * The exit for a config a command could not go on without (`configRefused`).
 * A file it could not read — not this user's, a folder — is not input that
 * was wrong: it is `error`, and only a file read and refused is `invalidInput`,
 * so a script can tell "fix the file" from "fix who may read it".
 */
export function configExit(refused: { unreadable?: true }): number {
  return refused.unreadable ? Exit.error : Exit.invalidInput
}
