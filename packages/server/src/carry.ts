import { createHash } from 'node:crypto'
import { type BoxExtras, CARRY_CHUNK, CARRY_MOST } from '@tade/protocol/node'
import { packExtras } from '@tade/protocol/packed'
import type { NodeSession } from '@tade/protocol/serve'

// What a boxed agent is carried — skills and native extensions — that would
// not fit the one `launch` frame it used to ride (`PACKED_MOST`, 56 KB
// packed): put on its node first, by the hash of its content, and named in
// the launch instead (`BoxExtras.stored`). The node keeps a piece once, so the
// next launch with the same skill carries nothing but its name (`has`).
//
// **Inline where it fits.** A launch whose extras pack into the frame is sent
// as it always was; only one that would not moves its skills and extensions
// out, every one, so what a box is carried does not depend on which pieces
// happened to be small. What still does not fit — Tade's agent prompt and the
// tool list, which are not pieces — is refused in words, as before.

type Asker = Pick<NodeSession, 'ask'>

/**
 * `extras` packed for a launch on `node`: as they are where they fit, and
 * otherwise with every skill and extension carried to the node first.
 */
export async function fitExtras(node: Asker, extras: BoxExtras): Promise<string> {
  try {
    return packExtras(extras)
  } catch (tooBig) {
    const pieces = [
      ...(extras.skills ?? []).map((one) => ({ for: 'skills' as const, piece: one })),
      ...(extras.extensions ?? []).map((one) => ({ for: 'extensions' as const, piece: one })),
    ]
    if (pieces.length === 0) throw tooBig
    const stored: NonNullable<BoxExtras['stored']> = []
    const bytes = new Map<string, Buffer>()
    for (const one of pieces) {
      const data = Buffer.from(JSON.stringify(one.piece), 'utf8')
      if (data.length > CARRY_MOST)
        throw new Error(
          `${one.piece.name} is too big to carry into a box: ${data.length} bytes, past ${CARRY_MOST}`,
        )
      const sha = createHash('sha256').update(data).digest('hex')
      bytes.set(sha, data)
      stored.push({ for: one.for, sha })
    }
    await carryAll(node, bytes)
    const { skills: _s, extensions: _e, ...rest } = extras
    return packExtras({ ...rest, stored: [...(extras.stored ?? []), ...stored] })
  }
}

/** Each piece the node does not keep yet, carried a chunk at a time. */
async function carryAll(node: Asker, pieces: ReadonlyMap<string, Buffer>): Promise<void> {
  const { has } = await node.ask('has', { shas: [...pieces.keys()] })
  const kept = new Set(has)
  for (const [sha, data] of pieces) {
    if (kept.has(sha)) continue
    const text = data.toString('base64')
    // Chunks cut on base64's own four-character steps, so each decodes alone.
    const step = CARRY_CHUNK - (CARRY_CHUNK % 4)
    for (let at = 0; at < text.length; at += step) {
      const chunk = text.slice(at, at + step)
      const offset = (at / 4) * 3
      await node.ask('carry', { sha, total: data.length, offset, base64: chunk })
    }
  }
}
