import type { SnapshotInput } from '../src/input.ts'
import {
  type CheckRow,
  type ChecksPage,
  type CommitRow,
  checksRev,
  type FindingOut,
  type FindingsPage,
  isTreeKind,
  NOTHING,
  noTreePiece,
  pieceFrom,
  pieceUpTo,
  type ReviewPage,
  type ReviewRow,
  reviewRev,
  sourceOf,
  TREE_PAGES,
  type TreeAnswers,
  type TreeHead,
  type TreeKind,
  type TreePiece,
  treeWanted,
  type WebTrees,
} from '../src/trees.ts'
import { deskInput } from './desk-world.ts'
import { NOW } from './fixtures.ts'

// The made-up world's work: one task with a review out, one in a shared
// checkout, checks that are red, long logs, and files — kept in memory and read
// by the same asks, in pieces, as the window's half reads a disk.

const ago = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString()
const SHA = (n: number) => n.toString(16).padStart(40, 'c')
export const HEAD = SHA(1)
export const PROJECT = 'tally-billing'
export const TASK = 'tally-billing/refund-emails'

/** The world, with its projects able to run, overrule, save a file and, where `merges`, merge. */
export function treesInput(merges = true, over: Partial<SnapshotInput> = {}): SnapshotInput {
  const made = deskInput()
  return deskInput({
    projects: made.projects.map((one) => ({
      ...one,
      can: [
        ...one.can,
        ...[
          'check',
          'overrule',
          'comment',
          'save',
          'where',
          'discard',
          'approve',
          'resolve',
          ...(merges ? ['merge'] : []),
        ].map((verb) => ({
          verb,
          how: 'now' as const,
        })),
      ],
      cannot: merges
        ? one.cannot
        : [
            ...one.cannot,
            { verb: 'merge', why: 'merging is off: only you change it, in Settings' },
          ],
    })),
    ...over,
  })
}

const DIFF = `diff --git a/src/links/check.ts b/src/links/check.ts
index 1a2b3c4..5d6e7f8 100644
--- a/src/links/check.ts
+++ b/src/links/check.ts
@@ -12,9 +12,11 @@ export async function checkLinks(page: Page): Promise<Broken[]> {
   const broken: Broken[] = []
   for (const link of page.links) {
-    const answer = await fetch(link.href)
-    if (answer.status >= 400) broken.push({ link, status: answer.status })
+    const answer = await fetch(link.href, { redirect: 'manual', signal: AbortSignal.timeout(TIMEOUT_MS) })
+    // A redirect is an answer: only what is gone, or never comes, is broken.
+    if (answer.status >= 400 && answer.status !== 429) {
+      broken.push({ link, status: answer.status })
+    }
   }
   return broken
 }
`
const LONG = `diff --git a/pnpm-lock.yaml b/pnpm-lock.yaml
--- a/pnpm-lock.yaml
+++ b/pnpm-lock.yaml
@@ -1,0 +1,3000 @@
${Array.from({ length: 3_000 }, (_, n) => `+  /undici@8.${n}.0: resolution integrity sha512-${'x'.repeat(40)}`).join('\n')}
`
const NEW = `diff --git a/test/links/check.test.ts b/test/links/check.test.ts
new file mode 100644
--- /dev/null
+++ b/test/links/check.test.ts
@@ -0,0 +1,4 @@
+import { expect, it } from 'vitest'
+it('takes a redirect as an answer', async () => {
+  expect(await checkLinks(page('/moved'))).toEqual([])
+})
\\ No newline at end of file
`
export const DIFFS: Record<string, string> = {
  'src/links/check.ts': DIFF,
  'test/links/check.test.ts': NEW,
  'pnpm-lock.yaml': LONG,
  'docs/a-file-with-a-name-nobody-would-choose-but-some-tool-did/and-it-goes-on-for-a-while/index.generated.ts':
    '',
}

