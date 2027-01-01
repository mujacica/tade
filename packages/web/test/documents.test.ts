import { Readable } from 'node:stream'
import { afterEach, describe, expect, it } from 'vitest'
import {
  captionsOf,
  type DocumentIn,
  documentKind,
  documentRev,
  documentRow,
  documentsWanted,
  noDocument,
  noDocuments,
  noVersions,
  pictureType,
  pieceEnd,
  rangeOf,
  type WebDocuments,
} from '../src/documents.ts'
import { CSP, framedHtml } from '../src/headers.ts'
import { cleanPiece } from '../src/screen.ts'
import { type Answer, ask, closeAll, pair, type Running, said, start } from './harness.ts'

// What a page may ask of the documents, what one answer is, and what is passed
// on of another machine's. Which file is read is the window's
// (`packages/app/test/wire/web-documents.test.ts`).

afterEach(closeAll)

const IN: DocumentIn = {
  task: 'app/plan',
  name: 'plan.md',
  at: Date.parse('2026-12-02T10:00:00Z'),
  state: 'written',
  bytes: 4_096,
  asked: 'Which of the two?',
  summary: '',
  finished: false,
  followed: [],
  decided: null,
}
const row = (over: Partial<DocumentIn> = {}) => documentRow({ ...IN, ...over }, { text: 1_000 })
const query = (said: string) => new URLSearchParams(said)

describe('what may be asked', () => {
  it('is a task and a name, and never a way out of the task’s folder', () => {
    expect(documentsWanted('piece', query('task=app/plan&name=plan.md'))).toEqual({
      task: 'app/plan',
      name: 'plan.md',
      from: 0,
      file: '',
    })
    expect(documentsWanted('piece', query('task=app/plan&name=a/b.md&from=9&file=1.2.3'))).toEqual({
      task: 'app/plan',
      name: 'a/b.md',
      from: 9,
      file: '1.2.3',
    })
    expect(documentsWanted('list', query(''))).toEqual({
      from: 0,
      of: '',
      by: 'waiting',
      only: 'all',
      q: '',
    })
    expect(documentsWanted('picture', query('task=app/plan&name=p.md&src=x.png'))).toEqual({
      task: 'app/plan',
      name: 'p.md',
      src: 'x.png',
    })
    for (const said of [
      '',
      'task=app&name=plan.md',
      'task=app/plan&name=',
      'task=app/plan&name=../plan.md',
      'task=app/plan&name=/etc/passwd',
      'task=app/plan&name=a//b',
      'task=app/plan&name=./b',
      'task=app/plan&name=a%5Cb',
      'task=app/plan&name=a%00',
      'task=../x/y&name=plan.md',
      'task=app/plan&name=plan.md&from=-1',
      'task=app/plan&name=plan.md&path=/etc',
    ])
      expect(documentsWanted('piece', query(said)), said).toBeNull()
    expect(documentsWanted('list', query('from=x'))).toBeNull()
    expect(documentsWanted('picture', query('task=app/plan&name=p.md'))).toBeNull()
  })
})

describe('a document as a row says it', () => {
  it('carries what was asked and decided, and a revision that moves with both', () => {
    const decided = { by: 'you', words: 'Go on', at: IN.at + 1, approved: true }
    expect(row({ decided })).toMatchObject({
      asked: { words: 'Which of the two?', more: false },
      summary: null,
      decided: { by: 'you', words: { words: 'Go on' }, approved: true },
    })
    const revs = [
      documentRev(IN),
      documentRev({ ...IN, at: IN.at + 1 }),
      documentRev({ ...IN, decided }),
      documentRev({ ...IN, decided: { ...decided, approved: false } }),
    ]
    expect(new Set(revs).size).toBe(4)
    expect(row().rev).toBe(revs[0])
  })
})

describe('where a piece ends', () => {
  it('is a blank line outside a code block, else a line’s end', () => {
    const cut = (text: string) => {
      const end = pieceEnd(text)
      return end === null ? null : text.slice(0, end)
    }
    expect(cut('one\n\ntwo two\n\nthr')).toBe('one\n\ntwo two\n\n')
    expect(cut('one one\n\n```\na\n\n')).toBe('one one\n\n')
    expect(cut('a\n\n~~~\n```\n~~~\n\nb')).toBe('a\n\n~~~\n```\n~~~\n\n')
    expect(cut('a\n\n| one |\n| two |\n| three |\n| fo')).toBe('a\n\n| one |\n| two |\n| three |\n')
    expect(cut('no end')).toBeNull()
  })
})

