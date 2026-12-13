import { createHash } from 'node:crypto'
import type { BoxExtras, Carried, NodeVerb } from '@tade/protocol/node'
import { PACKED_MOST, unpackExtras } from '@tade/protocol/packed'
import { describe, expect, it } from 'vitest'
import { fitExtras } from '../src/carry.ts'

/** A node as far as carrying asks it: it keeps what is carried, a chunk at a time, in order. */
function node(kept: Map<string, Buffer> = new Map()) {
  const asked: NodeVerb[] = []
  const parts = new Map<string, Buffer[]>()
  return {
    asked,
    kept,
    ask: async (verb: NodeVerb, body: unknown): Promise<never> => {
      asked.push(verb)
      if (verb === 'has') {
        const { shas } = body as { shas: string[] }
        return { has: shas.filter((sha) => kept.has(sha)) } as never
      }
      if (verb === 'carry') {
        const { sha, total, offset, base64 } = body as {
          sha: string
          total: number
          offset: number
          base64: string
        }
        const got = parts.get(sha) ?? []
        expect(offset).toBe(got.reduce((n, one) => n + one.length, 0))
        got.push(Buffer.from(base64, 'base64'))
        parts.set(sha, got)
        const whole = Buffer.concat(got)
        if (whole.length === total) kept.set(sha, whole)
        return { sha, have: whole.length } as never
      }
      throw new Error(`not asked here: ${verb}`)
    },
  }
}

/** A skill as big as `bytes`, which does not pack away: random-ish text. */
function skill(name: string, bytes: number): Carried {
  let text = ''
  for (let at = 0; text.length < bytes; at++)
    text += createHash('sha256').update(`${name}${at}`).digest('hex')
  return { name, kind: 'folder', files: [{ path: 'SKILL.md', text: text.slice(0, bytes) }] }
}

describe('what an agent is carried', () => {
  it('rides the launch where it fits, and asks the node nothing', async () => {
    const at = node()
    const extras: BoxExtras = { instructions: 'work well', skills: [skill('small', 200)] }
    expect(unpackExtras(await fitExtras(at, extras))).toEqual(extras)
    expect(at.asked).toEqual([])
  })

  it('is put on the node by its hash where it would not fit, and named in the launch', async () => {
    const at = node()
    const big = skill('big', PACKED_MOST * 2)
    const extras: BoxExtras = {
      instructions: 'work well',
      skills: [big],
      extensions: [skill('ext', 100)],
    }
    const packed = await fitExtras(at, extras)
    const sent = unpackExtras(packed)
    expect(sent.instructions).toBe('work well')
    expect(sent.skills).toBeUndefined()
    expect(sent.stored?.map((one) => one.for)).toEqual(['skills', 'extensions'])
    const sha = sent.stored?.[0]?.sha as string
    expect(JSON.parse(at.kept.get(sha)?.toString('utf8') ?? 'null')).toEqual(big)
    expect(at.asked.filter((verb) => verb === 'carry').length).toBeGreaterThan(1)
    // Launched again, nothing is carried twice.
    at.asked.length = 0
    await fitExtras(at, extras)
    expect(at.asked).toEqual(['has'])
  })

  it('is refused in words where what is not a piece is too big', async () => {
    const at = node()
    await expect(
      fitExtras(at, { instructions: skill('words', PACKED_MOST * 3).files[0]?.text ?? '' }),
    ).rejects.toThrow(/past the .* one launch can carry/)
  })
})