const files = (): TreeAnswers['changes']['files'] => [
  { path: 'src/links/check.ts', was: '', what: 'changed', added: 5, removed: 2 },
  { path: 'test/links/check.test.ts', was: '', what: 'added', added: 4, removed: 0 },
  { path: 'pnpm-lock.yaml', was: '', what: 'changed', added: 3_000, removed: 0 },
  {
    path: 'docs/a-file-with-a-name-nobody-would-choose-but-some-tool-did/and-it-goes-on-for-a-while/index.generated.ts',
    was: 'docs/index.ts',
    what: 'renamed',
    added: 0,
    removed: 0,
  },
  { path: 'public/shot.png', was: '', what: 'new', added: null, removed: null },
]

/** What is kept of a run from before its whole log was. */
export const KEPT_END = 'Found 0 errors. Watching for file changes.\n'

export const LOG = `${Array.from(
  { length: 2_400 },
  (_, n) => ` ✓ test/part-${n}.test.ts (${(n % 9) + 1} tests) ${n % 300} ms`,
).join(
  '\n',
)}\n FAIL  test/links/check.test.ts > takes a redirect as an answer\nAssertionError: expected [ { status: 301 } ] to deeply equal []\n\n Tests  1 failed | 8811 passed\n`

const check = (over: Partial<CheckRow>): CheckRow => ({
  id: 'tests',
  title: 'tests',
  run: 'pnpm test',
  state: 'passed',
  required: true,
  skip: '',
  summary: '',
  seconds: 252,
  since: '',
  at: ago(31),
  commit: HEAD,
  carried: false,
  by: 'refund-emails',
  log: '',
  tail: false,
  failing: [],
  more: 0,
  ...over,
})

export const CHECKS: readonly CheckRow[] = [
  check({
    state: 'failed',
    summary: '1 failed, 8811 passed',
    log: 'abc123-0011aabb.log',
    tail: true,
    failing: ['test/links/check.test.ts'],
    more: 2,
  }),
  check({ id: 'types', title: 'types', run: 'pnpm exec tsc --noEmit', seconds: 18, carried: true }),
  check({
    id: 'pages',
    title: 'every page builds, with every link followed and every picture fetched',
    run: "pnpm exec docs build --strict --every-link --every-picture --out /dev/null --reporter json | jq '.broken | length'",
    state: 'not run',
    seconds: null,
    at: '',
    commit: '',
    by: '',
  }),
  check({
    id: 'windows',
    title: 'tests (windows)',
    run: 'pnpm test',
    state: 'not run',
    required: false,
    skip: 'it needs Windows, and this machine is Linux',
    seconds: null,
    at: '',
    commit: '',
    by: '',
  }),
]

const review = (over: Partial<ReviewRow>): ReviewRow => ({
  number: 412,
  said: '#412',
  title: 'A redirect is an answer, not a broken link',
  url: 'https://github.com/acme/tally-billing/pull/412',
  author: 'mona',
  mine: true,
  waitingOnYou: false,
  state: 'open',
  checks: 'passed',
  decision: 'approved',
  conflicts: false,
  blocked: '',
  branch: 'refund-emails',
  base: 'main',
  task: TASK,
  opened: ago(400),
  updated: ago(25),
  ...over,
})

export const REVIEWS: readonly ReviewRow[] = [
  review({}),
  review({
    number: 415,
    said: '#415',
    title:
      'Read the search index from the built site instead of asking every page for its words again',
    author: 'sam',
    mine: false,
    waitingOnYou: true,
    checks: 'failed',
    decision: 'review required',
    task: '',
    branch: 'search-index',
    url: 'https://github.com/acme/tally-billing/pull/415',
  }),
]

