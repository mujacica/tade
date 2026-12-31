import { mkdirSync, writeFileSync } from 'node:fs'
import { request } from 'node:http'
import { join } from 'node:path'
import type { Arm } from '@tade/core'
import type { SkillSaid } from '@tade/harnesses-core'
import { chatRev } from '@tade/web'
import { afterEach, describe, expect, it } from 'vitest'
import { tmp } from '../../../../test/fixtures/mkrepo.ts'
import { emptyTranscript, said, type Transcript } from '../../src/transcript.ts'
import type { TalkWith } from '../../src/wire/web-asking.ts'
import { ask, COOKIE, closeAll, KEY, type Machine, machine, paired } from './away-harness.ts'

// Several orchestrators, from a page: over a real listener, each conversation is read by its name
// and by nothing else, and words go to the one they name. Each has marker words of its own.

afterEach(closeAll)

const MARKERS = { northwind: 'quokka in the ledger', bluefin: 'axolotl in the tides' }
type Company = keyof typeof MARKERS

type Heard = [id: string, words: string, arm: Arm, skill?: SkillSaid]

async function several(): Promise<{ one: Machine; heard: Heard[] }> {
  const heard: Heard[] = []
  const skillsAt = tmp('tade-away-talk-skills-')
  for (const id of Object.keys(MARKERS)) {
    mkdirSync(join(skillsAt, id))
    writeFileSync(join(skillsAt, id, 'SKILL.md'), '---\nname: close\n---\nClose it.\n')
  }
  const conversation = (id: Company): TalkWith => {
    const transcript: Transcript = said(emptyTranscript(), MARKERS[id], 1_000)
    return {
      transcript: () => transcript,
      earlier: async () => true,
      asked: async () => [],
      theirs: async () => new Set(),
      talk: {
        arm: () => ({ how: 'local' }),
        busy: () => id === 'bluefin',
        whose: () => '',
        askRemote: async (words, arm, _files, skill) => {
          heard.push([id, words, arm, ...(skill ? [skill] : [])] as Heard)
        },
        stopTurn: async () => {
          heard.push([id, 'stopped', { how: 'local' }])
          return true
        },
        remoteSaid: () => {},
        theirSaid: () => {},
        skills: async () => ({
          skills: [
            {
              name: `${id}-close`,
              word: `${id}-close`,
              folder: `${id}-close`,
              about: 'Closes the books.',
              path: join(skillsAt, id, 'SKILL.md'),
              from: 'project' as const,
              cwd: null,
              whose: id,
              off: null,
            },
          ],
          why: null,
        }),
      },
    }
  }
  const all = { northwind: conversation('northwind'), bluefin: conversation('bluefin') }
  const one = await machine({
    talking: true,
    ask: async (words, arm) => {
      heard.push(['tade', words, arm])
    },
    talks: () => [
      { id: null, name: 'Tade', busy: false, last: null, fresh: false, projects: ['app'] },
      { id: 'northwind', name: 'Northwind', busy: false, last: 1_000, fresh: true, projects: [] },
      { id: 'bluefin', name: 'Bluefin', busy: true, last: 1_000, fresh: false, projects: [] },
    ],
    talkWith: (id) => (id === 'northwind' || id === 'bluefin' ? all[id] : null),
  })
  await paired(one.home, one.port)
  await one.away.open()
  return { one, heard }
}

function read(port: number, path: string): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    request({ host: '127.0.0.1', port, path, headers: { cookie: COOKIE } }, (res) => {
      let body = ''
      res.on('data', (chunk: Buffer) => {
        body += chunk.toString()
      })
      res.on('end', () => resolve({ status: res.statusCode ?? 0, body }))
    })
      .on('error', reject)
      .end()
  })
}

const words = (over: object = {}) => ({
  was: chatRev({ busy: false }),
  key: KEY,
  rev: 0,
  said: 'what is late?',
  ...over,
})

describe('several orchestrators on a page', () => {
  it('are listed by name, with nothing any of them said', async () => {
    const { one } = await several()
    const { body } = await read(one.port, '/api/snapshot')
    expect(JSON.parse(body).you.talks.map((each: { name: string }) => each.name)).toEqual([
      'Tade',
      'Northwind',
      'Bluefin',
    ])
    for (const marker of Object.values(MARKERS)) expect(body).not.toContain(marker)
  })

  it('are each read by name, with their own words and no work of the machine’s', async () => {
    const { one } = await several()
    for (const path of ['/api/snapshot?o=northwind', '/api/chat?before=9999&o=northwind']) {
      const { status, body } = await read(one.port, path)
      expect(status).toBe(200)
      expect(body, path).toContain(MARKERS.northwind)
      expect(body, path).not.toContain(MARKERS.bluefin)
    }
    const whole = JSON.parse((await read(one.port, '/api/snapshot?o=northwind')).body)
    expect(whole.tasks).toEqual([])
    expect(whole.projects).toEqual([])
    expect((await read(one.port, '/api/snapshot?o=nobody')).status).toBe(404)
    expect((await read(one.port, '/api/snapshot?o=../etc')).status).toBe(404)
  })

  it('are told what is said to them, and nobody else is', async () => {
    const { one, heard } = await several()
    expect((await ask(one.port, 'ask', words({ to: 'northwind' }))).status).toBe(200)
    expect((await ask(one.port, 'ask', words({ key: `${KEY}2` }))).status).toBe(200)
    expect(heard.map(([id, said]) => [id, said])).toEqual([
      ['northwind', 'what is late?'],
      ['tade', 'what is late?'],
    ])
    expect(heard[0]?.[2]).toMatchObject({ how: 'owner', theirs: true })
    // One that has gone since is said, and its words go to no other.
    const gone = await ask(one.port, 'ask', words({ key: `${KEY}3`, to: 'gone' }))
    expect(gone.status).not.toBe(200)
    expect(heard).toHaveLength(2)
  })

  it('are each asked for their own skills by name, and for no other’s', async () => {
    const { one, heard } = await several()
    const listed = async (path: string) =>
      JSON.parse((await read(one.port, path)).body) as {
        skills: { word: string }[]
        commands: { word: string }[]
      }
    const northwind = await listed('/api/talk/skills?o=northwind')
    expect(northwind.skills.map((each) => each.word)).toEqual(['northwind-close'])
    expect(northwind.commands).toEqual([])
    expect((await listed('/api/talk/skills')).skills).toEqual([])
    expect((await read(one.port, '/api/talk/skills?o=nobody')).status).toBe(404)
    const said = '/northwind-close the month'
    expect((await ask(one.port, 'ask', words({ said, to: 'northwind' }))).status).toBe(200)
    expect(heard.at(-1)?.[3]).toMatchObject({ name: 'northwind-close', text: 'Close it.' })
    // Another's is only words to one that does not have it.
    expect(
      (await ask(one.port, 'ask', words({ said, key: `${KEY}4`, to: 'bluefin' }))).status,
    ).toBe(200)
    expect(heard.at(-1)?.[0]).toBe('bluefin')
    expect(heard.at(-1)?.[3]).toBeUndefined()
  })

  it('are stopped one at a time', async () => {
    const { one, heard } = await several()
    const stop = { was: chatRev({ busy: true }), key: KEY, rev: 0, to: 'bluefin' }
    expect((await ask(one.port, 'stop', stop)).status).toBe(200)
    expect(heard.map(([id]) => id)).toEqual(['bluefin'])
  })
})
