import { z } from 'zod'
import { NOTICE_HAPPENINGS } from './notices.ts'

// Where a phone's app asks to be pushed (`push` → `pushed`): the tokens its
// push service handed it, kept by the server's own Tade beside the device that
// asked, and dropped when that device is revoked. A laptop's Away and a Tade
// Server answer it the same way (`conformance.ts`), so the app registers once
// whichever machine it talks to.
//
// **No device id in any ask**: a token is written under the device whose
// session sent it, so there is no shape in which one phone registers another.
// **Nothing here sends anything**: a push is what the machine decides on its
// own beat, and a frame that could ask for one would make a phone the thing
// that decides when this machine reaches out.
//
// Six asks, one each:
// - `register`: the app's device token, for notifications (`apns-push-type: alert`).
// - `start`: its push-to-start token, which starts the summary Live Activity
//   while the app is not running — and only that one: it names no work.
// - `activity`: one running activity's update token — the summary (`task`
//   null) or an agent the person follows on the Lock Screen.
// - `ended`: that activity ended on the phone; its token is dropped.
// - `forget`: every token this device gave, dropped.
// - `happenings`: which transitions this device is told about — its own
//   choice, kept beside its tokens and read back in the `settings` read
//   (`settings.ts`). A device that never said is told about all of them.

/** A push token, as APNs hands one out: lowercase hex, whole bytes, 32 of them or a few more. */
export const PushToken = z.string().regex(/^(?:[0-9a-f]{2}){32,100}$/)

/** A task's id: `<project>/<name>`, as task files say it. */
const Task = z
  .string()
  .max(201)
  .regex(/^[a-z0-9][a-z0-9._-]{0,99}\/[a-z0-9][a-z0-9._-]{0,99}$/)

/** The most activities one phone may have tokens for at once: the summary and the agents it follows. */
export const ACTIVITIES_MOST = 16

export const PushAsk = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('register'),
    service: z.literal('apns'),
    token: PushToken,
    /** A development build's token, which only Apple's sandbox host takes. */
    sandbox: z.boolean(),
  }),
  z.strictObject({ kind: z.literal('start'), token: PushToken, sandbox: z.boolean() }),
  z.strictObject({
    kind: z.literal('activity'),
    /** The agent it follows, or null for the summary. */
    task: Task.nullable(),
    token: PushToken,
    sandbox: z.boolean(),
  }),
  z.strictObject({ kind: z.literal('ended'), task: Task.nullable() }),
  z.strictObject({ kind: z.literal('forget') }),
  z.strictObject({
    kind: z.literal('happenings'),
    /** The transitions this device wants a notification for (`NOTICE_HAPPENINGS`); none is none. */
    wants: z
      .array(z.enum(NOTICE_HAPPENINGS))
      .max(NOTICE_HAPPENINGS.length)
      .refine((wants) => new Set(wants).size === wants.length, 'each happening once'),
  }),
])
export type PushAsk = z.infer<typeof PushAsk>
