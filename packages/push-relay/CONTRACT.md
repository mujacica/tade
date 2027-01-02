# The push relay's contract

What a phone, a Tade and the relay say to each other, version 1. The shapes are `packages/protocol/src/push-relay.ts` (`@tade/protocol/push-relay`), which Tade imports. The apps follow this page. `test/contract.test.ts` holds the tables below to that file.

The relay is at `https://push.tade.sh`. It holds Apple's key, so no Tade and no app has to.

## How it goes

1. **The phone proves it runs the real app**, once. It gets a **ticket**.
2. **For each Tade it pairs, the phone asks for a pass**: its push address, locked together with that one Tade. It hands the pass to that Tade.
3. **The Tade sends the pass and a push**, signed with its own secret. The relay checks both and asks Apple.
4. **Signing out or unpairing cancels the pass.**

A pass is useless to anybody else: using it takes the secret of the Tade it names. Tade never sees the phone's address through the relay, and the relay never sees a notification's words.

## Requests

Every body is JSON, and is sent exactly as it was signed. `GET` has no body. Bytes are base64url without padding.

| Path | Who | Sends | Gets |
|---|---|---|---|
| `GET` `/relay/1/challenge` | phone | nothing | `challenge`, `until` |
| `POST` `/relay/1/phone` | phone | `PhoneAsk` | `ticket`, `until` |
| `POST` `/relay/1/pass` | phone | `PassAsk`, header `tade-assertion` | `pass`, `until`, `renew` |
| `POST` `/relay/1/cancel` | phone or Tade | `CancelAsk` | `ok` |
| `POST` `/relay/1/send` | Tade | `SendAsk`, header `tade-signature` | `ok` |
| `GET` `/relay/1/try` | anybody | nothing | `works`, `apple`, `why` |

A good answer is status 200 with `"ok": true`. A no is `{ "ok": false, "code", "kind", "why" }` and, where there is one, `again` (seconds to wait), `now` (the relay's clock) and `reason` (Apple's own word, or what was wrong with a proof).

**Anything that is not the relay's JSON means "later".** Cloudflare answers in its own pages when a daily allowance is used up. `relayAnswer` reads it that way, so a pass is never forgotten because of one.

### Proving the phone

1. Read `DCAppAttestService.shared.isSupported`. Where it is false, stop: see "Where the app cannot be proved".
2. `generateKey`. Keep the identifier in the keychain.
3. Get a challenge. `clientDataHash` is SHA-256 of the challenge's characters, as UTF-8.
4. `attestKey`, and send `challenge`, `keyId` and `attestation`. Apple's `keyId` is plain base64: rewrite it as base64url without padding.
5. Keep the ticket in the keychain. It is good for a year. One challenge serves for as many requests as the phone makes in ten minutes.

Only the app itself can do this. Apple does not offer App Attest to iPhone app extensions.

### Making and renewing a pass

- **Signed by the phone.** `tade-assertion` is `generateAssertion` over SHA-256 of `toSign('pass', body)`, which is the three lines `tade-push/1`, `pass` and the body.
- **`tade`** is the Tade's public identity: Ed25519, SPKI DER.
- **`pairing`** is 16 random bytes the phone makes for each Tade it pairs. It goes in every pass for that Tade and is never told to the Tade. A new pairing gets a new number.
- **`token`** is the push address in lowercase hex, and **`sandbox`** says it is from a build run from Xcode.
- **`kind`** says what the pass is for:

| Kind | The address | Pushes it allows |
|---|---|---|
| `device` | The app's own | `alert`, `badge`, `background` |
| `start` | Push-to-start | `start` |
| `activity` | One running Live Activity | `update`, `end` |

**Renewing is making another.** There is no separate request. From `renew` on, the app asks again when it is opened, with the same `pairing`, and hands the new pass over. It also does so whenever iOS gives it a new address. The old pass keeps working until it runs out, so nothing is lost in between.

### Cancelling

Send any one pass of the pairing. **Every pass of that pairing ends**, renewed and forgotten ones too, and no new one is made with that number. It can be sent again safely.

Holding a pass is enough to cancel it. The phone does it on signing out or unpairing. The Tade does it when it forgets a phone, which covers a phone that is lost or offline. A thief could only silence a phone with it, and the app makes a new pairing when it is opened.

### Sending

- **Signed by the Tade.** `tade-signature` is Ed25519 over `toSign('send', body)`: `tade-push/1`, `send` and the body, on three lines. `signWith` writes it.
- **`id`** is 16 random bytes, never used again. **`at`** is the time of signing in milliseconds.
- **The relay asks Apple once.** Trying again is the Tade's, because only it knows whether the item still waits. A retry is a new request with a new `id` and `at`.

