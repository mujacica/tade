import type { Share } from '@tade/core'
import { describe, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { type DocumentPiece, noDocuments, noFiles, type WebDocuments } from '../src/documents.ts'
import { ShareStore, shareDigest } from '../src/share-store.ts'
import { carrySharedThere, type SharedThereAsk, sharesPut } from '../src/shared.ts'
import { NOTHING, type WebTrees } from '../src/trees.ts'

// The server half of shares, as this machine answers it: what it puts on a
// linked Tade Server (`sharesPut`), and a reader's read relayed down by that
// server, answered by this machine's own reader's door for that share alone
// (`carrySharedThere`) — never believing the server's copy.

const TASK = 'app/fix-login'
const NOW = Date.parse('2026-12-24T10:00:00Z')

const documents: WebDocuments = {
  list: async () => noDocuments(null),
  piece: async (wanted): Promise<DocumentPiece> => ({
    row: { asked: { words: 'private question' } } as unknown as DocumentPiece['row'],
    words: `# Plan for ${wanted.task}/${wanted.name}\n`,
    from: wanted.from,
    next: null,
    bytes: 20,
    file: 'f1',
    why: null,
  }),
  html: async () => ({ html: '', why: 'none' }),
  picture: async () => ({ type: '', data: '', why: 'none' }),
  tile: async () => ({ words: '', pictures: [], why: 'none' }),
  files: async () => noFiles('none'),
  file: async () => null,
  ranged: async () => null,
  captions: async () => null,
  versions: async () => ({ versions: [], now: false, refresh: true, why: null }),
}

const asked: string[] = []
const trees: WebTrees = {
  read: (async (kind: string, wanted: Record<string, unknown>) => {
    asked.push(`${kind} ${String(wanted.task)} ${String(wanted.path ?? '')}`)
    if (kind === 'changes')
      return {
        tree: { project: 'app', task: TASK, shared: false, branch: 'secret', base: '', head: 'h' },
        files: [{ path: 'src/a.ts', was: '', what: 'changed', added: 2, removed: 1 }],
        all: 1,
        added: 2,
        removed: 1,
        from: 0,
        why: null,
      }
    if (kind === 'diff') return { ...NOTHING.diff(null), words: '+new\n-old\n', mark: 'm' }
    return NOTHING[kind as 'folder'](null)
  }) as WebTrees['read'],
}

async function made(
  over: { comments?: boolean; document?: string | null; changes?: boolean } = {},
) {
  const store = new ShareStore({ home: tmp('tade-shared-there-'), now: () => NOW })
  const done = await store.make({
    what: {
      project: 'app',
      task: TASK,
      document: over.document === undefined ? 'plan.md' : over.document,
      changes: over.changes ?? true,
    },
    comments: over.comments ?? true,
    days: 7,
    by: 'you',
  })
  if (!done.made) throw new Error('no share made')
  const commented: Share[] = []
  const at = {
    store,
    documents,
    trees,
    enabled: true,
    commented: (share: Share) => commented.push(share),
  }
  return { store, share: done.share, token: done.token, at, commented }
}

const ask = (
  share: string,
  name: SharedThereAsk['name'],
  query = '',
  comment: SharedThereAsk['comment'] = null,
) => ({
  share,
  name,
  query,
  comment,
})

describe('what this machine puts on its server', () => {
  it('is every live share, what it opens and its token’s digest, never the token or who made it', async () => {
    const { store, share, token } = await made()
    const put = sharesPut({ store, standing: () => ({ enabled: true, days: 7, comments: true }) })
    expect(put).toEqual([
      {
        id: share.id,
        digest: shareDigest(token),
        task: TASK,
        document: 'plan.md',
        changes: true,
        comments: true,
        at: new Date(NOW).toISOString(),
        until: new Date(NOW + 7 * 24 * 60 * 60 * 1000).toISOString(),
      },
    ])
    expect(JSON.stringify(put)).not.toContain(token)
    expect(JSON.stringify(put)).not.toContain('you')
    // Shares turned off here are none there either.
    expect(
      sharesPut({ store, standing: () => ({ enabled: false, days: 7, comments: true }) }),
    ).toEqual([])
  })
})

describe('a reader’s read a server relayed down', () => {
  it('is answered by this door for that share alone: its document, its change, and a diff only of a path the change lists', async () => {
    const { share, at } = await made()
    const doc = await carrySharedThere(ask(share.id, 'shared document', 'from=0'), at, 56 * 1024)
    expect(doc.refused).toBeNull()
    expect(JSON.parse(doc.body as string)).toMatchObject({ words: `# Plan for ${TASK}/plan.md\n` })
    // The words alone, never the person's own row.
    expect(doc.body).not.toContain('private question')
    const changes = await carrySharedThere(ask(share.id, 'shared changes', 'from=0'), at, 56 * 1024)
    expect(JSON.parse(changes.body as string).files).toHaveLength(1)
    // Never where it works: no branch.
    expect(changes.body).not.toContain('secret')
    const diff = await carrySharedThere(
      ask(share.id, 'shared diff', 'path=src/a.ts'),
      at,
      56 * 1024,
    )
    expect(JSON.parse(diff.body as string).words).toBe('+new\n-old\n')
    const elsewhere = await carrySharedThere(
      ask(share.id, 'shared diff', 'path=src/secret.ts'),
      at,
      56 * 1024,
    )
    expect(elsewhere).toEqual({ body: null, refused: 'no_such' })
  })

  it('believes nothing of the server’s copy: a share not live here, or shares off here, opens nothing', async () => {
    const { store, share, at } = await made()
    expect(await carrySharedThere(ask('0'.repeat(16), 'shared document'), at, 56 * 1024)).toEqual({
      body: null,
      refused: 'no_such',
    })
    expect(
      await carrySharedThere(
        ask(share.id, 'shared document'),
        { ...at, enabled: false },
        56 * 1024,
      ),
    ).toEqual({ body: null, refused: 'no_such' })
    await store.revoke(share.id, 'you')
    expect(await carrySharedThere(ask(share.id, 'shared document'), at, 56 * 1024)).toEqual({
      body: null,
      refused: 'no_such',
    })
  })

  it('keeps a reader’s comment for the person as one left at this door is, and refuses on a read-only share', async () => {
    const { store, share, at, commented } = await made()
    const comment = { name: 'Ana', passage: 'the plan', words: 'Looks right.' }
    expect(
      await carrySharedThere(ask(share.id, 'shared comment', '', comment), at, 56 * 1024),
    ).toEqual({
      body: '{"kept":true}',
      refused: null,
    })
    expect(store.byId(share.id)?.waiting.map((one) => one.words)).toEqual(['Looks right.'])
    expect(commented.map((one) => one.id)).toEqual([share.id])
    expect(
      await carrySharedThere(ask(share.id, 'shared comment', '', null), at, 56 * 1024),
    ).toEqual({
      body: null,
      refused: 'malformed',
    })
    const locked = await made({ comments: false })
    expect(
      await carrySharedThere(
        ask(locked.share.id, 'shared comment', '', comment),
        locked.at,
        56 * 1024,
      ),
    ).toEqual({ body: null, refused: 'locked' })
    // A read of what is not shared is nothing.
    const changesOnly = await made({ document: null })
    expect(
      await carrySharedThere(
        ask(changesOnly.share.id, 'shared document'),
        changesOnly.at,
        56 * 1024,
      ),
    ).toEqual({ body: null, refused: 'no_such' })
  })

  it('refuses an answer too long for a frame, rather than sending it', async () => {
    const { share, at } = await made()
    const cut = await carrySharedThere(ask(share.id, 'shared document'), at, 10)
    expect(cut.body).toBeNull()
    expect(cut.refused).toMatch(/too long/)
  })
})