describe('a piece, cleaned', () => {
  it('loses a key that runs over its edge, and keeps its lines', () => {
    const pem = [
      '-----BEGIN PRIVATE KEY-----',
      'AAAA1111BBBB2222CCCC',
      'xx==',
      '-----END PRIVATE KEY-----',
    ]
    const whole = cleanPiece(
      { before: `${pem[0]}\n`, piece: `${pem[1]}\n`, after: `${pem[2]}\n${pem[3]}\nend\n` },
      [],
    )
    expect(whole).toEqual({ text: '…\n', taken: 1 })
    const split = cleanPiece(
      { before: 'password:\n', piece: 'hunter2hunter2\nrest\tof it\n', after: '' },
      [],
    )
    expect(split.text).toBe('…\nrest  of it\n')
    const known = 'first-half-line\nsecond-half-line'
    const over = cleanPiece(
      { before: '', piece: 'a\nfirst-half-line\n', after: 'second-half-line\n' },
      [known],
    )
    expect(over.text).toBe('a\n…\n')
    expect(cleanPiece({ before: 'x\n', piece: 'a\u001b[1mb‮\r\n', after: '' }, []).text).toBe(
      'a[1mb\n',
    )
  })
})

describe('what a picture is', () => {
  it('is said by its own first bytes, never by its name', () => {
    expect(pictureType(Buffer.from('89504e470d0a1a0a00', 'hex'))).toBe('image/png')
    expect(pictureType(Buffer.from('ffd8ffe0', 'hex'))).toBe('image/jpeg')
    expect(pictureType(Buffer.from('GIF89a'))).toBe('image/gif')
    expect(pictureType(Buffer.from('RIFF....WEBPVP8 '))).toBe('image/webp')
    for (const other of ['<svg xmlns="x"/>', '<html>', '', 'RIFF'])
      expect(pictureType(Buffer.from(other)), other).toBeNull()
  })
})

/** A window that answers these, and what it was asked. */
function windowOf(asked: unknown[]): WebDocuments {
  return {
    list: async (wanted) => {
      asked.push(wanted)
      return { ...noDocuments(null), documents: [row()], all: 1, waiting: 1 }
    },
    piece: async (wanted) => {
      asked.push(wanted)
      return { ...noDocument(null, row()), words: '# Plan' }
    },
    picture: async (wanted) => {
      asked.push(wanted)
      return { type: 'image/png', data: 'AAAA', why: null }
    },
    html: async (wanted) => {
      asked.push(wanted)
      return { html: '<h1>Plan</h1><script>steal()</script>', why: null }
    },
    tile: async (wanted) => {
      asked.push(wanted)
      return { words: 'Plan', pictures: [], why: null }
    },
    files: async (wanted) => {
      asked.push(wanted)
      return { files: [row()], sources: [], why: null }
    },
    file: async (wanted) => {
      asked.push(wanted)
      if (wanted.name === 'none.md') return null
      return { name: 'plän "1".html', bytes: 11, read: Readable.from([Buffer.from('<h1>hi</h1>')]) }
    },
    ranged: async (wanted) => {
      asked.push(wanted)
      if (wanted.name === 'none.mp4') return null
      const bytes = Buffer.from(wanted.name === 'empty.mp4' ? '' : '0123456789')
      return {
        bytes: bytes.length,
        file: '1.2.3',
        read: (from, to) => Readable.from([bytes.subarray(from, to + 1)]),
        close: async () => void asked.push('closed'),
        failed: (err) => asked.push(String(err)),
      }
    },
    versions: async () => noVersions(null),
    captions: async ({ name }) => (name === 'a.mp4' ? 'WEBVTT\n' : null),
  }
}

const read = (answer: Answer) => JSON.parse(answer.text)

describe('a document’s own file', () => {
  it('is only ever saved: bytes under its name, and nothing where there is none', async () => {
    const one = await start({}, { documents: windowOf([]) })
    const { cookie } = await pair(one)
    const headers = { cookie }
    const at = (name: string) => `/api/document/file?task=app/plan&name=${name}`
    const got = await ask(one, at('plan.html'), { headers })
    expect(got.status).toBe(200)
    expect(got.text).toBe('<h1>hi</h1>')
    expect(got.headers['content-type']).toBe('application/octet-stream')
    expect(got.headers['content-disposition']).toBe(
      `attachment; filename="pl_n _1_.html"; filename*=UTF-8''pl%C3%A4n%20%221%22.html`,
    )
    expect((await ask(one, at('none.md'), { headers })).status).toBe(404)
    expect((await ask(one, at('plan.html'))).status).toBe(401)
  })
})