| Push | Carries | On the phone |
|---|---|---|
| `alert` | `sealed`, and `collapse` to replace an earlier one | Shown with sound |
| `badge` | `badge`, 0 to clear it | Only the icon's number changes |
| `background` | `sealed` if wanted | The app refreshes silently |
| `start` | `badge`, `state` | The summary activity appears |
| `update` | `badge`, `state`, `loud` | The activity changes |
| `end` | `badge`, `state` | The activity goes |

**`badge`** is an alert with no words and no sound. A silent push may not change the number, and iOS may drop one, so `background` carries none.

**`sealed`** is the words and everything beside them (title, icon number, buttons, where a tap goes), locked with a key the phone made for this Tade at pairing. The app's notification extension opens it. Where it cannot, such as before the first unlock after a restart, the phone shows "Something in Tade needs you". How it is locked is between the app and Tade, and is not part of this contract. `collapse` must be a hash, never a name.

**`state`** has counts, a mark, a moment and the revision that Stop is held to. It has no field for a sentence or a name, and the shape refuses one.

### Blocking a Tade

Only the relay's owner can, by hand (README.md). A blocked Tade gets `blocked` for every push and every new pass. It keeps its passes, because blocking can be undone.

## Every refusal

`kind` is all a Tade must understand, and it means what `PushAnswer` means today:

- **`gone`**: forget that pass.
- **`later`**: keep it, and try again after `again` seconds while the item still waits.
- **`refused`**: keep it, and do not send this again as it is.

A newer relay may have a code an older Tade does not know. Its `kind` and `why` are still enough.

| Code | Status | Kind | Words | What to do |
|---|---|---|---|---|
| `shape` | 400 | `refused` | The relay could not read that request. | A bug, or a field this relay does not know |
| `size` | 413 | `refused` | That request is too large for the relay. | A bug |
| `path` | 404 | `refused` | The relay has nothing at that address, or not in this version. | Wrong version or method |
| `challenge` | 401 | `refused` | That challenge has run out. Ask for a new one. | App: ask for a challenge and try again |
| `app` | 403 | `refused` | Apple does not confirm that this is the Tade app. | App: say notifications are not available here |
| `ticket` | 401 | `refused` | This phone has to prove again that it runs the Tade app. | App: prove again (`phone`) |
| `phone` | 403 | `refused` | That request was not signed by the phone it names. | App: make a new key and prove again |
| `test` | 403 | `refused` | A build run from Xcode gets passes for Apple’s test system only. | App: ask with `sandbox: true` |
| `pass` | 401 | `gone` | The relay cannot open that pass. Open the app to make a new one. | Tade: forget the pass |
| `expired` | 410 | `gone` | That pass has run out. Open the app to make a new one. | Tade: forget the pass |
| `cancelled` | 410 | `gone` | The phone took that pass back. | Tade: forget the pass |
| `signature` | 403 | `refused` | That pass belongs to another Tade. | Tade: its identity changed, so the phone must make a pass for the new one |
| `blocked` | 403 | `refused` | This Tade may not use the relay. | Tade: stop, and say so in Settings |
| `kind` | 400 | `refused` | That pass is for another kind of push. | A bug |
| `clock` | 401 | `refused` | This machine’s clock is more than five minutes off. | Tade: sign again with `now` from the answer |
| `replayed` | 409 | `refused` | The relay already had that request. | Nothing: the first one counted |
| `ceiling` | 429 | `later` | This Tade sent this phone too many pushes. | Tade: wait |
| `day` | 503 | `later` | The relay has sent all it may today. It goes on at midnight UTC. | Tade: wait |
| `soon` | 429 | `later` | The relay asked Apple less than a minute ago. | Wait |
| `off` | 503 | `later` | The relay is switched off. | Tade: wait, and say so in Settings |
| `unready` | 503 | `later` | The relay is not set up yet. | Tade: wait, and say so in Settings |
| `trouble` | 503 | `later` | The relay had trouble of its own. | Tade: wait |
| `gone` | 410 | `gone` | Apple says the app is no longer at that address. | Tade: forget the pass |
| `apple-busy` | 503 | `later` | Apple is busy. | Tade: wait |
| `apple-slow` | 504 | `later` | Apple did not answer in time. | Tade: wait. Apple may have taken it, so the same `collapse` keeps it from showing twice |
| `apple-away` | 502 | `later` | The relay could not reach Apple. | Tade: wait |
| `apple-key` | 502 | `later` | Apple did not accept the relay’s key. | Amir: README.md, "What the answer means" |
| `apple-refused` | 502 | `refused` | Apple refused that push. | Tade: drop this push and keep the pass |