const THREADS: ReviewPage['threads'] = Array.from({ length: TREE_PAGES.threads + 3 }, (_, n) => ({
  id: `t${n}`,
  rev: `c1.t${n}`,
  path: n === 1 ? '' : 'src/links/check.ts',
  line: n === 1 ? null : 14 + n,
  resolved: n > 2,
  outdated: n === 2,
  comments: [
    {
      by: 'sam',
      bot: false,
      at: ago(90 - n),
      body:
        n === 0
          ? 'Why is **429** not broken?\n\n```ts\nif (answer.status === 429) return retry(link)\n```\n\nSee [the notes](https://example.com/notes).'
          : `A word about line ${n}.`,
    },
    ...(n === 0
      ? [{ by: 'review-robot', bot: true, at: ago(40), body: 'It asks again later. No bug found.' }]
      : []),
  ],
}))

const REMARKS: ReviewPage['remarks'] = [
  {
    id: 'r0',
    by: 'review-robot',
    bot: true,
    at: ago(120),
    body: 'Two things are worth a look:\n\n- the **redirect** case\n- the time it waits before it asks again',
  },
  { id: 'r1', by: '', bot: false, at: ago(100), body: 'Does it follow more than one redirect?' },
  { id: 'r2', by: 'sam', bot: false, at: ago(55), body: 'It reads well now. Thank you.' },
]

const finding = (over: Partial<FindingOut>): FindingOut => ({
  key: `${TASK}:swallowed_error`,
  asked: 'Does the change catch an error and carry on without saying so?',
  file: 'src/links/check.ts',
  task: TASK,
  at: ago(60),
  stands: true,
  account: null,
  verdict: null,
  ...over,
})

/** What the automatic review asked: not answered, answered, judged, and raised no more. */
export const FINDINGS: readonly FindingOut[] = [
  finding({}),
  finding({
    key: `${TASK}:test_missing`,
    asked: 'Is behaviour changed with no test that would fail without the change?',
    account: {
      did: 'not real',
      said: 'The redirect case is tested in test/links/check.test.ts, in the first test. It fails without the change because the old code called any answer of 400 or more broken.',
      at: ago(20),
    },
  }),
  finding({
    key: `${TASK}:secret`,
    asked: 'Does the change add a password, key or token?',
    file: '',
    account: { did: 'fixed', said: 'It is read from the environment now.', at: ago(30) },
    verdict: { was: 'confirmed', at: ago(10) },
  }),
  finding({
    key: `${TASK}:todo`,
    asked: 'Does the change leave work for later without saying where it is written down?',
    stands: false,
    verdict: { was: 'false positive', at: ago(10) },
  }),
]

export const FILES: Record<string, string> = {
  'README.md': '# atlas-docs\n\nThe site.\n',
  'package.json': '{ "name": "atlas-docs" }\n',
  'src/links/check.ts': `${Array.from({ length: 2_000 }, (_, n) => `export const line${n} = ${n} // ${'a word '.repeat(6)}`).join('\n')}\n`,
  'src/index.ts': "export * from './links/check.ts'\n",
  empty: '',
}

/** What a piece of one text is, out of memory. */
async function piece(words: string, asked: { from: number; mark: string; end?: number | null }) {
  const bytes = Buffer.from(words)
  const mark = `m${bytes.length}`
  if (asked.mark !== '' && asked.mark !== mark) return noTreePiece('moved')
  const stretch = {
    bytes: bytes.length,
    read: async (from: number, most: number) => bytes.subarray(from, from + most),
  }
  const end = asked.end ?? null
  const cut =
    end === null
      ? await pieceFrom(stretch, asked.from)
      : await pieceUpTo(stretch, end === 0 ? bytes.length : end)
  if (typeof cut === 'string') return noTreePiece(cut)
  const said: TreePiece = {
    words: cut.piece,
    from: cut.from,
    next: cut.next,
    before: cut.from > 0 ? cut.from : null,
    bytes: bytes.length,
    mark,
    going: false,
    why: null,
  }
  return said
}

