import { afterEach, describe, expect, it } from 'vitest'
import { OutOfScope, TooMuch } from '../src/acting.ts'
import { FILE_BYTES, type HandedFile, type WebAsking } from '../src/asking.ts'
import { DevicesUnread } from '../src/devices.ts'
import { FILE_BODY_MAX, fileHere, pictureHere } from '../src/handed.ts'
import { ask, closeAll, homeFor, pair, start } from './harness.ts'

// A picture or a file handed to Tade from a page, over a real listener: what is
// kept, what is refused, and what one said earlier is answered as.

afterEach(closeAll)

const ID = 'a'.repeat(24)

function window_(over: Partial<WebAsking> = {}) {
  const kept: HandedFile[] = []
  const asking: WebAsking = {
    unlocked: () => true,
    ask: () => Promise.resolve({ did: true, rev: 'b1', said: 'Tade is answering' }),
    stop: () => Promise.resolve({ did: true, rev: 'b0', said: 'stopped it' }),
    keep: (file) => {
      kept.push(file)
      return Promise.resolve(ID)
    },
    ...over,
  }
  return { kept, asking }
}

async function hand(asking: WebAsking, body: string, headers = {}, talking = true) {
  const one = await start({ talking }, { home: await homeFor('handed'), owned: { asking } })
  const paired = await pair(one)
  const answer = await ask(one, '/api/ask/file', {
    method: 'POST',
    headers: {
      cookie: paired.cookie,
      origin: one.origin,
      'content-type': 'application/json',
      'x-tade-csrf': paired.csrf,
      ...headers,
    },
    body,
  })
  return { one, answer }
}

const file = (bytes: string | Buffer, name = 'shot.png') =>
  JSON.stringify({ name, data: Buffer.from(bytes).toString('base64') })

describe('handing a file over', () => {
  it('keeps it and answers its id, and writes down its size and never its name', async () => {
    const made = window_()
    const { one, answer } = await hand(made.asking, file('picture bytes', 'salary review.png'))
    expect(answer.status).toBe(200)
    expect(JSON.parse(answer.text)).toEqual({ id: ID })
    expect(made.kept.map((each) => [each.name, each.bytes.toString()])).toEqual([
      ['salary review.png', 'picture bytes'],
    ])
    const line = one.told.find((told) => told.type === 'web_asked')
    expect(line?.detail).toMatchObject({ tool: 'file', state: 'handed over 13 bytes', why: 'done' })
    expect(JSON.stringify(one.told)).not.toContain('salary')
  })

  it('takes one far past what any other body may be, and refuses one past its own', async () => {
    const made = window_()
    expect((await hand(made.asking, file(Buffer.alloc(300_000, 1)))).answer.status).toBe(200)
    const over = await hand(made.asking, file(Buffer.alloc(FILE_BYTES + 1, 1)))
    expect([over.answer.status, JSON.parse(over.answer.text).error]).toEqual([413, 'too_big'])
    expect(FILE_BODY_MAX).toBeGreaterThan((FILE_BYTES * 4) / 3)
    expect(made.kept).toHaveLength(1)
  })

  it('refuses a body that is not one, with nothing kept', async () => {
    const made = window_()
    for (const body of [
      '{}',
      JSON.stringify({ name: '', data: 'aGk=' }),
      JSON.stringify({ name: 'a', data: 'not base64!' }),
      JSON.stringify({ name: 'a', data: 'aGk=', path: '/etc/x' }),
    ]) {
      expect((await hand(made.asking, body)).answer.status).toBe(400)
    }
    expect(made.kept).toEqual([])
  })

  it('is refused where talking was turned off since, and is a path nobody built where it is off', async () => {
    const off = window_({ unlocked: () => false })
    expect((await hand(off.asking, file('x'))).answer.status).toBe(403)
    expect(off.kept).toEqual([])
    expect((await hand(window_().asking, file('x'), {}, false)).answer.status).toBe(404)
    expect((await hand(window_({ keep: undefined }).asking, file('x'))).answer.status).toBe(404)
  })

  it('needs the page’s own token, as a message does', async () => {
    const made = window_()
    expect((await hand(made.asking, file('x'), { 'x-tade-csrf': 'no' })).answer.status).toBe(403)
    expect(made.kept).toEqual([])
  })

  it('says why where the window would not keep it, and that it broke where it broke', async () => {
    const full = window_({ keep: () => Promise.reject(new TooMuch('no room')) })
    expect((await hand(full.asking, file('x'))).answer.status).toBe(413)
    const gone = window_({ keep: () => Promise.reject(new OutOfScope('not paired')) })
    expect((await hand(gone.asking, file('x'))).answer.status).toBe(403)
    const unread = window_({ keep: () => Promise.reject(new DevicesUnread(new Error('disk'))) })
    expect((await hand(unread.asking, file('x'))).answer.status).toBe(503)
    const broke = window_({ keep: () => Promise.reject(new Error('the disk is full')) })
    const { one, answer } = await hand(broke.asking, file('x'))
    expect(answer.status).toBe(500)
    expect(answer.text).not.toContain('disk')
    expect(JSON.stringify(one.told)).toContain('the disk is full')
  })
})

