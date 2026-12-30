import { FILE_READ_MOST, type FileSaid, fileFrom, noFile } from '@tade/protocol/checkout'
import { READ_MOST } from '@tade/protocol/place'
import { TREE_WHYS, TreePath, type WebTrees } from '@tade/web'
import type { WebFileReads } from '@tade/web/reads'
import { languageOf } from '../highlight.ts'
import { framed, linesSpans, spansThatFit } from '../spans.ts'

// One file in a checkout from its top, as `tade/1` reads it (`file`, `sides`,
// `@tade/protocol`'s `checkout.ts`): **the very read this machine's own Desk
// opens a file with** (`web-trees.ts`'s `file`) — confined to its tree, links
// never followed, every piece cleaned of what looks like a key and of where
// this machine keeps things — said in the protocol's words and cut to the top
// `FILE_READ_MOST` bytes, so a device's FILES opens a file in place beside the
// side, as the TUI's viewer does. Nothing here opens a file itself. Its lines carry the colours
// the TUI's viewer paints them in (`spans.ts`), as many as fit a frame; `serve.ts` takes them off
// for a device whose hello did not say `spans`.

/** The protocol's `file` read over this machine's own trees half: `task` a task, or a project by its name. */
export function fileReads(half: () => WebTrees | undefined): WebFileReads {
  return {
    async top(task, path) {
      const said = (why: string) => JSON.stringify(noFile(path, why))
      if (!TreePath.safeParse(path).success)
        return said('that is not a file’s path inside its tree')
      const trees = half()
      if (trees === undefined) return said(TREE_WHYS.off)
      const project = task.split('/')[0] ?? ''
      const piece = await trees.read('file', {
        project,
        // A project named alone is its own checkout, as FILES lists it there.
        task: task.includes('/') ? task : '',
        path,
        from: 0,
        mark: '',
      })
      if (piece.why === 'binary')
        return JSON.stringify({ ...noFile(path, ''), binary: true, why: null })
      if (piece.why !== null)
        return said(TREE_WHYS[piece.why as keyof typeof TREE_WHYS] ?? piece.why)
      const out: FileSaid = fileFrom(path, piece.words, {
        cut: piece.next !== null || piece.words.length > FILE_READ_MOST,
        bytes: piece.bytes,
      })
      return JSON.stringify(coloured(out))
    },
  }
}

/** A file's top with its colours, as many lines' as fit a read. */
export function coloured(out: FileSaid, most = READ_MOST): FileSaid {
  const language = languageOf(out.path)
  const spans = linesSpans(out.lines, language)
  if (spans === null) return { ...out, language }
  const kept = spansThatFit(spans, framed({ ...out, language }), most)
  return kept === null ? { ...out, language } : { ...out, language, spans: kept }
}
