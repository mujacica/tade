import {
  type Attribution,
  readAttribution,
  recordAttribution,
  reviewAddress,
  wordsHash,
} from '@tade/core'
import type { Forge, Review, Thread } from '@tade/forges-core'
import { markedBy, marker, withoutMarker } from './reviewing.ts'

// The forge as this extension asks it, where nothing on it may say Tade was
// there (`ProjectRef.noAttribution`).
//
// Everything else here knows a review's task by the trailer in its body, and
// Tade's own comments by the marker in them. So the two are put back as they
// are read, out of Tade's record (`attribution.ts`), and taken off as they are
// written: one place, and every reader goes on reading what it always did. A
// trailer or a marker already on the forge is read as before and wins.
//
// **Always in the way of a read, whatever the setting says now**: a review
// opened with it on is still its task's after it is turned off.

/** The forge, with what Tade kept about its reviews read back in and `plain` words sent out. */
export function attributed(forge: Forge, home: string, plain: boolean): Forge {
  const known = () => readAttribution(home)
  const task = <R extends Review>(review: R, from: Attribution): R =>
    review.task === null
      ? { ...review, task: from.reviews.get(reviewAddress(review.ref)) ?? null }
      : review
  const own: Partial<Forge> = {
    async reviews(query) {
      const page = await forge.reviews(query)
      const from = await known()
      return { ...page, items: page.items.map((one) => task(one, from)) }
    },
    async review(ref) {
      const detail = await forge.review(ref)
      const from = await known()
      return { ...task(detail, from), threads: detail.threads.map((one) => marked(one, from)) }
    },
    async reviewOf(repo, branch) {
      const found = await forge.reviewOf(repo, branch)
      return found && task(found, await known())
    },
    async open(request) {
      const made = await forge.open(request)
      return task(made, await known())
    },
    async note(ref, what) {
      if (!plain) return forge.note(ref, what)
      const notes = what.notes.map((one) => ({ ...one, body: withoutMarker(one.body) }))
      // Before it goes up: one posted and never known again would come back as a
      // comment to answer, and one written down and never posted is nothing.
      await recordAttribution(
        home,
        [...what.notes.map((one) => one.body), what.body ?? ''].flatMap((body) => {
          const id = markedBy(body)
          return id ? [{ kind: 'comment' as const, words: wordsHash(withoutMarker(body)), id }] : []
        }),
      )
      return forge.note(ref, {
        ...what,
        notes,
        ...(what.body === undefined ? {} : { body: withoutMarker(what.body) }),
      })
    },
  }
  return new Proxy(forge, {
    get(target, key) {
      const mine = own[key as keyof Forge]
      if (mine) return mine
      const value = Reflect.get(target, key) as unknown
      return typeof value === 'function' ? value.bind(target) : value
    },
  })
}

function marked(thread: Thread, from: Attribution): Thread {
  if (from.comments.size === 0) return thread
  return {
    ...thread,
    comments: thread.comments.map((one) => {
      const id = markedBy(one.body) === null ? from.comments.get(wordsHash(one.body)) : undefined
      return id ? { ...one, body: `${one.body}\n${marker(id)}` } : one
    }),
  }
}