describe('a picture said earlier', () => {
  const png = { type: 'image/png', bytes: Buffer.from('png') }

  it('is answered by its id with its own type, never kept and never a script', async () => {
    const one = await start({ talking: true }, { owned: { saidPicture: async () => png } })
    const { cookie } = await pair(one)
    const answer = await ask(one, '/api/talk/file/1760000000000-0-0', { headers: { cookie } })
    expect([answer.status, answer.text]).toEqual([200, 'png'])
    expect(answer.headers['content-type']).toBe('image/png')
    expect(answer.headers['cache-control']).toBe('no-store')
    expect(answer.headers['x-content-type-options']).toBe('nosniff')
    expect((await ask(one, '/api/talk/file/1760000000000-0-0')).status).toBe(401)
  })

  it('is nothing for an id that is not one, for one that is gone, and for anything but a picture', async () => {
    const asked: string[] = []
    const held = async (id: string) => {
      asked.push(id)
      return png
    }
    for (const id of ['..', '%2e%2e', 'a-b-c', '1-2', '../etc/passwd']) {
      expect(await pictureHere(id, held)).toBeNull()
    }
    expect(asked).toEqual([])
    expect(await pictureHere('1-0-0', undefined)).toBeNull()
    expect(await pictureHere('1-0-0', async () => null)).toBeNull()
    expect(
      await pictureHere('1-0-0', async () => ({ type: 'image/svg+xml', bytes: Buffer.from('') })),
    ).toBeNull()
    const one = await start({ talking: true }, { owned: { saidPicture: async () => null } })
    const { cookie } = await pair(one)
    expect((await ask(one, '/api/talk/file/1-0-0', { headers: { cookie } })).status).toBe(404)
  })
})

describe('a file said in a thread', () => {
  const id = 'c'.repeat(24)
  const file = { name: 'build "1".html', bytes: Buffer.from('<script>1</script>') }

  it('is answered by its id to be saved under its name, never as a page', async () => {
    const one = await start(
      { talking: true },
      { owned: { saidPicture: async () => null, saidFile: async () => file } },
    )
    const { cookie } = await pair(one)
    const answer = await ask(one, `/api/talk/file/${id}`, { headers: { cookie } })
    expect([answer.status, answer.text]).toEqual([200, '<script>1</script>'])
    expect(answer.headers['content-type']).toBe('application/octet-stream')
    expect(answer.headers['content-disposition']).toMatch(/^attachment; filename="build _1_.html"/)
    expect((await ask(one, `/api/talk/file/${id}`)).status).toBe(401)
  })

  it('is drawn as its page where a page is asked for, walled off and run by nothing', async () => {
    const one = await start(
      { talking: true },
      { owned: { saidPicture: async () => null, saidFile: async () => file } },
    )
    const { cookie } = await pair(one)
    const answer = await ask(one, `/api/talk/file/${id}?page=1`, { headers: { cookie } })
    expect(answer.status).toBe(200)
    expect(answer.headers['content-type']).toContain('text/html')
    expect(answer.headers['content-disposition']).toBeUndefined()
    const policy = String(answer.headers['content-security-policy'])
    expect(policy).toContain('sandbox')
    expect(policy).not.toContain('allow-scripts')
  })

  it('has its picture read by the id a thread names it by, and a file only by that', async () => {
    const png = { type: 'image/png', bytes: Buffer.from('png') }
    expect(await pictureHere(id, async () => png)).toBe(png)
    expect(await fileHere(id, async () => file)).toBe(file)
    expect(await fileHere('1-0-0', async () => file)).toBeNull()
    expect(await fileHere(id, undefined)).toBeNull()
  })
})
