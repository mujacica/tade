import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { readAssets } from '../src/assets.ts'
import { filesFor } from '../src/files.ts'

// A change to the away view's files reaches a phone without Tade restarting:
// the same listener's `/sw.js` is new bytes — which is what a browser compares
// to decide there is a new shell — and the file is the new one. And a folder
// caught half way through an edit is never what is served.

/** A folder holding a whole shell, the way `assets/` does. */
async function shellFolder(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'tade-shell-'))
  await mkdir(join(dir, 'next'))
  await writeFile(join(dir, 'next/index.html'), '<!doctype html><title>Tade</title>')
  await writeFile(join(dir, 'next/pair.html'), '<!doctype html><title>Pair</title>')
  await writeFile(join(dir, 'next/aside.js'), 'export const said = 1\n')
  await writeFile(join(dir, 'sw.js'), 'self.addEventListener("fetch", () => {})\n')
  return dir
}

/** What one request is answered with: its status and its bytes. */
async function answer(
  files: ReturnType<typeof filesFor>,
  path: string,
): Promise<{ status: number; body: string }> {
  let status = 0
  let body = ''
  const res = {
    writeHead: (code: number) => {
      status = code
      return res
    },
    end: (bytes?: Buffer) => {
      body = bytes?.toString() ?? ''
    },
  } as unknown as ServerResponse
  const req = { headers: {} } as IncomingMessage
  if (path === '/sw.js') await files.worker(req, res)
  else await files.asset(req, res, path)
  return { status, body }
}

describe('the page’s files, read again where they are served', () => {
  it('serves a new worker and the new file once the folder is read again, from the same listener', async () => {
    const dir = await shellFolder()
    try {
      const files = filesFor({ serving: true, reading: () => readAssets(dir) })
      const before = await answer(files, '/sw.js')
      expect(before.status).toBe(200)
      await writeFile(join(dir, 'next/aside.js'), 'export const said = 2\n')
      // Nothing moves until the folder has settled and is read again.
      expect((await answer(files, '/sw.js')).body).toBe(before.body)
      expect(await files.refresh()).toBe(true)
      const after = await answer(files, '/sw.js')
      expect(after.body).not.toBe(before.body)
      expect(after.body.match(/"version":"([^"]+)"/)?.[1]).not.toBe(
        before.body.match(/"version":"([^"]+)"/)?.[1],
      )
      expect((await answer(files, '/assets/next/aside.js')).body).toContain('said = 2')
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('keeps the shell it served where the folder is caught without a page or the worker', async () => {
    const dir = await shellFolder()
    try {
      const files = filesFor({ serving: true, reading: () => readAssets(dir) })
      const before = await answer(files, '/sw.js')
      // An agent half way through moving the page: for a moment there is none.
      await rm(join(dir, 'next/index.html'))
      await writeFile(join(dir, 'next/aside.js'), 'export const said = 3\n')
      expect(await files.refresh()).toBe(false)
      expect((await answer(files, '/sw.js')).body).toBe(before.body)
      expect((await answer(files, '/')).status).toBe(200)
      expect((await answer(files, '/assets/next/aside.js')).body).toContain('said = 1')
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('keeps the shell it served where the read fails, and says so to whoever asked', async () => {
    const dir = await shellFolder()
    let fail = false
    try {
      const files = filesFor({
        serving: true,
        reading: () => (fail ? Promise.reject(new Error('busy')) : readAssets(dir)),
      })
      const before = await answer(files, '/sw.js')
      fail = true
      await expect(files.refresh()).rejects.toThrow('busy')
      expect((await answer(files, '/sw.js')).body).toBe(before.body)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })
})
