import { EventEmitter } from 'node:events'
import type { Socket } from 'node:net'
import { describe, expect, it } from 'vitest'
import { happyEyeballs, interleave, isPublic } from '../src/dial.ts'

describe('a public address', () => {
  it.each([
    ['1.1.1.1', true],
    ['160.79.104.10', true],
    ['2607:6bc0::10', true],
    ['127.0.0.1', false],
    ['10.0.0.8', false],
    ['172.20.1.1', false],
    ['192.168.1.1', false],
    ['169.254.169.254', false],
    ['100.100.1.1', false],
    ['0.0.0.0', false],
    ['224.0.0.1', false],
    ['198.18.0.1', false],
    ['::1', false],
    ['::', false],
    ['fd00::1', false],
    ['fe80::1', false],
    ['ff02::1', false],
    ['2001:db8::1', false],
    ['64:ff9b::7f00:1', false],
    ['::ffff:127.0.0.1', false],
    ['::ffff:1.1.1.1', true],
    ['not an address', false],
  ])('%s is %s', (address, expected) => {
    expect(isPublic(address)).toBe(expected)
  })
})

describe('happy eyeballs', () => {
  it('alternates families, starting with the one the resolver put first', () => {
    const said = [
      { address: 'a1', family: 6 },
      { address: 'a2', family: 6 },
      { address: 'b1', family: 4 },
    ]
    expect(interleave(said)).toEqual(['a1', 'b1', 'a2'])
    expect(interleave([])).toEqual([])
  })

  /** A connect that does, for each address, what the test says: connect after ms, fail after ms, or never answer. */
  function scripted(plan: Record<string, { connect?: number; fail?: number }>) {
    const tried: string[] = []
    const destroyed: string[] = []
    const connect = ((options: { host: string }) => {
      tried.push(options.host)
      const socket = new EventEmitter() as EventEmitter & { destroy(): void }
      socket.destroy = () => destroyed.push(options.host)
      const step = plan[options.host] ?? {}
      if (step.connect !== undefined) setTimeout(() => socket.emit('connect'), step.connect)
      if (step.fail !== undefined)
        setTimeout(() => socket.emit('error', new Error('refused')), step.fail)
      return socket as unknown as Socket
    }) as never
    return { connect, tried, destroyed }
  }

  it('tries the next address when the first does not answer, and closes the loser', async () => {
    const s = scripted({ v6: {}, v4: { connect: 5 } })
    const won = await happyEyeballs(['v6', 'v4'], 443, { connect: s.connect, delayMs: 20 })
    expect(won.address).toBe('v4')
    expect(s.tried).toEqual(['v6', 'v4'])
    expect(s.destroyed).toEqual(['v6'])
  })

  it('starts the next at once when one fails, rather than after the delay', async () => {
    const s = scripted({ a: { fail: 1 }, b: { connect: 1 } })
    const started = Date.now()
    const won = await happyEyeballs(['a', 'b'], 443, { connect: s.connect, delayMs: 5_000 })
    expect(won.address).toBe('b')
    expect(Date.now() - started).toBeLessThan(2_000)
  })

  it('says every failure when none connects, and gives up at its deadline', async () => {
    const s = scripted({ a: { fail: 1 }, b: { fail: 2 } })
    await expect(
      happyEyeballs(['a', 'b'], 443, { connect: s.connect, delayMs: 1 }),
    ).rejects.toThrow('every address failed: a: refused; b: refused')
    const quiet = scripted({ a: {} })
    await expect(
      happyEyeballs(['a'], 443, { connect: quiet.connect, timeoutMs: 30 }),
    ).rejects.toThrow(/no address answered in 30 ms/)
    expect(quiet.destroyed).toEqual(['a'])
    await expect(happyEyeballs([], 443)).rejects.toThrow(/no address/)
  })
})
