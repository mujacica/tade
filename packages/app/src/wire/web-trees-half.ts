import { randomBytes } from 'node:crypto'
import type { Config } from '@tade/core'
import type { Places, WebTrees } from '@tade/web'
import type { Wiring } from './context.ts'
import { RunsAsked } from './runs-asked.ts'
import type { FinishDeps } from './web-finish.ts'
import { ReviewReads } from './web-reviews.ts'
import { type TreesHeld, treesFor } from './web-trees.ts'

// What a page reads of a project's work and what it may do to finish it, made
// out of the window: the two halves over one set of reads, so an act is checked
// against what the page was shown.

/** What the away subject hands this: its own readers, and nothing of itself. */
export interface TreesOf {
  config(): Config
  known(): readonly string[]
  places(task: string): Places
}

export interface TreesWired {
  trees: WebTrees
  finish: FinishDeps
}

export function treesWired(wire: Wiring, of: TreesOf): TreesWired {
  const asked = new RunsAsked(() => wire.now())
  const host = () => {
    const found = wire.opts.extensions
    if (!found) throw new Error('no extensions are loaded here')
    return found
  }
  // Read as the orchestrator reads them: a page that looks is nothing the
  // person said, and so nothing their conversation shows.
  const reviews = new ReviewReads({
    config: () => of.config(),
    call: (tool, input) =>
      host().call(tool, input, {
        caller: { kind: 'orchestrator' },
        tade: wire.opts.extensionWorkbench ?? null,
      }),
    known: () => of.known(),
    now: () => wire.now(),
  })
  const held: TreesHeld = {
    home: wire.opts.home,
    config: () => of.config(),
    live: () => wire.live ?? null,
    known: () => of.known(),
    places: (task) => of.places(task),
    now: () => wire.now(),
    judged: () => wire.opts.extensions ?? null,
    calls: (task) => wire.opts.client.events({ types: ['tool_call'], task }),
    asked,
    reviews: {
      reviews: (wanted) => reviews.reviews(wanted),
      review: (wanted) => reviews.review(wanted),
      patch: (wanted) => reviews.patch(wanted),
    },
    trouble: (err) =>
      wire.note(new Error(`the away view could not read a project's work: ${err.message}`)),
  }
  return {
    trees: treesFor(held),
    finish: {
      held,
      reviews,
      async run(tool, input, caller, progress) {
        const id = `away-${randomBytes(6).toString('hex')}`
        const hush = host().onRun((run) => {
          if (run.id === id && run.state === 'progress') progress(run.text)
        })
        try {
          return await host().call(tool, input, {
            caller,
            id,
            tade: wire.opts.extensionWorkbench ?? null,
          })
        } finally {
          hush()
        }
      },
      append: (event) => wire.opts.client.log.append(event),
      hurry: (task) => wire.live?.hurryUp(task),
      trouble: (err) => wire.note(err),
    },
  }
}
