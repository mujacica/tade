import type { IncomingMessage, ServerResponse } from 'node:http'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { type Asset, etagOf } from '../src/assets.ts'
import { filesFor } from '../src/files.ts'
import { ask, closeAll, start } from './harness.ts'

// What the first page asked for waits on. The folder was read again for it, one
// file after another, and on a hub that was 5 to 6 s. Counted and never timed:
// how long a read takes is the machine's, and how often it is made is ours.

const counted = vi.hoisted(() => ({ reads: 0, open: 0, most: 0 }))

vi.mock('node:fs/promises', async (importOriginal) => {
  const real = await importOriginal<typeof import('node:fs/promises')>()
  const readFile = async (...args: Parameters<typeof real.readFile>) => {
    if (!String(args[0]).includes('/assets/')) return real.readFile(...args)
    counted.reads += 1
    counted.open += 1
    counted.most = Math.max(counted.most, counted.open)
    try {
      return await real.readFile(...args)
    } finally {
      counted.open -= 1
    }
  }
  return { ...real, readFile }
})

afterEach(closeAll)

describe('the first page after Tade starts', () => {
  it('is answered from what opening the listener read, and reads no file itself', async () => {
    const one = await start()
    const opened = counted.reads
    expect(opened).toBeGreaterThan(0)
    const got = await Promise.all(
      ['/', '/next', '/sw.js', '/assets/next/desk.css'].map((path) => ask(one, path)),
    )
    expect(got.map((answer) => answer.status)).toEqual([200, 200, 200, 200])
    expect(counted.reads - opened).toBe(0)
  })

  it('reads the files together, and not each after the last', async () => {
    counted.most = 0
    await start()
    expect(counted.most).toBeGreaterThan(1)
  })
})

describe('the folder, read for whoever asks', () => {
  /** A file as the folder holds it, and an answer to write it to. */
  const fileOf = (body: string): Asset => {
    const bytes = Buffer.from(body)
    return { path: 'index.html', bytes, type: 'text/html; charset=utf-8', etag: etagOf(bytes) }
  }
  const folder = (body: string) => new Map([['next/index.html', fileOf(body)]])
  async function page(files: ReturnType<typeof filesFor>): Promise<string> {
    let sent = ''
    const res = {
      writeHead: () => res,
      end: (bytes: Buffer) => {
        sent = bytes.toString()
      },
    } as unknown as ServerResponse
    await files.asset({ headers: {} } as IncomingMessage, res, '/')
    return sent
  }

  it('is read once for requests that arrive while it is being read', async () => {
    let reads = 0
    const files = filesFor({
      serving: true,
      reading: async () => {
        reads += 1
        return folder('one')
      },
    })
    expect(await Promise.all([page(files), page(files), page(files)])).toEqual([
      'one',
      'one',
      'one',
    ])
    expect(reads).toBe(1)
  })

  it('is read again after a change, even one made while it was being read', async () => {
    const answers: ((read: Map<string, Asset>) => void)[] = []
    const files = filesFor({
      serving: true,
      reading: () => new Promise((done) => answers.push(done)),
    })
    const before = page(files)
    files.reset()
    const after = page(files)
    answers[0]?.(folder('old'))
    await before
    answers[1]?.(folder('new'))
    expect(await after).toBe('new')
    expect(await page(files)).toBe('new')
    expect(answers).toHaveLength(2)
  })

  it('is read again after a read that failed', async () => {
    let reads = 0
    const files = filesFor({
      serving: true,
      reading: async () => {
        reads += 1
        if (reads === 1) throw new Error('gone')
        return folder('there')
      },
    })
    await expect(page(files)).rejects.toThrow('gone')
    expect(await page(files)).toBe('there')
  })
})
