// What a box may push, read from git's own wire format before a byte of the
// pack reaches the forge.
//
// A push over smart HTTP is a POST to `.../git-receive-pack` whose body starts
// with pkt-lines, one per ref — `<old> <new> <ref>`, the first carrying the
// client's capabilities after a NUL — ended by a flush (`0000`), then the
// pack. The proxy reads to the flush, decides, and either streams everything
// on or answers git itself with a report it prints as
// `! [remote rejected] <ref> (<why>)`.
//
// **The rule: the task's own branch, `refs/heads/tade/<name>`, or anything
// under it (`refs/heads/tade/<name>/*`), and nothing else, and no deletes.**
// `tade/<name>` is the branch a box's checkout is on (`@tade/node`'s
// `checkout.ts`, `Workbench.repoForBox`) and the one its review is opened from,
// so this rule and the branch agree; the egress spike's
// `refs/heads/tade/<project>/<name>/*` named a branch no box was ever on.
// Another task's branch is refused like `main`; tags, notes and every other
// ref by the same rule. Force-pushing one's
// own branch is allowed: the proxy cannot tell a fast-forward from a rewrite
// without the object graph, and the branch is the task's alone. It is git's
// format, not GitHub's, so the same holds for every forge that speaks smart
// HTTP.

/** The all-zero id: a ref created (as old) or deleted (as new). */
export const ZERO = '0000000000000000000000000000000000000000'
const ZERO_256 = '0'.repeat(64)

export interface RefUpdate {
  old: string
  next: string
  ref: string
}

export interface PushRead {
  /** Every byte read so far, which goes to the forge as it is where the push is allowed. */
  raw: Uint8Array
  commands: RefUpdate[]
  capabilities: string[]
}

export type PushParse =
  { kind: 'more' } | { kind: 'read'; push: PushRead } | { kind: 'bad'; why: string }

/** The most the command list may be before the push is refused unread: thousands of refs. */
export const COMMANDS_MOST = 1024 * 1024

/** The command list read from the start of a receive-pack body, or what is wrong with it. */
export function readPush(bytes: Uint8Array): PushParse {
  const commands: RefUpdate[] = []
  let capabilities: string[] = []
  let at = 0
  const ascii = new TextDecoder()
  while (bytes.length >= at + 4) {
    const head = ascii.decode(bytes.subarray(at, at + 4))
    if (!/^[0-9a-f]{4}$/.test(head)) return { kind: 'bad', why: 'not a pkt-line' }
    const length = Number.parseInt(head, 16)
    if (length === 0) return { kind: 'read', push: { raw: bytes, commands, capabilities } }
    // A push certificate or a shallow line before the commands: git sends
    // neither through a proxy it was not asked to sign for, and anything not
    // a command is refused rather than passed unread.
    if (length < 4) return { kind: 'bad', why: 'a pkt-line shorter than its header' }
    if (bytes.length < at + length) break
    let line = ascii.decode(bytes.subarray(at + 4, at + length))
    const nul = line.indexOf('\0')
    if (nul >= 0) {
      capabilities = line
        .slice(nul + 1)
        .trim()
        .split(' ')
        .filter(Boolean)
      line = line.slice(0, nul)
    }
    const parts = line.replace(/\n$/, '').split(' ')
    if (parts.length !== 3) return { kind: 'bad', why: `not a ref update: ${line.slice(0, 80)}` }
    const [old, next, ref] = parts as [string, string, string]
    if (!/^[0-9a-f]{40}([0-9a-f]{24})?$/.test(old) || !/^[0-9a-f]{40}([0-9a-f]{24})?$/.test(next)) {
      return { kind: 'bad', why: `not a ref update: ${line.slice(0, 80)}` }
    }
    commands.push({ old, next, ref })
    at += length
  }
  if (bytes.length > COMMANDS_MOST) return { kind: 'bad', why: 'the command list is too long' }
  return { kind: 'more' }
}

export interface RefVerdict {
  ref: string
  /** Null where the update is allowed. */
  why: string | null
}

/** The task's own branch, `refs/heads/tade/<name>`, for a task `<project>/<name>`, or the one its box was made on: what its checkout is on. */
export function ownBranch(task: string, branch?: string): string {
  if (branch) return `refs/heads/${branch}`
  return `refs/heads/tade/${task.slice(task.indexOf('/') + 1)}`
}

/** Each update against the rule. One refused refuses the whole push: git applies a push together. */
export function judgePush(
  task: string,
  commands: readonly RefUpdate[],
  branch?: string,
): RefVerdict[] {
  const own = ownBranch(task, branch)
  return commands.map(({ next, ref }) => {
    const under = ref.startsWith(`${own}/`) && ref.length > own.length + 1
    if ((ref !== own && !under) || ref.includes('..') || ref.endsWith('/')) {
      return { ref, why: `only ${own} and ${own}/* may be pushed` }
    }
    if (next === ZERO || next === ZERO_256) return { ref, why: 'deleting a branch is not allowed' }
    return { ref, why: null }
  })
}

const pkt = (body: Uint8Array | string): Uint8Array => {
  const b = typeof body === 'string' ? new TextEncoder().encode(body) : body
  const head = new TextEncoder().encode((b.length + 4).toString(16).padStart(4, '0'))
  const out = new Uint8Array(head.length + b.length)
  out.set(head)
  out.set(b, head.length)
  return out
}

const join = (parts: readonly Uint8Array[]): Uint8Array => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let at = 0
  for (const p of parts) {
    out.set(p, at)
    at += p.length
  }
  return out
}

/**
 * The report git prints as `! [remote rejected] <ref> (<why>)` for each ref,
 * in the side band where the client asked for one, with a line saying the
 * push never reached the forge.
 */
export function refusedReport(
  capabilities: readonly string[],
  verdicts: readonly RefVerdict[],
): Uint8Array {
  const FLUSH = new TextEncoder().encode('0000')
  const report = join([
    pkt('unpack ok\n'),
    ...verdicts.map((v) => pkt(`ng ${v.ref} ${v.why ?? 'refused with the rest of this push'}\n`)),
    FLUSH,
  ])
  const sideband = capabilities.includes('side-band-64k') || capabilities.includes('side-band')
  if (!sideband) return report
  const band = (n: number, body: Uint8Array | string) =>
    pkt(join([Uint8Array.of(n), typeof body === 'string' ? new TextEncoder().encode(body) : body]))
  return join([
    band(2, 'tade egress: this push was refused before it reached the forge\n'),
    band(1, report),
    FLUSH,
  ])
}
