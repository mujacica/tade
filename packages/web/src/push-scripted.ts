import { type ApnsNotice, type ApnsSender, apnsAnswerFor } from './apns-out.ts'
import type { LivePushWithBadge } from './live-out.ts'
import type { Notice } from './noticed.ts'
import { answerFor, type DeviceTo, type PushAnswer, type Pusher, type PushTo } from './push-out.ts'

// A push service that is not one: every notification kept, nothing sent, no
// socket opened and no credential needed.
//
// **The second implementation of `Pusher`, and the one every test uses.** The
// real one needs a VAPID key, a push service's cooperation and a phone that
// agreed — none of which a test may have, and the first two of which are
// somebody else's property. So the whole of the window's wiring is driven
// against this: the transitions, the budget, the quiet hours, the dedupe, the
// retries, the `410` clean-up and the revocation, each as what this recorded
// rather than as what somebody's phone did.
//
// `answers` is a queue of statuses, and what runs out is `201`: a test says
// what is different about the case it is about and nothing about the rest.
// Statuses rather than `PushAnswer`s, so a test asks for `410` and the real
// table (`answerFor`) is what turns it into *forget this* — a test that
// scripted the answer directly would be a test of its own fixture.
//
// **What this cannot prove** is that the bytes a real push service is handed
// are the bytes RFC 8291 wants. Nothing offline can, and it is not pretended
// here: `test/push-out.test.ts` drives the real sender against a stand-in for
// `https.request` and checks the protocol independently — the JWT verified
// against the public key with `node:crypto`, the encrypted record's own
// header read back — and real delivery to a real device is a manual check,
// recorded as one.

/** One notification this kept, as a test reads it back. */
export interface Pushed<To = PushTo, N = Notice> {
  to: To
  notice: N
  answer: PushAnswer
}

/** A `Pusher` that records and answers, with a queue of statuses. */
export interface ScriptedPusher<To = PushTo, N = Notice> extends Pusher<To, N> {
  /** Everything it was asked to send, oldest first. */
  readonly sent: readonly Pushed<To, N>[]
  /** What the next send is answered with. Mutable, so a test can add to it. */
  answers: number[]
  /** Make the next send throw, once: the failure a sender must survive. */
  throwOnce(said: string): void
}

/**
 * `read` is the service's own status table — `answerFor` for Web Push, and an
 * APNs sender's test hands `apnsAnswerFor`'s — and what runs out is `ok`.
 */
export function scriptedPusher<To = PushTo, N = Notice>(
  answers: readonly number[] = [],
  read: (status: number) => PushAnswer = answerFor,
  ok = 201,
): ScriptedPusher<To, N> {
  const sent: Pushed<To, N>[] = []
  let throwing: string | null = null
  const it: ScriptedPusher<To, N> = {
    sent,
    answers: [...answers],
    throwOnce(said) {
      throwing = said
    },
    send(to, notice) {
      if (throwing !== null) {
        const said = throwing
        throwing = null
        // **A throw and not an answer**, because that is the shape a real
        // sender can fail in that no status covers — and a beat that threw
        // because a notification did is the failure worth a test.
        return Promise.reject(new Error(said))
      }
      const answer = read(it.answers.shift() ?? ok)
      sent.push({ to, notice, answer })
      return Promise.resolve(answer)
    },
  }
  return it
}

/** One Live Activity push the scripted APNs sender kept. */
export interface Lived {
  to: DeviceTo
  push: LivePushWithBadge
  answer: PushAnswer
}

/** One background refresh the scripted APNs sender kept. */
export interface BackgroundPush {
  to: DeviceTo
  answer: PushAnswer
  /** The caller's count, retained in the old call shape; never put in the refresh payload. */
  badge: number
  /** The threads it says were read elsewhere. */
  read?: readonly string[]
}

/** One badge-only alert the scripted APNs sender kept. */
export interface BadgePush {
  to: DeviceTo
  answer: PushAnswer
  badge: number
}

/** An APNs sender that is not one: notifications, badges, refreshes and Live Activities kept. */
export interface ScriptedApns extends ScriptedPusher<DeviceTo, ApnsNotice>, ApnsSender {
  /** Every Live Activity push it was asked to send, oldest first. */
  readonly lived: readonly Lived[]
  /** Every background refresh it was asked to send, oldest first. */
  readonly backgrounds: readonly BackgroundPush[]
  /** Every badge-only alert it was asked to send, oldest first. */
  readonly badges: readonly BadgePush[]
}

/** `scriptedPusher` over Apple's own table (`apnsAnswerFor`, `410` as `Unregistered`). */
export function scriptedApns(answers: readonly number[] = []): ScriptedApns {
  const read = (status: number) => apnsAnswerFor(status, status === 410 ? 'Unregistered' : '')
  const alerts = scriptedPusher<DeviceTo, ApnsNotice>(answers, read, 200)
  const lived: Lived[] = []
  const backgrounds: BackgroundPush[] = []
  const badges: BadgePush[] = []
  return Object.assign(alerts, {
    lived,
    backgrounds,
    badges,
    background(to: DeviceTo, badge: number, threads?: readonly string[]): Promise<PushAnswer> {
      const answer = read(alerts.answers.shift() ?? 200)
      backgrounds.push({ to, answer, badge, ...(threads === undefined ? {} : { read: threads }) })
      return Promise.resolve(answer)
    },
    badge(to: DeviceTo, badge: number): Promise<PushAnswer> {
      const answer = read(alerts.answers.shift() ?? 200)
      badges.push({ to, answer, badge })
      return Promise.resolve(answer)
    },
    live(to: DeviceTo, push: LivePushWithBadge): Promise<PushAnswer> {
      const answer = read(alerts.answers.shift() ?? 200)
      lived.push({ to, push, answer })
      return Promise.resolve(answer)
    },
  })
}