export interface TreesWorld extends WebTrees {
  diffs: Record<string, string>
  files: TreeAnswers['changes']['files']
  checks: CheckRow[]
  reviews: ReviewRow[]
  logs: Record<string, string>
  state: ChecksPage['state']
  over: Partial<ChecksPage>
  review: Partial<ReviewPage>
  remarks: ReviewPage['remarks']
  findings: FindingOut[]
  judged: Partial<FindingsPage>
  shared: boolean
  /** Why one kind cannot be read, where it cannot. */
  why: Partial<Record<TreeKind, string>>
  /** A log that is being written. */
  going: string | null
  asked: string[]
  /** The files of its tree as they are now, by path: what is read and saved. */
  texts: Record<string, string>
}

export function treesWorld(): TreesWorld {
  const head = (at: { project: string; task: string }): TreeHead => ({
    project: at.project,
    task: at.task,
    shared: world.shared && at.task !== '',
    branch: at.task === '' ? 'main' : 'refund-emails',
    base: at.task === '' ? '' : 'main',
    head: HEAD,
  })
  const commits: CommitRow[] = Array.from({ length: TREE_PAGES.commits + 4 }, (_, n) => ({
    sha: SHA(n + 1),
    at: ago(30 + n * 50),
    subject:
      n === 0
        ? 'A redirect is an answer, and a page that asks too often is asked again later instead of called broken'
        : `Follow link number ${n}`,
    task: n % 3 === 2 ? '' : TASK,
    files: 2,
    added: 9,
    removed: n === 1 ? null : 2,
  }))
  const answers: { [K in TreeKind]: (wanted: any) => Promise<TreeAnswers[K]> | TreeAnswers[K] } = {
    changes: (wanted) =>
      world.shared && wanted.task !== ''
        ? { ...NOTHING.changes(null), tree: head(wanted) }
        : {
            tree: head(wanted),
            files: world.files.slice(wanted.from, wanted.from + 4),
            all: world.files.length,
            added: 3_009,
            removed: 2,
            from: wanted.from,
            why: null,
          },
    commits: (wanted) => ({
      tree: head(wanted),
      commits: commits.slice(wanted.from, wanted.from + TREE_PAGES.commits),
      from: wanted.from,
      next:
        commits.length > wanted.from + TREE_PAGES.commits ? wanted.from + TREE_PAGES.commits : null,
      why: null,
    }),
    commit: (wanted) => {
      const one = commits.find((each) => each.sha === wanted.sha)
      if (one === undefined) return NOTHING.commit('none')
      const all = world.files.slice(0, 2)
      return { commit: one, files: all, all: 2, added: 9, removed: 2, from: 0, why: null }
    },
    diff: (wanted) => {
      const words = world.diffs[wanted.path]
      return words === undefined ? noTreePiece('none') : piece(words, wanted)
    },
    checks: (wanted) => ({
      ...NOTHING.checks(null),
      tree: head(wanted),
      checks: world.checks,
      state: world.state,
      pending: 'pages has not run',
      unread: ['.github/workflows/deploy.yml has a step Tade could not place'],
      source: '.githooks/pre-commit',
      rev: checksRev({ head: HEAD, state: world.state, running: false, newest: 0 }),
      ...world.over,
    }),
    log: async (wanted) => {
      const words = world.logs[wanted.log]
      if (words === undefined)
        return world.going === wanted.log
          ? { ...noTreePiece(null), going: true }
          : { ...noTreePiece('not kept'), words: KEPT_END, bytes: KEPT_END.length, mark: 'tail' }
      const got = await piece(words, { ...wanted, mark: '' })
      return { ...got, mark: 'l', going: world.going === wanted.log }
    },
    findings: (wanted) => ({
      findings: world.findings.slice(wanted.from, wanted.from + 3),
      all: world.findings.length,
      open: 2,
      from: wanted.from,
      judge: 'here',
      read: wanted.task === '' ? null : { at: ago(60), commit: HEAD, files: 5, moved: false },
      part: '',
      trouble: '',
      why: null,
      ...world.judged,
    }),
    reviews: ({ project }) => ({
      ...NOTHING.reviews(null),
      reviews: project === PROJECT ? world.reviews : [],
      one: 'pull request',
      many: 'pull requests',
    }),
    review: (wanted) => {
      const one = world.reviews.find((each) => each.number === wanted.number)
      if (one === undefined) return NOTHING.review('there is no such pull request')
      return {
        review: one,
        verdicts: [
          { by: 'sam', bot: false, kind: 'approved', at: ago(50) },
          { by: 'review-robot', bot: true, kind: 'commented', at: '' },
        ],
        checks: [
          { name: 'ci / tests', state: 'passed', summary: '', url: 'https://github.com/acme/x/1' },
          { name: 'ci / pages', state: 'skipped', summary: 'nothing to build', url: '' },
        ],
        files: world.files.slice(0, 2),
        threads: THREADS.slice(wanted.from, wanted.from + TREE_PAGES.threads),
        all: THREADS.length,
        open: 3,
        from: wanted.from,
        unmerged: one.checks === 'failed' ? 'Its checks are red.' : '',
        saying: {
          as: 'mona',
          where: 'acme/x on github.com',
          rev: 'c1',
          why: '',
        },
        remarks: world.remarks,
        older: true,
        rev: reviewRev({ head: HEAD, state: one.state, decision: one.decision }),
        why: null,
        ...world.review,
      }
    },
    patch: (wanted) => piece(world.diffs[wanted.path] ?? '', wanted),
    folder: (wanted) => {
      const inside = wanted.path === '' ? '' : `${wanted.path}/`
      const names = new Map<string, number | null>()
      for (const [path, words] of Object.entries(FILES)) {
        if (!path.startsWith(inside)) continue
        const [first, ...rest] = path.slice(inside.length).split('/')
        names.set(first ?? '', rest.length > 0 ? null : words.length)
      }
      const entries = [...names].map(([name, size]) => ({
        name,
        what: size === null ? ('folder' as const) : ('file' as const),
        size,
      }))
      if (inside === '') entries.push({ name: 'latest', what: 'link' as never, size: null })
      if (entries.length === 0) return NOTHING.folder('none')
      const page = entries.slice(wanted.from, wanted.from + 4)
      return { path: wanted.path, entries: page, all: entries.length, from: wanted.from, why: null }
    },
    file: (wanted) => {
      const words = world.texts[wanted.path]
      return words === undefined ? noTreePiece('none') : piece(words, wanted)
    },
    source: (wanted) => {
      const words = world.texts[wanted.path]
      if (words === undefined) return NOTHING.source('none')
      return sourceOf(wanted.path, Buffer.from(words), (text) => !text.includes('sk-live'))
    },
  }
  const world: TreesWorld = {
    diffs: { ...DIFFS },
    files: files(),
    checks: CHECKS.map((one) => ({ ...one })),
    reviews: REVIEWS.map((one) => ({ ...one })),
    logs: { 'abc123-0011aabb.log': LOG },
    state: 'fail',
    over: {},
    review: {},
    remarks: REMARKS,
    findings: [...FINDINGS],
    judged: {},
    shared: false,
    why: {},
    going: null,
    asked: [],
    texts: { ...FILES },
    async read(kind, wanted) {
      world.asked.push(kind)
      const why = world.why[kind]
      if (why !== undefined) return NOTHING[kind](why)
      return answers[kind](wanted) as Promise<TreeAnswers[typeof kind]>
    },
  }
  return world
}

/** A path as a page asks it, answered by the world as the server would: here, or over there. */
export async function treeAsked(world: WebTrees, path: string) {
  const url = new URL(path, 'http://here')
  const kind = url.pathname.split('/').at(-1) ?? ''
  if (!isTreeKind(kind)) return { status: 404, body: null }
  const wanted = treeWanted(kind, url.searchParams)
  if (wanted === null) return { status: 404, body: null }
  return { status: 200, body: JSON.parse(JSON.stringify(await world.read(kind, wanted as never))) }
}
