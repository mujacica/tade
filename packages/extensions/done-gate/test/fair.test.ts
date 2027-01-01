import { describe, expect, it } from 'vitest'
import { type CheckInput, promptOf } from '../src/checker.ts'
import { changesIn, loadsIn, type PickedShot, picked, TADE_SCREENS } from '../src/screens.ts'
import { checkOf, type Point, seenIn } from '../src/verdict.ts'

// What the gate got wrong on 1 Jan 2027, and what it got right and must go on
// getting right. The points and file names are the verdicts' own; the words
// are shortened.

const INBOX = ['question', 'always'].flatMap((one) =>
  ['before', 'after'].flatMap((when) =>
    ['phone', 'desk'].map((size) => `inbox-sets-${one}-${when}-${size}-light.png`),
  ),
)
const sizeOf = (file: string): 'phone' | 'desk' => (file.includes('-phone-') ? 'phone' : 'desk')
const input = (shots: CheckInput['shots'], ask: string): CheckInput => ({
  task: 'tade/x',
  ask,
  folder: '/f',
  shots,
  noShots: null,
  picked: null,
  preview: null,
  tells: [],
  noTells: null,
  uiFiles: [],
})
const point = (grade: Point['grade'], evidence: string, shot?: string): Point => ({
  id: 'p1',
  point: 'p',
  grade,
  evidence,
  ...(shot === undefined ? {} : { shot }),
})

describe('only what was seen holds a task', () => {
  const PREVIEW = 'http://127.0.0.1:4173/'
  const grade = (one: Point, preview: string | null = null) =>
    seenIn([one], INBOX, preview)[0]?.grade

  it('turns a red that names no picture of the run into can’t tell, and says what was said', () => {
    for (const shot of [undefined, '', 'desk.css', 'machine-desk-light.png'])
      expect(grade(point('not done', 'only a CSS file changed', shot))).toBe("can't tell")
    const [held] = seenIn([point('not done', 'only a CSS file changed')], INBOX, null)
    expect(held?.evidence).toMatch(/the checker said not done\): only a CSS file changed$/)
    expect(checkOf([point('done', 'there'), held as Point], null).state).not.toBe('failed')
  })

  it('keeps one that names its picture, however it is named, or a page it opened', () => {
    const file = 'inbox-sets-question-after-desk-light.png'
    for (const shot of [file, `/f/shots/${file}`, file.replace('.png', '')])
      expect(seenIn([point('looks wrong', 'clipped', shot)], INBOX, null)[0]).toMatchObject({
        grade: 'looks wrong',
        shot: file,
      })
    expect(grade(point('looks wrong', `clipped in ${file}`))).toBe('looks wrong')
    expect(grade(point('not done', 'gone', `${PREVIEW}inbox`), PREVIEW)).toBe('not done')
    // A page of somebody else's, or one nothing was served at, is not a look.
    expect(grade(point('not done', 'gone', 'http://127.0.0.1:9/'), PREVIEW)).toBe("can't tell")
    expect(grade(point('not done', 'gone', `${PREVIEW}inbox`))).toBe("can't tell")
  })

  it('never touches a point that is done or can’t be told', () => {
    const points = [point('done', 'there'), point("can't tell", 'no phone shot')]
    expect(seenIn(points, [], null)).toEqual(points)
  })

  it('stays red on what it really saw: a phone head clipped and uneven margins', () => {
    // `tade/pwa-queued-agent-head-and-facts-again`, 30 Dec 2026: right, and it must stay so.
    const shots = ['machine-agent-phone-light.png', 'approve-phone-light.png']
    const points = [
      point("can't tell", 'No screen shows a "Start now" button.', shots[1]),
      point('looks wrong', 'The header’s meta line is clipped ("4.1M tok · 15m").', shots[0]),
      point('looks wrong', 'The code block runs to the right edge and is clipped.', shots[1]),
    ]
    expect(seenIn(points, shots, null)).toEqual(points)
    expect(checkOf(seenIn(points, shots, null), null)).toEqual({
      state: 'failed',
      summary: "2 looks wrong, 1 can't tell",
    })
  })
})

describe('before and after, by the items', () => {
  // `tade/inbox-count-drops-with-the-answer`: one answered, one came in its
  // place, so the badge said 2 both times and the work was called wrong.
  const EXPORT = 'Export button does nothing on Safari'
  const items: Record<string, string[]> = {
    'question-before': ['Two agents ran rm -rf', EXPORT],
    'question-after': ['webhook-retries', EXPORT],
    'always-before': ['webhook-retries', EXPORT],
    'always-after': [EXPORT],
  }
  const shots = INBOX.map((file): PickedShot => {
    const key = Object.keys(items).find((one) => file.includes(one)) ?? ''
    return { file, size: sizeOf(file), items: items[key] ?? [] }
  })

  it('says which went, which came and which stayed, where the number did not move', () => {
    const said = changesIn(shots)
    expect(said).toHaveLength(4)
    expect(said).toContain(
      `inbox-sets-question-before-desk-light.png → inbox-sets-question-after-desk-light.png: gone “Two agents ran rm -rf”; came “webhook-retries”; stayed “${EXPORT}”. 2 before, 2 after.`,
    )
    expect(said.find((one) => one.startsWith('inbox-sets-always-before-phone'))).toMatch(
      /gone “webhook-retries”; came nothing; .*2 before, 1 after/,
    )
  })

  it('tells the checker so, and to compare by name rather than by the number', () => {
    const prompt = promptOf(input(shots, 'why does it say 6 when it’s 5'))
    for (const one of changesIn(shots)) expect(prompt).toContain(one)
    expect(prompt).toMatch(/compare which items are there, by name, and never a number alone/)
  })

  it('says nothing where a shot has no pair or no items', () => {
    const [before, after] = [shots[0], shots[2]] as [PickedShot, PickedShot]
    expect(changesIn([after])).toEqual([])
    expect(changesIn([{ file: before.file, size: 'phone' }, after])).toEqual([])
  })
})

describe('which thing is which', () => {
  const NEXT = 'packages/web/src/assets/next'
  const SHOWS = 'two machines: laptop; and tade, a Tade Server, which is a second machine'
  const entry = (look: string) =>
    ['phone', 'desk'].map((size) => ({
      file: `${look}-${size}-light.png`,
      look,
      loads: [`${NEXT}/rail.js`],
      shows: SHOWS,
    }))
  const loads = loadsIn(
    JSON.stringify(
      ['you', 'machine', 'machine-several', 'inbox-files', 'job-opened'].flatMap(entry),
    ),
  )
  const files = (loads ?? []).map((one) => one.file)
  const first = (changed: string) =>
    picked(files, { changed: [changed], screens: TADE_SCREENS, loads }).shots[0]

  it('carries what a harness says is on a shot to the checker, as fact and not as taste', () => {
    // `tade/machines-and-tades-redesign`: the server's tile taken for the laptop's orchestrator.
    const shots = picked(files, { changed: [], screens: {}, loads }).shots
    const prompt = promptOf(input(shots, 'the tade below doesn’t look like it belongs'))
    expect(prompt).toContain(`machine-desk-light.png (desk): ${SHOWS}`)
    expect(prompt).toMatch(/never as how it should look/)
  })

  it('looks first at the screen that has the case, for a change to the rail, an item’s files or a job', () => {
    expect(first(`${NEXT}/rail.css`)?.file).toBe('machine-several-phone-light.png')
    expect(first(`${NEXT}/inbox-files.js`)?.file).toBe('inbox-files-phone-light.png')
    expect(first(`${NEXT}/job-open.js`)?.file).toBe('job-opened-phone-light.png')
  })
})