describe('a film', () => {
  it('is sent in the parts a player asks for, and only to a paired device', async () => {
    const asked: unknown[] = []
    const one = await start({}, { documents: windowOf(asked) })
    const { cookie } = await pair(one)
    const at = (name: string) => `/api/document/film?task=app/plan&name=${name}`
    const part = async (more: Record<string, string>, name = 'a.mp4') => {
      const got = await ask(one, at(name), { headers: { cookie, ...more } })
      return [got.status, got.text, got.headers['content-range']]
    }
    const all = await ask(one, at('a.mp4'), { headers: { cookie } })
    expect([all.status, all.text]).toEqual([200, '0123456789'])
    expect(all.headers['accept-ranges']).toBe('bytes')
    expect(all.headers['content-type']).toBe('video/mp4')
    expect(await part({ range: 'bytes=2-4' })).toEqual([206, '234', 'bytes 2-4/10'])
    expect(await part({ range: 'bytes=7-' })).toEqual([206, '789', 'bytes 7-9/10'])
    expect(await part({ range: 'bytes=-3' })).toEqual([206, '789', 'bytes 7-9/10'])
    expect(await part({ range: 'bytes=10-' })).toEqual([416, '', 'bytes */10'])
    expect(asked.at(-1)).toBe('closed')
    expect(await part({}, 'empty.mp4')).toEqual([416, '', 'bytes */0'])
    // Written again since the first part: all of the new one, never its end on the old one.
    expect(await part({ range: 'bytes=7-', 'if-range': '"older"' })).toEqual([
      ...[200, '0123456789', undefined],
    ])
    expect((await part({}, 'none.mp4'))[0]).toBe(404)
    expect((await ask(one, at('a.mp4'))).status).toBe(401)
  })

  it('ends where its file cannot be read on, and writes down why', async () => {
    const asked: unknown[] = []
    const documents = windowOf(asked)
    const one = await start(
      {},
      {
        documents: {
          ...documents,
          ranged: async (wanted) => {
            const film = await documents.ranged(wanted)
            const gone = () => new Readable().destroy(new Error('the disk went'))
            return film && { ...film, read: gone }
          },
        },
      },
    )
    const { cookie } = await pair(one)
    const path = '/api/document/film?task=app/plan&name=a.mp4'
    await expect(ask(one, path, { headers: { cookie } })).rejects.toThrow()
    expect(asked.at(-1)).toBe('Error: the disk went')
  })

  it('has the captions beside it, or an empty answer', async () => {
    const one = await start({}, { documents: windowOf([]) })
    const { cookie } = await pair(one)
    const at = (name: string) =>
      ask(one, `/api/document/captions?task=app/plan&name=${name}`, { headers: { cookie } })
    const got = await at('a.mp4')
    expect([got.status, got.text]).toEqual([200, 'WEBVTT\n'])
    expect(got.headers['content-type']).toContain('text/vtt')
    expect((await at('b.mp4')).status).toBe(204)
  })

  it('reads a range as HTTP has it', () => {
    expect(rangeOf(undefined, 10)).toBe('whole')
    for (const odd of ['bytes=-', 'bytes=1-2,4-5', 'lines=1-2', 'bytes=4-2'])
      expect(rangeOf(odd, 10), odd).toBe('whole')
    expect(rangeOf('bytes=3-99', 10)).toEqual({ from: 3, to: 9 })
    expect(rangeOf('bytes=-99', 10)).toEqual({ from: 0, to: 9 })
    expect(rangeOf('bytes=-0', 10)).toBeNull()
  })

  it('has its captions as WebVTT, whichever kind of file they are', () => {
    expect(captionsOf('WEBVTT\n\n00:01.000 --> 00:02.000\nHi')).toMatch(/^WEBVTT\n\n00:01/)
    expect(captionsOf('1\n00:00:01,000 --> 00:00:02,500\nHi, you')).toBe(
      'WEBVTT\n\n1\n00:00:01.000 --> 00:00:02.500\nHi, you',
    )
  })
})

