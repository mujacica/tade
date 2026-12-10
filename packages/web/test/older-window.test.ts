import { readFile } from 'node:fs/promises'
import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { devicesIn, devicesPath } from '../src/devices.ts'
import { writeCode } from '../src/pending.ts'
import { homeFor } from './harness.ts'

// TADE-Y: a window opened before every device was the person's own (95e8b960)
// keeps that code for as long as it stays open, while `tade web pair` runs
// what is installed now. A line the newer shell wrote had no `scopes`,
// `projects` or `granted`, the older window's strict schema required them,
// and the device it had just let in was refused as having no session.
//
// The schema below is that window's `pending` line, copied
// from 95e8b960^ (`packages/web/src/devices.ts`) and frozen: they are what a
// line written outside the window has to pass.

const SCOPES = z.enum([
  'read',
  'answer',
  'steer',
  'ask',
  'draft',
  'agents',
  'projects',
  'configure',
])
const GRANTS = z.enum([
  'titles',
  'intent',
  'notes',
  'findings',
  'spend',
  'reviews',
  'accounts',
  'talk',
  'requests',
  'material',
  'workflows',
  'lanes',
  'settings',
])

const OlderPending = z.strictObject({
  kind: z.literal('pending'),
  device: z.string().regex(/^[0-9a-f]{16}$/),
  at: z.string(),
  until: z.string(),
  digest: z.string().regex(/^[0-9a-f]{64}$/),
  host: z.string().max(260),
  label: z.string().max(120),
  scopes: z.array(SCOPES),
  projects: z.array(z.string()).nullable(),
  granted: z.array(GRANTS),
})

async function linesIn(home: string): Promise<unknown[]> {
  const text = await readFile(devicesPath(home), 'utf8')
  return text
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => JSON.parse(line))
}

describe('a line `tade web pair` writes, read by a window opened before it', () => {
  it('is a code the older window can claim, as its own `tade web pair` wrote one', async () => {
    const home = await homeFor('older-pending')
    const code = await writeCode(home, { host: 'mac.example.ts.net', label: '' }, Date.now())
    const [line] = await linesIn(home)
    const older = OlderPending.parse(line)
    expect(older).toMatchObject({ device: code.device, projects: null })
    expect(older.scopes).toEqual(SCOPES.options)
    const read = devicesIn(await readFile(devicesPath(home), 'utf8'))
    expect(read.skipped).toBe(0)
    expect(read.pending.map((one) => one.id)).toEqual([code.device])
  })
})
