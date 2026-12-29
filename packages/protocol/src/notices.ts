import { z } from 'zod'

// A notification a device posts itself (`notice`), for a device that holds an
// open socket and draws its own — the Mac app (THREADS.md §6.3, §7.10). It is
// the machine's own decision, `@tade/web`'s `noticeFor`, with the very limits
// a push has (the hourly budget, quiet hours, presence, one per beat, each
// thing once), carried down the socket where a phone is reached through APNs:
// the decision reached a device only through a push service before, so a Mac
// on its own machine's loopback, with no push service between them, was told
// nothing.
//
// **What a push may say and nothing more**, because it is the same notice: a
// title and a line Tade wrote, one tag, the Inbox kind it is about, and — only
// where `push_details` named one piece of work — that work's address,
// revision and thread (`PUSH_SAYS_NOTHING`); a reply may name its thread
// without an address. A device that posts it decides nothing:
// whether to tell is the machine's, on its own beat, and no frame asks for one.
//
// Sent only to a device whose hello said `notices` — it posts them — at a
// machine whose welcome says it: an older device reads a frame it does not
// know as malformed.

/**
 * What a notice is about, as an Inbox kind (`@tade/core`'s `WaitingKind`), or
 * `done` or `replied` — a thread's reply, which a device answers with Reply.
 */
export const NOTICE_KINDS = [
  'asked',
  'approval',
  'held',
  'blocked',
  'document',
  'proposal',
  'request',
  'red',
  'stuck',
  'guest',
  'done',
  'replied',
] as const

/**
 * Which transition it is about (`@tade/web`'s `HAPPENINGS`), worst first:
 * `found` is a loud automation's finding, `replied` a thread's agent or Tade
 * answering in a thread that tells (design §7.1). A device that does not know
 * one reads it as another (Tade Mobile's `Happening.other`).
 */
export const NOTICE_HAPPENINGS = [
  'wants',
  'stuck',
  'held',
  'red',
  'done',
  'found',
  'replied',
] as const

// Fields are additive: an older reader strips a key it does not know rather
// than ending its socket. The frame around the notice remains strict.
export const PostedNotice = z.object({
  /** The worst transition it says, which a device may sound differently. */
  happening: z.enum(NOTICE_HAPPENINGS),
  /** The heading: always Tade's own name. */
  title: z.string().min(1).max(64),
  /** The line under it: a count and Tade's words, or one name under `push_details`. */
  says: z.string().min(1).max(300),
  /** The one tag a device replaces by, so an hour away is one notification. */
  tag: z.string().min(1).max(64),
  /** The Inbox kind, which a native app maps to the actions it offers. */
  category: z.enum(NOTICE_KINDS),
  /** The address of the one piece of work it names (`/t/<task>`), only beside a name. */
  opens: z.string().startsWith('/').max(260).optional(),
  /** That work's revision, which an action echoes as `was`: only beside `opens`. */
  rev: z.string().min(1).max(128).optional(),
  /**
   * The thread a reply answers in (`topic:…`, `task:…`, and the other thread
   * keys). Optional: a reader that does not know the field ignores it.
   */
  thread: z.string().min(1).max(232).optional(),
})
export type PostedNotice = z.infer<typeof PostedNotice>
