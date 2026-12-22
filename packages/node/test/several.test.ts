import { join } from 'node:path'
import { makeBundle, pieceOf, tipsOf } from '@tade/core/git-bundle'
import { OwnLabels } from '@tade/core/machine-labels'
import { makeScriptedIndex } from '@tade/journal-index-scripted'
import { describe, expect, it } from 'vitest'
import { mkrepo, tmp } from '../../../test/fixtures/mkrepo.ts'
import { NodeAgent } from '../src/node.ts'
import { DRAIN_FILE } from '../src/report.ts'

// A node among several (design §11): it says what it is and how full it is,
// stays drained across a restart until somebody undrains it — which is what
// makes an upgrade "drain, wait, restart, undrain" — and takes a repository
// whose path is only on its master's machine as a bundle into its mirror.

const open = (home: string) =>
  NodeAgent.open({
    home,
    name: 'far',
    provider: 'none',
    secret: () => undefined,
    makeIndex: makeScriptedIndex,
    labels: ['gpu'],
    // Worked out on a Linux machine with Docker and nothing else, without asking this one.
    ownLabels: new OwnLabels({
      platform: 'linux',
      arch: 'x64',
      env: {},
      isDir: async () => false,
      look: async (command) =>
        command === 'docker'
          ? { code: 0, stdout: 'Docker version 28\n', stderr: '', timedOut: false, missing: false }
          : { code: 127, stdout: '', stderr: '', timedOut: false, missing: true },
    }),
    maxBoxes: 3,
    version: '0.5.0',
  })

describe('a node among several', () => {
  it('reports what it is, how full, and whether it is draining — and stays drained across a restart', async () => {
    const home = join(tmp('tade-node-several-'), 'node')
    let node = await open(home)
    try {
      const report = await node.report()
      expect(report).toMatchObject({
        provider: { name: 'none', boundary: 'none', billing: 'own-hardware' },
        // Set by hand first, then what it worked out about itself.
        labels: ['gpu', 'os-linux', 'arch-x64', 'docker'],
        maxBoxes: 3,
        boxes: [],
        version: '0.5.0',
        draining: false,
      })
      expect(report.cpus).toBeGreaterThan(0)
      await node.drain(true)
      expect(node.draining).toBe(true)
    } finally {
      await node.close()
    }
    node = await open(home)
    try {
      expect((await node.report()).draining).toBe(true)
      await node.drain(false)
      expect((await node.report()).draining).toBe(false)
    } finally {
      await node.close()
    }
    const { existsSync } = await import('node:fs')
    expect(existsSync(join(home, DRAIN_FILE))).toBe(false)
  })

  it('takes a repository its master holds at a path of its own as a bundle into its mirror, and fetches nothing for it after', async () => {
    const repo = mkrepo()
    repo.git('checkout', '-q', '-b', 'tade/x')
    repo.commit('work', { 'a.txt': 'a\n' })
    // As the master names it: a path that is not on this node's machine.
    const from = '/nowhere/on/this/machine/repo'
    const node = await open(join(tmp('tade-node-seed-'), 'node'))
    try {
      expect(await node.mirror(from)).toEqual([])
      const file = join(tmp(), 'seed.bundle')
      const made = await makeBundle(repo.root, ['--branches'], await node.mirror(from), file)
      expect(made.file).not.toBeNull()
      let offset = 0
      let done = false
      while (!done) {
        const said = await node.seed({
          from,
          sha: made.sha256,
          total: made.size,
          offset,
          base64: await pieceOf(file, offset),
        })
        offset = said.have
        done = said.done
      }
      expect((await node.mirror(from)).sort()).toEqual((await tipsOf(repo.root)).sort())
      expect(await node.mirrors.held()).toEqual([from])
      // Warm from what it was handed: no fetch from a path it cannot read, and no word of one.
      const said: string[] = []
      node.onWritten((event) => said.push(event.type))
      await node.mirrors.warm(from)
      expect(said).toEqual([])
      // A piece with the wrong hash is refused, and nothing is fetched from it.
      const wrong = async () => {
        for (let at = 0; ; ) {
          const one = await node.seed({
            from,
            sha: 'f'.repeat(64),
            total: made.size,
            offset: at,
            base64: await pieceOf(file, at),
          })
          if (one.done) return
          at = one.have
        }
      }
      await expect(wrong()).rejects.toThrow('the bundle is not what its sha256 said')
    } finally {
      await node.close()
    }
  })
})
