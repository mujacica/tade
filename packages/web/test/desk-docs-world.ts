import { Readable } from 'node:stream'
import type { DocumentIn, DocumentRow, DocumentVersionRow, WebDocuments } from '../src/documents.ts'
import {
  DOCUMENT_TILE,
  documentKind,
  documentRow,
  isSource,
  noDocument,
  noDocuments,
  noFiles,
  noPicture,
  noTile,
  noVersions,
} from '../src/documents.ts'
import type { SnapshotInput } from '../src/input.ts'
import { deskInput } from './desk-world.ts'
import { NOW, queued } from './fixtures.ts'

// The documents of the made-up world: what is undecided travels on its project,
// and all of them are read from a window that keeps them in memory, in pieces.

const ago = (minutes: number) => NOW - minutes * 60_000

export function aDocument(over: Partial<DocumentIn> = {}): DocumentIn {
  return {
    task: 'atlas-docs/search-plan',
    name: 'plan.md',
    at: ago(12),
    state: 'written',
    bytes: 18_400,
    asked: '',
    summary: '',
    finished: true,
    followed: [],
    decided: null,
    ...over,
  }
}

export const UNDECIDED: readonly DocumentIn[] = [
  aDocument({
    asked:
      'Should the search index be built when the site is, or by a job of its own every hour?\nThe first is simpler and the second is fresher.',
    followed: ['atlas-docs/search-build'],
  }),
  aDocument({
    task: 'harbor-web/safari-export',
    name: 'what-is-wrong.md',
    at: ago(95),
    bytes: 3_200,
    summary: 'Why the export button does nothing on Safari, and three ways to fix it',
    finished: false,
  }),
  aDocument({
    task: 'parcel-api/labels',
    name: 'labels.md',
    at: ago(300),
    state: 'missing',
    bytes: null,
  }),
]

export const DECIDED: readonly DocumentIn[] = [
  aDocument({
    task: 'kestrel-etl/backfill',
    name: 'backfill.md',
    at: ago(2_000),
    summary: 'How to fill in the missing week',
    decided: { by: 'you', words: 'The second way, at night', at: ago(1_900), approved: true },
  }),
  aDocument({
    task: 'pantry-app/icons',
    name: 'icons.md',
    at: ago(4_000),
    decided: { by: 'Tade', words: 'Nothing follows', at: ago(3_900), approved: false },
  }),
  aDocument({
    task: 'pantry-app/old',
    name: 'old.md',
    at: ago(9_000),
    state: 'deleted',
    bytes: null,
    decided: { by: 'you', words: 'Nothing follows', at: ago(8_900), approved: false },
  }),
]

export const row = (one: DocumentIn): DocumentRow => documentRow(one, { text: 100_000 })

/** The world with its documents, and work that waits for one to be approved. */
export function docsInput(over: Partial<SnapshotInput> = {}): SnapshotInput {
  const made = deskInput()
  const on = ['atlas-docs/search-plan']
  const queue = [
    ...made.queue,
    queued({
      task: 'atlas-docs/search-build',
      project: 'atlas-docs',
      place: 0,
      state: { kind: 'waiting', on, approval: on },
      waitsOn: [{ task: 'atlas-docs/search-plan', why: 'which of the two ways is decided first' }],
    }),
  ]
  return deskInput({
    queue,
    projects: made.projects.map((one) => ({
      ...one,
      ...(one.desk === undefined || one.desk === null
        ? {}
        : {
            desk: {
              ...one.desk,
              documents: UNDECIDED.filter((each) => each.task.startsWith(`${one.name}/`)),
            },
          }),
    })),
    ...over,
  })
}

const LONG = Array.from(
  { length: 14 },
  (_, n) =>
    `## ${n + 1}. A part of it\n\nEvery page of the site is read once when it is built, and its words go into one file. ${'That file is what the search box asks, and nothing else is kept. '.repeat(4)}\n\n`,
).join('')

/** What each document says, as its file holds it. */
export const WORDS: Readonly<Record<string, string>> = {
  'plan.md': `# How the site is searched

The search box finds **nothing** today that was written this week. This says why, and what to change.

![The search box as it is now](search-box.png)

| Way | What it takes | How fresh | What can go wrong |
|---|---|---|---|
| Built with the site | one file of 2 MB | as old as the last build | the build takes 40 s longer |
| A job every hour | a machine that is always on | at most an hour | the job stops and nobody sees it |

- [x] Read how it is built now
- [ ] Choose one of the two

\`\`\`ts
export async function index(pages: AsyncIterable<Page>): Promise<SearchIndex> { return await words(pages) }
\`\`\`

> An index that is a day old is still better than none.

${LONG}`,
  'what-is-wrong.md': '# What is wrong\n\nSafari asks for a click.\n',
  'backfill.md': '# Backfill\n\nOne week is missing.\n',
  'icons.md': '# Icons\n\nThey are fine.\n',
}

/** What a test says a document of its own holds. */
export const WORDS_MORE = new Map<string, string>()

/** What a test says each version of one held, newest first, and whether the newest is the file now. */
export const VERSIONS = new Map<string, { words: string; row: DocumentVersionRow }[]>()
export const KEPT = { now: true, refresh: true }

/** What a test says a film of its own is. */
export const FILMS = new Map<string, Buffer>()