Apple's `BadDeviceToken` is `apple-refused`, not `gone`. Apple also says it of a good address sent to the wrong one of its two systems, and forgetting a good phone is worse than one wasted push. `apns-out.ts` decides it the same way.

## Sizes and times

| Name | Value | What it is |
|---|---|---|
| `RELAY_BODY_MOST` | 16,384 | Bytes in a request. Apple's sample proof is 7,876 characters |
| `SEALED_MOST` | 3,600 | Characters of locked words. Apple allows 4,096 bytes in all |
| `CHALLENGE_MS` | 600,000 | Ten minutes to answer a challenge |
| `PASS_MS` | 31,536,000,000 | A year: a ticket, a `device` pass, a `start` pass |
| `ACTIVITY_PASS_MS` | 43,200,000 | Twelve hours, the longest a Live Activity stays |
| `RENEW_AFTER_MS` | 2,592,000,000 | Thirty days, then the app renews when opened |
| `SEND_WINDOW_MS` | 300,000 | Five minutes a clock may be off, either way |
| `PAIRING_DAY_MOST` | 2,000 | Pushes of one pairing in a day (UTC) |
| `PAIRING_WINDOW_MOST` | 300 | Pushes of one pairing in five minutes |
| `APPLE_WAIT_MS` | 8,000 | How long the relay waits for Apple. A Tade waits ten seconds |

The daily stop for everybody together is a setting of the relay (`SENDS_A_DAY` in `wrangler.jsonc`, 200,000). Passes made count towards it. Cancelling is never stopped.

## Where the app cannot be proved

| Where | What happens |
|---|---|
| iPhone or iPad, from TestFlight or the App Store | Proved by Apple's real system. Passes for real addresses |
| A build run from Xcode | Proved by Apple's test system by default. Passes for `sandbox: true` only, otherwise `test` |
| A simulator | No pass wherever `isSupported` is false. The app says notifications are not available here |
| The Mac app, and the iPhone app on a Mac | No pass. Apple answers `isSupported` false on every Mac |
| An app built under another Apple team | No pass: `app`. Its makers set a key of their own in Tade |

**There is no way around it, on purpose.** A second door for devices that cannot prove themselves would be the one every fake app used. The Mac loses nothing today: it posts its own notifications while it is open, and it has no push permission.

A build run from Xcode gets test addresses only because anybody in the team can run a changed one. It can reach phones that run such a build, and no other.

## What was decided, and why

- **Passes are carried, not stored.** A pass is its own record, locked with AES-256-GCM under a secret only the relay has. So the relay keeps no list of phones, and there is none to leak.
- **The phone's key is carried too, in the ticket.** Apple's steps store it on the server. Locking it and handing it back keeps the same guarantee, because nobody can change it.
- **The assertion counter is checked to be above 0, and not remembered.** Apple's steps compare it with the last one, to catch a repeated request. Repeating a pass request here only makes another pass for the same phone, Tade and pairing, within ten minutes. That is worth less than a stored row for each phone.
- **A pass names a Tade by its public key**, not by a shared secret, so the relay never holds anything a Tade signs with.
- **One Durable Object decides every push.** A daily stop has to be counted in one place, and Apple refuses a key that renews its token more than every 20 minutes. Cloudflare's rate-limit binding counts separately in each location and says it is approximate, so it cannot hold the stop.
- **Live Activities carry no words.** They do not pass through the notification extension, so the relay would read whatever they said.
- **A new request shape is a new path.** The relay refuses a field it does not know, so a field is added to the relay first and used by Tade after it is deployed.

## What is kept, and what is seen

**Kept**, all of it in one small database:

| What | As | For |
|---|---|---|
| Cancelled pairings | A hash | A year |
| Blocked Tades | A hash of the public identity | Until unblocked |
| Today's count and last request numbers of a pairing | A hash, a count, random numbers | Deleted within about two days of the last push |
| Tades that hit the ceiling | A hash and the day | 7 days |
| Totals by kind of push | Counts, no names | 90 days |
| Apple's token | As it is | 40 minutes, then replaced |

Old rows go with the first request of a new day. Cloudflare can restore such a database to any point in the last 30 days, so a deleted row can be brought back for that long.

**Seen while sending and not kept:** the phone's address, which Tade it is, the sender's internet address, the time, the size, the icon's number on a `badge` push, and a Live Activity's counts and state. Logs are off. Cloudflare's own records of connections are Cloudflare's.

## What it does not protect against

- **A phone whose owner has broken into it** may be able to make the real app ask for a pass with somebody else's push address, if they know that address. The relay cannot tell.
- **A Tade whose secret is stolen together with its passes** can be imitated until the phone cancels.
- **A flood of bad requests** is refused before it reaches the database, and each one is still a request Cloudflare counts. README.md has the filter that goes in front.