describe('what a document is by its name', () => {
  it('is one kind a list is narrowed to, or none', () => {
    const kinds = [
      'a.md',
      'a.log',
      'LICENSE',
      'a.PNG',
      'a.svg',
      'a.csv',
      'a.html',
      'a.pdf',
      'a.mp4',
      'a.sketch',
    ]
    expect(kinds.map(documentKind)).toEqual([
      ...[
        'text',
        'text',
        'text',
        'pictures',
        'pictures',
        'tables',
        'pages',
        'pages',
        'videos',
        null,
      ],
    ])
  })
})

describe('the routes', () => {
  it('answer a paired device, and nobody else', async () => {
    const asked: unknown[] = []
    const one = await start({}, { documents: windowOf(asked) })
    const paths = [
      '/api/documents?from=0',
      '/api/document/read?task=app/plan&name=plan.md',
      '/api/document/picture?task=app/plan&name=plan.md&src=a.png',
      '/api/document/files?task=app/plan&name=plan.md',
    ]
    for (const path of paths) expect((await ask(one, path)).status, path).toBe(401)
    expect(asked).toEqual([])
    const phone = await pair(one)
    const headers = { cookie: phone.cookie }
    const said = []
    for (const path of paths) said.push(read(await ask(one, path, { headers })))
    expect(said).toMatchObject([
      { documents: [{ name: 'plan.md' }], waiting: 1 },
      { words: '# Plan', row: { task: 'app/plan' } },
      { type: 'image/png', data: 'AAAA' },
      { files: [{ name: 'plan.md' }], sources: [] },
    ])
    const reads = asked.length
    for (const path of [
      '/api/documents?from=x',
      '/api/document/read?name=a',
      '/api/document/picture',
      '/api/document/files?task=app/plan&name=../x',
    ]) {
      expect((await ask(one, path, { headers })).status, path).toBe(400)
    }
    expect(asked).toHaveLength(reads)
  })

  it('draws an .html one in a frame of its own: no script, nothing loaded, and only the Desk frames it', async () => {
    const one = await start({}, { documents: windowOf([]) })
    const path = '/api/document/page?task=app/plan&name=plan.html'
    expect((await ask(one, path)).status).toBe(401)
    const { cookie } = await pair(one)
    const got = await ask(one, path, { headers: { cookie } })
    expect(got.status).toBe(200)
    expect(got.headers['content-type']).toBe('text/html; charset=utf-8')
    expect(got.text).toContain('<h1>Plan</h1>')
    const rules = String(got.headers['content-security-policy']).split('; ')
    // `sandbox` with nothing allowed back: no script, no form, an origin that is nobody's.
    expect(rules).toEqual(
      expect.arrayContaining(["default-src 'none'", "form-action 'none'", 'sandbox']),
    )
    expect(rules.filter((rule) => /script|connect|https?:|\*/.test(rule))).toEqual([])
    expect(rules).toContain("frame-ancestors 'self'")
    expect(got.headers['x-frame-options']).toBe('SAMEORIGIN')
    expect(got.headers['cache-control']).toBe('no-store')
    // The Desk itself is framed by nobody, and frames this machine alone.
    expect(CSP).toContain("frame-ancestors 'none'")
    expect(CSP).toContain("frame-src 'self'")
    expect((await ask(one, '/api/document/page', { headers: { cookie } })).status).toBe(400)
  })

  it('runs one script of ours in it where its passages are commented on, and still none of its own', async () => {
    const one = await start({}, { documents: windowOf([]) })
    const { cookie } = await pair(one)
    const path = '/api/document/page?task=app/plan&name=plan.html&notes=1'
    const got = await ask(one, path, { headers: { cookie } })
    const rules = String(got.headers['content-security-policy']).split('; ')
    const nonce = /^script-src 'nonce-([\w-]+)'$/.exec(
      rules.find((r) => r.startsWith('script')) ?? '',
    )
    expect(nonce?.[1]).toBeTruthy()
    // Nothing else is let back: still no origin of the Desk's, no form, and nothing loaded.
    expect(rules).toContain('sandbox allow-scripts')
    expect(rules).toContain("default-src 'none'")
    expect(got.text.split(`nonce="${nonce?.[1]}"`)).toHaveLength(2)
    expect(got.text).toContain('<script>steal()</script>')
    const again = await ask(one, path, { headers: { cookie } })
    expect(again.headers['content-security-policy']).not.toBe(
      got.headers['content-security-policy'],
    )
  })

  it('keeps a page that may run our script from leaving by a meta tag, and its doctype first', () => {
    const html = '<!doctype html><META http-equiv=refresh content="0;url=https://a.example">x'
    const made = framedHtml(html, 'n')
    expect(made.startsWith('<!doctype html><script nonce="n">')).toBe(true)
    expect(made).not.toMatch(/<meta/i)
    expect(framedHtml(html)).toBe(html)
  })

  it('make a link out of a framed page ask for a window it is refused, and leave one inside it alone', () => {
    expect(framedHtml('<a class=x href="https://a.example" target="_top">a</a>')).toBe(
      '<a target="_blank" class=x href="https://a.example" target="_top">a</a>',
    )
    for (const same of ['<a href="#two">2</a>', "<a class=x href='#two'>2</a>", '<abbr>a</abbr>'])
      expect(framedHtml(same)).toBe(same)
  })

  describe('with its own scripts running', () => {
    const over = (scripts?: 'on' | 'off' | 'keys'): WebDocuments => ({
      ...windowOf([]),
      html: async () => ({ html: '<script>hi()</script>', why: null, ...(scripts && { scripts }) }),
    })
    const QUERY = '?task=app/plan&name=plan.html'
    const PAGE = `/api/document/page${QUERY}&notes=1&run=1`
    const read = async (one: Running, path: string, host?: string) => {
      const { cookie } = await pair(one)
      return ask(one, path, { headers: { cookie, ...(host && { host }) } })
    }

    it('is a page round another address, which holds no login and is asked for once', async () => {
      const one = await start({}, { documents: over('on') })
      expect((await ask(one, PAGE)).status).toBe(401)
      const got = await read(one, PAGE)
      const at = /src="(http:\/\/127\.0\.0\.1:\d+\/[\w-]+)"/.exec(got.text)?.[1] ?? ''
      expect(new URL(at).origin).not.toBe(one.origin)
      expect(got.text).not.toContain('hi()')
      const policy = String(got.headers['content-security-policy'])
      expect(policy).toContain(`frame-src ${new URL(at).origin};`)
      const page = await fetch(at)
      expect(await page.text()).toContain('hi()')
      expect(page.headers.get('set-cookie')).toBeNull()
      expect(page.headers.get('content-security-policy')).toContain(
        `frame-ancestors ${one.origin};`,
      )
      expect((await fetch(at)).status).toBe(404)
      // None of the away view's is there.
      expect((await fetch(new URL('/api/snapshot', at))).status).toBe(404)
      await one.server.close()
      await expect(fetch(at)).rejects.toThrow()
    })

    it('is not, where it is off, has a key in it, or the window does not say', async () => {
      for (const scripts of ['off', 'keys', undefined] as const) {
        const one = await start({}, { documents: over(scripts) })
        const got = await read(one, PAGE)
        expect(got.text).not.toContain('<iframe')
        const policy = String(got.headers['content-security-policy'])
        expect(policy).toMatch(/script-src 'nonce-[\w-]+';/)
        expect(said(await read(one, `/api/document/scripts${QUERY}`))).toEqual({
          scripts: scripts ?? 'off',
        })
      }
    })

    it('is not unless it is asked for: a small one in the gallery runs nothing', async () => {
      const one = await start({}, { documents: over('on') })
      const got = await read(one, `/api/document/page${QUERY}`)
      expect(got.headers['content-security-policy']).toMatch(/; sandbox$/)
      expect(said(await read(one, `/api/document/scripts${QUERY}`))).toEqual({ scripts: 'on' })
      expect((await read(one, '/api/document/scripts')).status).toBe(400)
    })

    it('is not where the page came by a name that carries one port', async () => {
      const one = await start({ trustedHosts: ['tade.example'] }, { documents: over('on') })
      const { cookie } = await pair(one)
      const headers = { cookie: cookie.replace(/./s, (c) => c), host: 'tade.example' }
      const got = await ask(one, PAGE, { headers })
      expect(got.text).not.toContain('<iframe')
    })
  })

  it('say it where this window reads no documents', async () => {
    const one = await start()
    const phone = await pair(one)
    const headers = { cookie: phone.cookie }
    for (const path of [
      '/api/documents',
      '/api/document/read?task=app/plan&name=plan.md',
      '/api/document/picture?task=app/plan&name=plan.md&src=a.png',
    ])
      expect(read(await ask(one, path, { headers })), path).toMatchObject({ why: 'off' })
  })
})
