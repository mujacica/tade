import { existsSync, utimesSync } from 'node:fs'
import { join } from 'node:path'
import { CARRY_CHUNK, type Carried, NODE_ANSWERS } from '@tade/protocol/node'
import { describe, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { PIECE_KEPT_MS, Pieces, pieceOf, putPiece } from '../src/pieces.ts'

// A piece of what an agent is carried, too big for its launch, put on its
// node a chunk at a time by its hash (`tade/1`'s `carry`), and read in where a
// launch names it (`BoxExtras.stored`).

/** A skill far bigger than one launch could carry: a megabyte of words. */
const BIG: Carried = {
  name: 'big-skill',
  kind: 'folder',
  files: [
    { path: 'SKILL.md', text: 'Read the reference before you start.\n' },
    { path: 'reference.md', text: 'All work and no play. '.repeat(50_000) },
  ],
}

/** A piece carried as a server carries it: in order, a chunk at a time. */
async function carryAll(pieces: Pieces, carried: Carried) {
  const { bytes, sha } = pieceOf(carried)
  const step = (CARRY_CHUNK / 4) * 3
  let answer = { sha, have: 0 }
  for (let offset = 0; offset < bytes.length; offset += step) {
    answer = await pieces.carry({
      sha,
      total: bytes.length,
      offset,
      base64: bytes.subarray(offset, offset + step).toString('base64'),
    })
    expect(NODE_ANSWERS.carry.parse(answer)).toEqual(answer)
  }
  return { sha, answer, total: bytes.length }
}

describe('a piece carried to a node', () => {
  it('is kept once whole, said kept after, and read into the launch that names it', async () => {
    const pieces = new Pieces(tmp('tade-pieces-'))
    const { sha, answer, total } = await carryAll(pieces, BIG)
    expect(total).toBeGreaterThan(1024 ** 2)
    expect(answer).toEqual({ sha, have: total })
    expect(await pieces.has([sha, 'f'.repeat(64)])).toEqual([sha])
    // Carried again, it is the one kept: nothing is written twice.
    expect(await pieces.carry({ sha, total, offset: 0, base64: 'AA==' })).toEqual({
      sha,
      have: total,
    })
    const extras = await pieces.resolve({
      instructions: 'Be brief.',
      skills: [{ name: 'small', kind: 'folder', files: [] }],
      stored: [{ for: 'skills', sha }],
    })
    expect(extras).not.toHaveProperty('stored')
    expect(extras.instructions).toBe('Be brief.')
    expect(extras.skills?.map((one) => one.name)).toEqual(['small', 'big-skill'])
    expect(extras.skills?.[1]).toEqual(BIG)
  })

  it('refuses a chunk out of order, and keeps nothing that is not what its hash names', async () => {
    const pieces = new Pieces(tmp('tade-pieces-'))
    const { bytes, sha } = pieceOf(BIG)
    const chunk = bytes.subarray(0, 3_000).toString('base64')
    await pieces.carry({ sha, total: bytes.length, offset: 0, base64: chunk })
    await expect(
      pieces.carry({ sha, total: bytes.length, offset: 9_000, base64: chunk }),
    ).rejects.toThrow(/carried in order: this node has 3000 bytes/)
    // Whole, but not what the hash says.
    const other = Buffer.from('{"name":"x","kind":"folder","files":[]}')
    await expect(
      pieces.carry({ sha, total: other.length, offset: 0, base64: other.toString('base64') }),
    ).rejects.toThrow(/not what that hash names/)
    expect(await pieces.has([sha])).toEqual([])
  })

  it('refuses a launch naming a piece it does not have, or one that is not a carried piece', async () => {
    const home = tmp('tade-pieces-')
    const pieces = new Pieces(home)
    const missing = 'a'.repeat(64)
    await expect(pieces.resolve({ stored: [{ for: 'extensions', sha: missing }] })).rejects.toThrow(
      /names a piece this node does not have \(aaaaaaaaaaaa\)/,
    )
    const bad = await putPiece(home, { name: '../out', kind: 'folder', files: [] } as Carried)
    await expect(pieces.resolve({ stored: [{ for: 'skills', sha: bad }] })).rejects.toThrow(
      /is not a carried piece/,
    )
  })

  it('removes a piece nobody asked for in a month, and keeps one used since', async () => {
    const home = tmp('tade-pieces-')
    const pieces = new Pieces(home)
    const old = await putPiece(home, { name: 'old', kind: 'folder', files: [] })
    const used = await putPiece(home, { name: 'used', kind: 'folder', files: [] })
    const now = Date.now()
    const then = new Date(now - PIECE_KEPT_MS - 60_000)
    utimesSync(join(home, 'c', old), then, then)
    utimesSync(join(home, 'c', used), then, then)
    await pieces.resolve({ stored: [{ for: 'skills', sha: used }] })
    expect(await pieces.sweep(now)).toBe(1)
    expect(existsSync(join(home, 'c', old))).toBe(false)
    expect(await pieces.has([used])).toEqual([used])
  })
})