/** The window's half, over those words, a piece at a time. */
export function documentsWorld(most = 1_200): WebDocuments & { written: Map<string, DocumentIn> } {
  const written = new Map([...UNDECIDED, ...DECIDED].map((one) => [`${one.task} ${one.name}`, one]))
  const at = (asked: { task: string; name: string }) => written.get(`${asked.task} ${asked.name}`)
  return {
    written,
    list: async ({ from, by = 'waiting', only = 'all', q = '' }) => {
      const every = [...written.values()]
      const all = every
        .filter((one) =>
          only === 'all'
            ? true
            : only === 'decide'
              ? one.decided === null
              : documentKind(one.name) === only,
        )
        .filter((one) =>
          `${one.title ?? ''} ${one.name} ${one.task}`.toLowerCase().includes(q.toLowerCase()),
        )
        .sort(
          (a, b) =>
            (by === 'date' ? 0 : Number(a.decided !== null) - Number(b.decided !== null)) ||
            b.at - a.at,
        )
      return {
        ...noDocuments(null),
        documents: all.slice(from, from + 4).map(row),
        all: all.length,
        waiting: every.filter((one) => one.decided === null).length,
        from,
      }
    },
    versions: async ({ name }) => ({
      ...noVersions(null),
      ...KEPT,
      versions: (VERSIONS.get(name) ?? []).map((each) => each.row),
    }),
    piece: async ({ task, name, from, file, version }) => {
      const one = at({ task, name })
      if (one === undefined) return noDocument('none')
      if (one.state !== 'written') return noDocument(one.state, row(one))
      const is = `f${one.at}`
      if (file !== '' && file !== is) return noDocument('moved', row(one))
      const kept = VERSIONS.get(name)?.find((each) => each.row.id === version)
      if (version && kept === undefined) return noDocument('no version', row(one))
      const words = kept?.words ?? WORDS_MORE.get(name) ?? WORDS[name] ?? ''
      const cut = words.lastIndexOf('\n\n', from + most)
      const end = from + most >= words.length || cut <= from ? words.length : cut + 2
      return {
        row: row(one),
        words: words.slice(from, end),
        from,
        next: end < words.length ? end : null,
        bytes: words.length,
        file: is,
        why: null,
      }
    },
    tile: async (asked) => {
      const one = at(asked)
      if (one === undefined || one.state !== 'written') return noTile(one?.state ?? 'none')
      const words = WORDS[asked.name] ?? WORDS_MORE.get(asked.name) ?? ''
      return { ...noTile(null), words: words.slice(0, DOCUMENT_TILE) }
    },
    files: async ({ task, name }) => {
      const its = [...written.values()].filter((one) => one.task === task)
      const first = its.find((one) => one.name === name)
      if (first === undefined) return noFiles('none')
      const rows = [first, ...its.filter((one) => one !== first)]
      const apart = (one: DocumentIn) => one !== first && isSource(one.name)
      return {
        files: rows.filter((one) => !apart(one)).map(row),
        sources: rows.filter(apart).map(row),
        why: null,
      }
    },
    file: async (asked) => {
      const one = at(asked)
      if (one?.state !== 'written') return null
      const bytes = Buffer.from(WORDS[asked.name] ?? WORDS_MORE.get(asked.name) ?? '')
      return { name: asked.name, bytes: bytes.length, read: Readable.from([bytes]) }
    },
    ranged: async (asked) => {
      const bytes = FILMS.get(asked.name)
      if (at(asked) === undefined || bytes === undefined) return null
      return {
        bytes: bytes.length,
        file: 'film',
        read: (from, to) => Readable.from([bytes.subarray(from, to + 1)]),
        close: async () => {},
        failed: (err) => {
          throw err
        },
      }
    },
    captions: async ({ name }) => WORDS_MORE.get(name.replace(/\.mp4$/, '.vtt')) ?? null,
    html: async ({ name, version }) => {
      const kept = VERSIONS.get(name)?.find((each) => each.row.id === version)
      return {
        html: kept?.words ?? WORDS[name] ?? WORDS_MORE.get(name) ?? '',
        why: null,
        scripts: 'on',
      }
    },
    picture: async ({ src }) =>
      src === 'search-box.png' ? { type: 'image/png', data: PNG, why: null } : noPicture('gone'),
  }
}

/** A picture of 320 by 90, one colour. */
const PNG =
  'iVBORw0KGgoAAAANSUhEUgAAAUAAAABaCAIAAABGyBi0AAAA9klEQVR42u3TMQ0AIAwAwepEBEpQycSIhBpgJiVccgo++Wh9AI8KCcDAgIEBA4OBAQMDBgYMDN8MPNcGKjAwGBgwMGBgMLCBwcCAgQEDg4FVAwMDBgYDGxgMDBgYMDAY2MBgYMDAgIHBwICBAQODgQ0MBgYMDBgYDGxgMDBgYMDAYGDAwICBwcAGBgMDBgYMDAY2MBgYMDAY2MBgYMDAgIHBwAYGAwMGBgwMBhYODAwYGAxsYDAwYGDAwGBgA4OBAQMDBgYDAwYGDAwGNjAYGDAwYGAwsIHBwICBAQODgQEDAzcGBoozMBgYMDBgYDAwYGDAwMBBAmZATd0CmMYFAAAAAElFTkSuQmCC'
