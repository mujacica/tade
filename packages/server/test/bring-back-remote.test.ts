import { rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { makeBundle, pieceOf } from '@tade/core/git-bundle'
import type { NodeSession } from '@tade/protocol/serve'
import type { BoxedAgents } from '@tade/workbench/boxed'
import { EventLog } from '@tade/workbench/events'
import { Workbench } from '@tade/workbench/workbench'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkrepo, runGit, tmp } from '../../../test/fixtures/mkrepo.ts'
import { agentLane, boxFor, Nodes } from '../src/nodes.ts'

// Work coming back from a node on another machine (design §6.2, phase 5):
// the box's checkout is not on the master's disk, so the master cannot fetch
// from its `.git`. Its branch is carried over `tade/1` instead — a bundle of
// the commits the project's repository lacks, a piece at a time (`bundle`),
// put back together and checked against its hash — and fetched from that,
// only ever as a fast-forward, exactly as a checkout on this machine is.
//
// The node here is another home: its box's checkout is a clone in a folder of
// its own, which the master's workbench is told is somewhere it cannot read.

const TASK = 'demo/fix'
const BRANCH = 'tade/fix'

let repo: ReturnType<typeof mkrepo>
/** The box's checkout, in the node's home: never handed to the workbench as a path it can read. */
let checkout: string
let client: Workbench
let journal: EventLog
let asked: { verb: string; offset?: number }[]

/** A node holding the task's box, answering `bundle` from its checkout as `@tade/node`'s `NodeAgent.bundle` does. */
function remoteNode(): NodeSession {
  const made = new Map<string, { file: string; size: number; sha: string }>()
  return {
    device: 'd_far',
    ask: (async (verb: string, body: Record<string, unknown>) => {
      asked.push({ verb, ...(typeof body.offset === 'number' ? { offset: body.offset } : {}) })
      if (verb === 'boxes')
        return {
          boxes: [
            {
              box: boxFor(TASK),
              task: TASK,
              state: 'running',
              workdir: '/var/lib/tade-node/elsewhere/checkout',
              lanes: [{ lane: agentLane(TASK), alive: true }],
            },
          ],
        }
      if (verb === 'bundle') {
        const offset = body.offset as number
        if (offset === 0) {
          const file = join(tmp('tade-far-bundle-'), 'b.bundle')
          const bundled = await makeBundle(
            checkout,
            [`refs/heads/${body.branch as string}`],
            body.have as string[],
            file,
          )
          if (!bundled.file) return { size: 0, sha: '', offset: 0, base64: '' }
          made.set('one', { file, size: bundled.size, sha: bundled.sha256 })
        }
        const one = made.get('one')
        if (!one) throw new Error('no bundle begun')
        return { size: one.size, sha: one.sha, offset, base64: await pieceOf(one.file, offset) }
      }
      return {}
    }) as NodeSession['ask'],
    attach: async () => 'not here',
    reach: async () => 'not here',
  }
}

const tipOf = (dir: string, branch = BRANCH): string | null => {
  try {
    return runGit(dir, 'rev-parse', '--verify', '-q', `refs/heads/${branch}`).trim()
  } catch {
    return null
  }
}

beforeEach(async () => {
  asked = []
  repo = mkrepo()
  checkout = join(tmp('tade-node-home-'), 'checkout')
  runGit(repo.root, 'clone', '-q', '--no-hardlinks', '--', repo.root, checkout)
  runGit(checkout, 'checkout', '-q', '-B', BRANCH)
  const home = tmp('tade-master-')
  writeFileSync(join(home, 'config.yaml'), `projects:\n  demo:\n    root: ${repo.root}\n`)
  const nodes = new Nodes({ append: async () => {}, machine: null })
  nodes.join({} as never, remoteNode())
  const agents: BoxedAgents = {
    start: async (agent) => ({
      node: 'd_far',
      box: boxFor(agent.task),
      lane: agentLane(agent.task),
    }),
    stop: async () => true,
    // Where the node says the checkout is: a path on its machine, not this one.
    workdirOf: (task) => nodes.workdirOf(task),
    carryBack: (task, branch, have, file) => nodes.carryBack(task, branch, have, file),
  }
  journal = await EventLog.open({ path: join(home, 'events.jsonl') })
  client = await Workbench.open({ home, version: '9.9.9', held: { journal, agents } })
})

afterEach(async () => {
  await client.close().catch(() => {})
  await journal.close().catch(() => {})
  rmSync(checkout, { recursive: true, force: true })
})

describe('work in a box on another machine', () => {
  it('is carried back over the link as a bundle, in pieces, and fetched as a fast-forward', async () => {
    // Enough to need several pieces, and not compressible to fewer.
    const noise = Array.from({ length: 30_000 }, (_, i) =>
      ((i * 2654435761) % 4294967296).toString(36),
    ).join('\n')
    writeFileSync(join(checkout, 'big.txt'), noise)
    runGit(checkout, 'add', 'big.txt')
    runGit(checkout, 'commit', '-q', '-m', 'work in the box')
    const tip = tipOf(checkout)
    await client.bringBack(TASK)
    expect(tipOf(repo.root)).toBe(tip)
    expect(asked.filter((one) => one.verb === 'bundle').length).toBeGreaterThan(1)
    expect(await client.events({ types: ['warning'], task: TASK })).toEqual([])

    // Nothing new: only the first ask, answered with nothing to carry.
    asked = []
    await client.bringBack(TASK)
    expect(asked.filter((one) => one.verb === 'bundle')).toEqual([{ verb: 'bundle', offset: 0 }])
  })

  it('only fast-forwards: a branch the box rewrote is left in the box, and that is said', async () => {
    runGit(checkout, 'commit', '-q', '--allow-empty', '-m', 'one')
    await client.bringBack(TASK)
    runGit(checkout, 'commit', '-q', '--amend', '--allow-empty', '-m', 'one, rewritten')
    await client.bringBack(TASK)
    const said = (await client.events({ types: ['warning'], task: TASK })).map((one) =>
      String((one.detail as { message?: unknown }).message),
    )
    expect(said).toHaveLength(1)
    expect(said[0]).toMatch(/was not brought back to .*It is still in its box/)
    expect(tipOf(repo.root)).not.toBe(tipOf(checkout))
  })
})
