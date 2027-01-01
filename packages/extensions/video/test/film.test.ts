import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { tmp } from '../../../../test/fixtures/mkrepo.ts'
import { filmFrom, filmPaths, notLooked, notSpoken, pageKey, voiceKey } from '../src/film.ts'

// What a film says, read; and what is still to be done to it.

const SCENES = [
  { id: 'open', say: 'Why  is\nthat?' },
  { id: 'sun', say: 'It takes 365 days.', gap: 1.2 },
]
const written = (over: Record<string, unknown> = {}) =>
  JSON.stringify({ title: 'Leap years', kind: 'explainer', scenes: SCENES, ...over })

it('is read with what it leaves out filled in', () => {
  expect(filmFrom(written({ said: { '365': 'three six five' } }))).toEqual({
    title: 'Leap years',
    kind: 'explainer',
    scenes: [
      { id: 'open', say: 'Why is that?', gap: 0.6 },
      { id: 'sun', say: 'It takes 365 days.', gap: 1.2 },
    ],
    voice: 'af_heart',
    speed: 0.92,
    said: [['365', 'three six five']],
    tail: 2,
    captions: 'picture',
    poster: null,
  })
  expect(filmFrom(written(), { voice: 'bm_george', speed: 1 })).toMatchObject({
    voice: 'bm_george',
    speed: 1,
  })
})

it.each<[string, RegExp]>([
  ['{', /not JSON/],
  ['[]', /one object/],
  [written({ title: ' ' }), /has a title/],
  [written({ kind: 'advert' }), /kind is one of product-demo/],
  [written({ scenes: [] }), /scenes is a list/],
  [written({ scenes: [{ id: 'One', say: 'x' }] }), /scene 1 needs an id/],
  [written({ scenes: [SCENES[0], SCENES[0]] }), /two scenes are called open/],
  [written({ scenes: [{ id: 'a', say: '…' }] }), /says nothing/],
  [written({ scenes: [{ id: 'a', say: 'word '.repeat(90) }] }), /make it two/],
  [written({ scenes: [{ id: 'a', say: 'x', gap: 60 }] }), /gap is a number from 0.5 to 10/],
  [written({ said: { tade: 4 } }), /said is what is written/],
  [written({ voice: 'zf_xiaoni' }), /not an English voice/],
  [written({ speed: 3 }), /speed is a number/],
])('says what to put right in %s', (text, why) => {
  expect(() => filmFrom(text)).toThrow(why)
})

it('is spoken again only where what is heard changed', () => {
  const key = voiceKey(filmFrom(written()))
  expect(voiceKey(filmFrom(written({ title: 'Other', poster: 3 })))).toBe(key)
  expect(voiceKey(filmFrom(written({ tail: 3 })))).not.toBe(key)
})

it('is not rendered before it is spoken, nor before it was looked at as it is', async () => {
  const folder = join(tmp('tade-film-'), 'leap.scenes')
  const at = filmPaths(folder)
  const film = filmFrom(written())
  await mkdir(folder)
  expect(at.stem).toBe(folder.replace('.scenes', ''))
  expect(await notSpoken(film, folder)).toMatch(/no index.html/)
  await writeFile(at.page, '<p>')
  await writeFile(at.words, '')
  expect(await notSpoken(film, folder)).toMatch(/not made yet/)
  await writeFile(at.voice, JSON.stringify({ key: 'older' }))
  expect(await notSpoken(film, folder)).toMatch(/changed since/)
  await writeFile(at.voice, JSON.stringify({ key: voiceKey(film) }))
  expect(await notSpoken(film, folder)).toBeNull()
  expect(await notLooked(folder)).toMatch(/video_look/)
  await writeFile(at.looked, JSON.stringify({ key: await pageKey(folder) }))
  expect(await notLooked(folder)).toBeNull()
  await writeFile(at.page, '<p>changed')
  expect(await notLooked(folder)).toMatch(/video_look/)
})
