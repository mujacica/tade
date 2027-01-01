import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { StillDocument, type StillElement } from '../scripts/still-dom.ts'
import { FILES_MOST } from '../src/assets/next/attach.js'
import { boxFilesOf } from '../src/assets/next/box-files.js'

// What goes with words to an agent or in a thread (`box-files.js`): taken, shown in a strip,
// handed over by `/api/ask/file` before the words, and the words sent naming the ids it gave.
// How it looks in a browser is `scripts/browser-desk-agent.ts`'s and the stills'.

const was = {
  document: Reflect.get(globalThis, 'document'),
  FileReader: Reflect.get(globalThis, 'FileReader'),
}
let doc: StillDocument

beforeEach(() => {
  doc = new StillDocument()
  Reflect.set(globalThis, 'document', doc)
  // A file read as a `data:` address, as a browser's reader answers: its words, as base64.
  Reflect.set(
    globalThis,
    'FileReader',
    class {
      result = ''
      onload: (() => void) | null = null
      onerror: (() => void) | null = null
      readAsDataURL(file: { words: string; type: string }) {
        this.result = `data:${file.type};base64,${Buffer.from(file.words).toString('base64')}`
        queueMicrotask(() => this.onload?.())
      }
    },
  )
})
afterEach(() => {
  for (const [name, value] of Object.entries(was)) Reflect.set(globalThis, name, value)
})

/** A file as a picker hands one over; text, so nothing is drawn smaller. */
const fileOf = (name: string, words = 'the log', type = 'text/plain') => ({
  name,
  words,
  type,
  size: words.length,
})

const settled = () => new Promise((done) => setTimeout(done, 0))

function boxOf(
  answer: (body: Record<string, unknown>) => {
    status: number
    body: { id: string | null }
  } = () => ({
    status: 200,
    body: { id: '' },
  }),
  { composer = false }: { composer?: boolean } = {},
) {
  const asked: Record<string, unknown>[] = []
  let n = 0
  const ctx = {
    ask: async (_method: string, path: string, body: Record<string, unknown>) => {
      expect(path).toBe('/api/ask/file')
      asked.push(body)
      const got = answer(body)
      n += 1
      return got.body?.id === '' ? { ...got, body: { id: `${'a'.repeat(23)}${n}` } } : got
    },
    sentence: () => 'it was too big',
  }
  const came = doc.createElement('p')
  const files = boxFilesOf(ctx, came)
  const box = doc.createElement('form')
  const field = doc.createElement('div')
  field.classList.add(composer ? 'composer' : 'th-field')
  box.append(field)
  const input = doc.createElement('textarea')
  field.append(input)
  files.into(field, input)
  return { files, box, field, input, came, asked }
}

