import { afterEach, expect, it, vi } from 'vitest'
import { StillDocument, type StillElement } from '../scripts/still-dom.ts'
import { sideLists } from '../src/assets/next/side-lists.js'

// The extensions' own sections down away's side, as the window's side draws them: a heading per
// section with what it holds in this project, each row two lines of marks and figures at its link,
// a section that could not be read saying so, and one with nothing here not drawn at all.

afterEach(() => vi.unstubAllGlobals())

/** The page's document, the `StillDocument` each test stubs in: this package's types have no DOM. */
const doc = () => (globalThis as unknown as { document: StillDocument }).document

/** The side's own fold, as `agents.js` makes one: a heading, a count and a body. */
function fold(word: string) {
  const document = doc()
  const node = document.createElement('section')
  const head = document.createElement('h3')
  head.textContent = word
  const n = document.createElement('span')
  const body = document.createElement('div')
  node.append(head, n, body)
  return {
    node,
    body,
    count: (k: number, words = '') => {
      n.textContent = [k === 0 ? '' : String(k), words].filter(Boolean).join(' ')
    },
  }
}

it('draws each section the project has rows in, with marks, figures and a link out', async () => {
  vi.stubGlobal('document', new StillDocument())
  const asked: string[] = []
  const ctx = {
    ask: async (_method: string, path: string) => {
      asked.push(path)
      return {
        status: 200,
        body: {
          sections: [
            {
              id: 'deps.outdated',
              title: 'DEPENDENCIES',
              more: 0,
              problem: null,
              rows: [
                {
                  id: 'zod',
                  title: 'zod',
                  label: 'npm',
                  marks: [{ text: 'major', tone: 'warning' }],
                  figures: [{ text: '4.1 → 5.0' }],
                  links: [{ title: 'changelog', url: 'https://github.com/colinhacks/zod' }],
                },
              ],
            },
            {
              id: 'sentry.issues',
              title: 'SENTRY',
              more: 0,
              problem: 'the token was refused',
              goodAt: Date.now() - 5 * 60_000,
              rows: [],
            },
          ],
          why: null,
        },
      }
    },
  }
  const side = sideLists(ctx, fold)
  side.update('app')
  await vi.waitFor(() => expect((side.node as StillElement).children).toHaveLength(2))
  expect(asked).toEqual(['/api/lists?project=app'])
  const node = side.node as StillElement
  const [deps, sentry] = node.children as StillElement[]
  // What it holds here, counted; a section that could not be read says so, as of when.
  expect(deps?.textContent).toContain('Dependencies')
  // Closed, its heading says how many and its first.
  expect(deps?.children[1]?.textContent).toBe('1 zod')
  expect(sentry?.children[1]?.textContent).toBe('Could not be read')
  const row = deps?.querySelector('a.sl-row')
  expect(row?.getAttribute('href')).toBe('https://github.com/colinhacks/zod')
  expect(row?.querySelector('.sl-label')?.textContent).toBe('npm')
  expect(row?.querySelector('.sl-mark.is-warning')?.textContent).toBe('major')
  expect(row?.querySelector('.sl-figures')?.textContent).toBe('4.1 → 5.0')
  expect(sentry?.querySelector('.sl-problem')?.textContent).toBe(
    'as of 5 min: the token was refused',
  )
  // Shown again before it is due, it is not read again: the side draws four times a second.
  side.update('app')
  expect(asked).toHaveLength(1)
})

it('never makes a link of an address that is not https', async () => {
  vi.stubGlobal('document', new StillDocument())
  const ctx = {
    ask: async () => ({
      status: 200,
      body: {
        sections: [
          {
            id: 'x.y',
            title: 'X',
            more: 0,
            problem: null,
            rows: [{ id: 'a', title: 'a', links: [{ title: 't', url: 'javascript:alert(1)' }] }],
          },
        ],
      },
    }),
  }
  const side = sideLists(ctx, fold)
  side.update('app')
  await vi.waitFor(() => expect((side.node as StillElement).children).toHaveLength(1))
  expect((side.node as StillElement).querySelector('a.sl-row')?.getAttribute('href')).toBeNull()
})

it('puts reviews before the rest of the project’s own, in a place of their own', async () => {
  vi.stubGlobal('document', new StillDocument())
  const section = (id: string, title: string) => ({
    ...{ id, title, more: 0, problem: null },
    rows: [{ id: 'a', title: 'Refund twice' }],
  })
  const ctx = {
    ask: async () => ({
      status: 200,
      body: { sections: [section('sentry.issues', 'SENTRY'), section('review.open', 'REVIEWS')] },
    }),
  }
  const side = sideLists(ctx, fold)
  side.update('app')
  await vi.waitFor(() => expect((side.node as StillElement).children).toHaveLength(1))
  const names = (node: unknown) =>
    (node as StillElement).children.map((one) => one.children[0]?.textContent)
  expect(names(side.reviews)).toEqual(['Reviews'])
  expect(names(side.node)).toEqual(['Sentry'])
})