describe('what goes with words in a box', () => {
  it('sits in the box once read: the strip over the words, hidden until something is taken', () => {
    const { field } = boxOf()
    const [strip, input, picker] = field.children
    expect(strip?.classList.contains('box-files')).toBe(true)
    expect(strip?.hidden).toBe(true)
    expect(input?.tagName.toLowerCase()).toBe('textarea')
    expect(picker?.getAttribute('type')).toBe('file')
  })

  it('puts the strip inside an agent composer, above its writing row', () => {
    const { files, box, field, input } = boxOf(undefined, { composer: true })
    expect(box.children).toHaveLength(1)
    expect(box.children[0]).toBe(field)
    expect(field.children).toHaveLength(3)
    expect(field.children[0]).toBe(files.strip)
    expect(field.children[1]).toBe(input)
    expect(field.children[2]).toBe(files.picker)
  })

  it('puts the strip first inside a thread field', () => {
    const { files, box, field, input } = boxOf()
    expect(box.children).toHaveLength(1)
    expect(box.children[0]).toBe(field)
    expect(field.children).toHaveLength(3)
    expect(field.children[0]).toBe(files.strip)
    expect(field.children[1]).toBe(input)
    expect(field.children[2]).toBe(files.picker)
  })

  it('hands each over once before the words, and sends the words naming the ids it was given', async () => {
    const { files, field, asked } = boxOf()
    files.take([fileOf('build.log'), fileOf('trace.txt', 'stack')])
    await settled()
    const strip = field.querySelector('.box-files') as StillElement
    expect(strip.hidden).toBe(false)
    expect(strip.querySelectorAll('.chip-name').map((one) => one.textContent)).toEqual([
      'build.log',
      'trace.txt',
    ])
    const sent: string[][] = []
    const got = await files.send(async (ids: string[]) => {
      sent.push(ids)
      return { ok: true }
    })
    expect(got.ok).toBe(true)
    expect(asked.map((one) => one.name)).toEqual(['build.log', 'trace.txt'])
    expect(asked[1]?.data).toBe(Buffer.from('stack').toString('base64'))
    expect(sent).toEqual([[`${'a'.repeat(23)}1`, `${'a'.repeat(23)}2`]])
    // Gone with the words: nothing waits for the next message.
    expect(files.count()).toBe(0)
    expect(strip.hidden).toBe(true)
  })

  it('keeps them with the words where the words were not taken, and hands none over twice', async () => {
    const { files, asked } = boxOf()
    files.take([fileOf('build.log')])
    await settled()
    expect((await files.send(async () => ({ ok: false }))).ok).toBe(false)
    expect(files.count()).toBe(1)
    const sent: string[][] = []
    await files.send(async (ids: string[]) => {
      sent.push(ids)
      return { ok: true }
    })
    expect(asked).toHaveLength(1)
    expect(sent).toEqual([[`${'a'.repeat(23)}1`]])
  })

  it('sends nothing where one was not taken, and says which and why', async () => {
    const { files, came } = boxOf(() => ({ status: 413, body: { id: null } }))
    files.take([fileOf('huge.mov')])
    await settled()
    let went = false
    const got = await files.send(async () => {
      went = true
      return { ok: true }
    })
    expect(got.ok).toBe(false)
    expect(went).toBe(false)
    expect(came.textContent).toBe('huge.mov was not taken: it was too big')
    expect(came.hidden).toBe(false)
    expect(files.count()).toBe(1)
  })

  it('refuses by name what may not go — past the most, or empty — and takes the rest', async () => {
    const { files, came } = boxOf()
    files.take(Array.from({ length: FILES_MOST + 1 }, (_, n) => fileOf(`f${n}.txt`)))
    await settled()
    expect(files.count()).toBe(FILES_MOST)
    expect(came.textContent).toBe(
      `f${FILES_MOST}.txt was not added: ${FILES_MOST} go with one message.`,
    )
    files.clear()
    files.take([{ name: 'folder', words: '', type: '', size: 0 }])
    await settled()
    expect(files.count()).toBe(0)
    expect(came.textContent).toBe('folder was not added: it is empty, or a folder.')
  })

  it('with nothing taken, sends the words alone', async () => {
    const { files, asked } = boxOf()
    const sent: string[][] = []
    await files.send(async (ids: string[]) => {
      sent.push(ids)
      return { ok: true }
    })
    expect(sent).toEqual([[]])
    expect(asked).toEqual([])
  })
})

describe('one box at many places', () => {
  it('keeps what waits at each place its own', async () => {
    const { files, field } = boxOf()
    files.at('channel:a')
    files.take([fileOf('a.log')])
    await settled()
    files.at('channel:b')
    expect(files.count()).toBe(0)
    expect(field.querySelector('.box-files')?.hidden).toBe(true)
    files.at('channel:a')
    expect(files.count()).toBe(1)
  })

  it('sends what left the box with the words, and puts it back at its own place where they were not taken', async () => {
    const { files } = boxOf()
    files.at('channel:a')
    files.take([fileOf('a.log')])
    await settled()
    const lifted = files.lift()
    expect(files.count()).toBe(0)
    files.at('channel:b')
    const sent: string[][] = []
    await files.send(async (ids) => {
      sent.push(ids)
      return { ok: false }
    }, lifted)
    expect(sent).toEqual([[`${'a'.repeat(23)}1`]])
    expect(files.count()).toBe(0)
    files.at('channel:a')
    expect(files.count()).toBe(1)
  })
})
