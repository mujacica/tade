import { z } from 'zod'
import { refusedName, TADE_SH_IS_THE_INSTALLER } from './domain.ts'
import { publicName } from './public-listener.ts'

// The sentences about the away view that have to be said where somebody is
// deciding, and that may never get more comfortable.
//
// **Why they live in the domain and not in `@tade/web`.** Three of them belong
// on a *control*: the one that turns a LAN bind on, and the one that lists the
// devices that have been let in. A control's words are a `Setting`'s `means`
// (`settings.ts`), and `@tade/core` cannot import `@tade/web` — the arrow goes
// the other way and a test holds it. So the choice was a second spelling of
// each sentence beside the control, or one spelling here with `@tade/web`
// re-exporting it. A second spelling is the exact failure these sentences
// exist to prevent: somebody edits the one on the page, the comfortable half
// survives, and the honest half is still true in a file nobody reads.
//
// This is `KEYS_AND_AGENTS`'s treatment (`secrets.ts`) applied to the same
// kind of claim, and said the same way round: **the fact, then the way out, in
// one breath.** A warning with nothing to do about it is one people learn to
// scroll past.
//
// `packages/web/test/separation.test.ts` holds each of them to its words.

/**
 * What is true of a `lan` bind, said on the control that turns one on.
 *
 * It does not say "use HTTPS for security"; it says what anybody on the wifi
 * can read, because the person deciding has to be able to picture it. And the
 * way out is in the same breath.
 */
export const LAN_IS_PLAINTEXT =
  'On your network this is plain HTTP: anybody on the same wifi can read every page it serves ' +
  'and the session cookie with it. `tailscale serve localhost:7654` gives a phone HTTPS while ' +
  'Tade keeps listening on this machine alone, which is a smaller surface than this one.'

/** The short clause, for the one line the away panel gives what it is listening as. */
export const LAN_IS_PLAINTEXT_SHORT = 'plain HTTP: anybody on the same wifi can read it'

/**
 * Why a plain `lan` bind pairs nothing, in one line — said on its control, in
 * the panel, and in the journal when a phone tries (`paired.ts`).
 *
 * Under the two doors (16 Dec) a device off this machine logs in with its
 * passkey, and a passkey needs an https name: a phone paired over plain http
 * on the wifi could never log in, so it is not let pair at all. The way out is
 * in the same line.
 */
export const LAN_CANNOT_PAIR =
  'plain http cannot pair: a phone logs in with a passkey, and a passkey needs https — use the home network’s https name instead'

/**
 * What is true of the home network's door (`surfaces.web.network`), said
 * where it is turned on and off.
 *
 * Who can reach it first — anybody on the wifi — then what still stands, then
 * the half a comfortable version would drop: the phone installs a certificate
 * authority, and its key is a file here that an agent here can read. What
 * makes that small is said with it: the authority may name this machine's own
 * `.local` name and nothing else, so it can never stand in for another site.
 * Then the way out.
 */
export const NETWORK_CA_IS_HERE =
  'On your home network the away view listens on every interface, over https, at this ' +
  'machine’s .local name: anybody on the same wifi can load the page and ask to pair, pairing ' +
  'still needs the code this machine shows, and a phone logs in only with its passkey, before ' +
  'which it reads nothing and does nothing. A phone trusts the https once it installs this ' +
  'machine’s certificate authority, from the page the link under the code opens. Its key is a ' +
  'file in Tade’s home, 0600 — which keeps it from other people, and an agent here is not ' +
  'another person — and it can name this machine’s .local name and nothing else, so a phone ' +
  'that installed it trusts no other site because of it. Turning this off stops the listening; ' +
  'removing the profile on the phone stops the trust.'

/** The short clause, for the line under the row and the away panel's status. */
export const NETWORK_CA_IS_HERE_SHORT =
  'anybody on your wifi can load it and ask to pair; a phone installs this machine’s certificate once'

/**
 * Which https a phone gets where Tailscale serves this machine's tailnet name
 * (`@tade/web`'s `tailnet.ts`), said once in Settings › Away: only devices
 * signed in to the tailnet reach it, with Tailscale's own certificate, so they
 * install nothing — and pairing and the passkey still stand.
 */
export const TAILNET_IS_YOURS_SHORT =
  'https through Tailscale: only your tailnet’s devices reach it, and they install nothing'

/**
 * Why a cookie prefix is not the answer to a port, said where somebody would
 * otherwise believe it is.
 *
 * `__Host-` requires `Secure`, `Path=/` and no `Domain`, and gives real
 * guarantees about all three. It gives **nothing** about ports: RFC 6265 §8.5
 * is unchanged by it. So the honest mitigations are named instead, and this
 * sentence exists because "the prefix fixes it" is what a reader of the
 * attribute list would conclude.
 */
export const COOKIES_IGNORE_PORTS =
  'Cookies are not isolated by port, and no cookie prefix changes that: anything else listening ' +
  'on this address can be sent this session cookie, and can overwrite it. What stands against ' +
  'that is the session being bound to the exact host it was paired for, and TLS, which removes ' +
  'the plaintext the other thing would be reading.'

/**
 * What `HttpOnly` does and what it does not, said once because the short
 * version of it is wrong.
 *
 * It stops a script *reading* the cookie. It does not stop injected script
 * calling `fetch` from the page's own origin with the page's own token — so it
 * is not a defence against cross-site scripting, only against the theft of a
 * credential. What is a defence is the page never building markup: no
 * `innerHTML`, no Markdown, a content policy with nothing inline.
 */
export const HTTPONLY_IS_NOT_XSS =
  'HttpOnly keeps a script from reading this session cookie. It does not keep one from using it: ' +
  'script that got onto the page can call Tade with the page’s own credentials. What stands ' +
  'against that is that the page builds no markup at all.'

/**
 * What is true of every paired device, said wherever one is paired or listed.
 *
 * The same treatment `KEYS_AND_AGENTS` gets, for the same reason: the fact,
 * then the way out, in one breath. Nothing in the file can answer it, so it is
 * said instead.
 */
export const DEVICES_AND_AGENTS =
  'Paired devices and the digests of their credentials live in `web-devices.jsonl`, `0600` — ' +
  'which keeps them from other people, and an agent is not another person. An agent on this ' +
  'machine runs as you with nothing containing it, so it can append a line to that file and pair ' +
  'itself. What stands against that: the device list here shows every device there is, every act ' +
  'one takes is in the journal under its id, and “Disconnect everything” needs no network. It ' +
  'ends every phone and browser; a machine link an older Tade made is in the list too, and is ' +
  'ended on its own with `tade web revoke <device>`.'

/** The short clause, for the one line a control gets. */
export const DEVICES_SEEN_BY_AGENTS = 'an agent on this machine could pair itself'

/**
 * What the away view is, said where somebody is turning it on.
 *
 * The two facts a person needs before the switch and not after it: that it
 * dies with the window, so a bookmark tapped with Tade closed is a connection
 * error and not an empty control room.
 */
export const AWAY_IS_WHILE_OPEN =
  'The away view answers only while this window is open: close Tade and nothing is listening, ' +
  'which is also why closing Tade is harmless.'

/**
 * What a paired device may and may not do, said where acting is turned on.
 *
 * **Every paired device is the person's own** (decided 26 Nov): pairing is a
 * code only this machine shows or a shell here writes, a passkey stands behind
 * anything above reading from a public name, and a revoke ends one at its next
 * request. So the sentence is what the buttons reach and what they never do,
 * and where the rest is reached instead — talking to Tade, or Settings — so
 * the two halves do not read as a contradiction.
 *
 * **The lifecycle half says what closing costs**, because it is the one act
 * here that writes the config: a project's line leaves it, its own settings
 * with it.
 */
export const ACTING_IS_NOT_YOU =
  'Every device you pair is yours and acts as you. On the work here it can answer what an agent ' +
  'is waiting on, tell one something or have it read now what it was told, send it your comments on the lines of its change or the passages of its document, put work in a queue in your own words, hold or release ' +
  'queued work, move it up or down, pause a whole queue, a schedule or a watch, decide about a document, run a project’s ' +
  'own checks, overrule a red one for a reason that is written down, merge a review where the ' +
  'merge setting allows it, write a comment on one as you, approve one or resolve a conversation on it as you, mark work finished, stop an ' +
  'agent, start one — saying nothing to it, where it left off if it ran before — rename it, ' +
  'switch its model, change how hard it thinks, run it as another account or in another harness, let it spend $10 more, remove an agent with its worktree and branch, ' +
  'close every finished agent, stop a command or a helper Tade left running in the background, push a task’s branch — never forced — decide about proposed work, answer a question put to you by one of its options or in your own words, ' +
  'leave an Inbox item for later or bring it back, say which Inbox items you looked at, ' +
  'hand an Inbox item to its orchestrator now, ' +
  'dismiss a failed, stuck or blocked Inbox item, ' +
  'tick an item on the to-do list or take the tick back, ' +
  'put a to-do or a reminder of your own on it, reword one of your own or leave one until a time, ' +
  'start an agent for each thing an agent left, or leave them all, ' +
  'delete a document for a reason that is written down, ' +
  'make a link that opens a document to anybody who has it or take one back, ' +
  'let a link’s readers comment or only read, hand a link to somebody on your Tade Server, ' +
  'and close a project: closing deletes nothing and stops nothing, but the project’s own ' +
  'settings go with it. It can also start a new agent in your own words, open a folder as a project, ' +
  'open or close a chat, start a thread in a channel or pin, mute, follow, move, link or archive one, mark what is new in threads read or keep it unread, ' +
  'make, rename, archive, pin or mute a channel, or say which threads it follows, choose what new threads in a channel run on, start a thread’s own agent or stop it, ' +
  'add, sign out, rename or remove an account, or choose who agents and Tade run as, link an account to a project or unlink it, or change a group, once what it does was read, ' +
  'write or forget a note, make a schedule, run, rename or remove a schedule or a watch, hush a watch’s trouble, ' +
  'choose whether a check runs here or is left to CI, ' +
  'change what queued work is told or waits for, rename the branch of an agent that has a folder of its own, ' +
  'turn an ' +
  'extension or a tool server you have on or off, begin a tool server’s browser sign-in, write down a tool server of your own, off until it is turned on, remove one of your own that is off with the credentials Tade kept for it (the owner’s own device alone), run an extension’s own action, ' +
  'update what Tade runs, reload Tade itself (the owner’s own device alone, never a paired guest), change any setting, edit a file in a project’s tree and save it, and pick up work that came from ' +
  'outside, which approves it. Turning one on happens only after the page has shown all of it. ' +
  'It can open a terminal on this machine, type in it and close it, and type into an agent’s own screen: ' +
  'what is typed there runs as you, as it would here. An approval shows the command it is about, with this machine’s paths ' +
  'shortened — where the task works as ./, your home as ~, any other path cut to its last name ' +
  '— and every key Tade holds taken out. An agent starts on the words you put in a queue, by the ' +
  'queue’s own rule or when you press Start, or at once as a new agent. Apart from what is typed in a terminal, acting can never read a ' +
  'credential or run a command ' +
  'that is not the project’s own checks, an update Tade lists or an extension’s own action; what your device reaches past that, it reaches by talking to Tade, as you ' +
  'would here. Anywhere but this machine itself a device does any of it only once logged in with its passkey, and acting needs an https origin ' +
  'you named in Trusted hostnames, so a device paired over a network in the clear does nothing — and every act is ' +
  'in the journal under the device that took it.'

/** The short clause, for the one line a control gets. */
export const ACTING_IS_NOT_YOU_SHORT = 'every paired device acts as you'

/**
 * What stays an act at this machine, from every device.
 *
 * The line the factory surface is read against, and it is a *list* rather
 * than a promise about care: granting an account decides what an agent runs as,
 * a persona what one is told, and a new extension or tool server what code
 * there is to turn on. None of them has a route, and
 * `packages/web/test/separation.test.ts` reads this list against the route
 * table rather than trusting the sentence. **Turning on what is already here
 * is one a person asked for** (3 Dec), once all of it was shown
 * (`wire/web-plain-whole.ts`).
 *
 * It is said with what a device *can* do in the same breath, because a page
 * that only listed refusals would read as a surface nobody finished.
 */
export const LOCAL_ONLY_ACTS =
  'Publishing a persona, granting an account and writing an extension are acts at ' +
  'this machine and have no route at all. A device can read what has been handed over, ' +
  'follow what the work does, pick up a request from outside, which approves it, write down a ' +
  'tool server of its own, which stays off, and, with all ' +
  'of it shown first, turn on a tool that is here already.'

/** The short clause, for the one line a control gets. */
export const LOCAL_ONLY_SHORT = 'granting and writing extensions stay acts at the machine'

/**
 * What installing this needs of the origin, said where somebody turns it on.
 *
 * The fact first, because it is the one that surprises people: `localhost` is
 * a secure origin and a private address on your own wifi is not. A service
 * worker, Cache Storage and an install all require a *potentially trustworthy*
 * origin — `https`, or this machine's own loopback — so a `lan` bind cannot be
 * installed however many settings are on, and the browser does not explain
 * itself when it refuses.
 *
 * And the way out in the same breath, with the half people get wrong attached
 * to it: a new name is a **new pairing**. A session is bound to the exact host
 * it was minted for, port and all, so a phone paired on `localhost` has no
 * session on the tailnet name and is not meant to — moving a credential
 * between origins is the thing that is never done here.
 */
export const OFFLINE_NEEDS_HTTPS =
  'Installing this, and opening it with nothing to ask, need a secure origin: this machine’s own ' +
  'localhost, or an https name. A plain http address on your network is not one, whatever it is ' +
  'bound to, and the browser refuses without saying why. `tailscale serve localhost:7654`, or a ' +
  'reverse proxy whose name you put in Trusted hostnames, is what gives a phone one — and the ' +
  'device pairs again there, because a session is bound to the exact host it was paired on and ' +
  'nothing is carried across.'

/** The short clause, for the one line a control gets. */
export const OFFLINE_NEEDS_HTTPS_SHORT = 'needs https or this machine itself; a LAN address is not'

/**
 * What Tade cannot promise about a shell on somebody's phone.
 *
 * The same treatment `KEYS_AND_AGENTS` and `DEVICES_AND_AGENTS` get: the fact,
 * then what stands instead, in one breath. The fact is unusual enough to be
 * worth the words — a 404 on the worker's script does **not** remove it. The
 * service worker specification was asked to unregister on 404 and 410 and
 * decided against it in 2017 (w3c/ServiceWorker issue 204), because a bad
 * afternoon at a data centre would otherwise unregister everybody. So the only
 * deactivation that works is one the device is told, and it only lands when
 * that device next reaches this machine.
 *
 * What stands instead is what the shell *is*: markup, styles, script and two
 * icons. There is no projection in it and no route in it, so a phone in a
 * drawer holds a page that can draw nothing until something answers it.
 */
export const INSTALLED_IS_NOT_REVOCABLE =
  'A shell a device has downloaded is on that device. Turning this off serves it an uninstalling ' +
  'worker — which deletes every cache of Tade’s and removes itself the next time that device ' +
  'reaches this machine — because a 404 would not: a worker whose script cannot be fetched is ' +
  'left exactly where it was. A device that never comes back keeps what it had, and what it had ' +
  'is the page and nothing else: no project, no task, no note, no figure, and no way to read one ' +
  'without a session.'

/** The short clause, for the one line a control gets. */
export const INSTALLED_IS_NOT_REVOCABLE_SHORT =
  'a downloaded shell comes off when that device next reaches you, and not before'

/**
 * What a device may keep on its own disk, said where that is turned on.
 *
 * Named rather than described: *minimal* and *redacted* are the words a comfortable version of
 * this sentence would keep while dropping what was actually kept. So the list
 * is the sentence, and `packages/web/test/offline.test.ts` holds the record to
 * it.
 */
export const LAST_VIEW_IS_A_COPY =
  'What a device may keep of the work is counts and the moment they were true — how many are working, how ' +
  'many want you, how many are queued — and no text at all: no title, no intent, no note, no ' +
  'request, no name. It is drawn with its age on it and nothing can be acted on from it. It is ' +
  'still a copy on a phone: signing that device out clears it the next time it reaches this ' +
  'machine, and what was already downloaded cannot be taken back.'

/**
 * The other thing a device keeps, which no setting decides: what was typed to
 * Tade on the Desk and is not sent (`assets/unsent.js`). The person's own yes
 * (2 Dec), to exactly what the first sentence says. Said beside the list above,
 * whose *no text at all* would otherwise read as the whole of it.
 */
export const UNSENT_IS_KEPT =
  'The Desk keeps one more thing on a device, whatever this is set to: what you typed there, ' +
  'to Tade or to an agent, and have not sent, as text anyone who can open that browser can ' +
  'read. Each message goes from it when it is sent or you clear it, and all of it goes when ' +
  'that device is unpaired or its session ends, the next time it reaches this machine. ' +
  'Pictures and files are never kept.'

/** The short clause, for the one line a control gets. */
export const LAST_VIEW_IS_A_COPY_SHORT = 'counts and a timestamp on that device’s disk, no text'

/**
 * What a notification travels through, said where somebody turns push on.
 *
 * The fact first, because it is the one nobody guesses: a phone cannot be
 * woken by this machine. Every notification goes to the browser maker's own
 * push service — Apple's, Google's, Mozilla's — whose address the phone chose
 * and handed over, and that service sees that *something* was sent to that
 * subscription, when, and how big it was.
 *
 * And the way out in the same breath, with the half people get wrong attached
 * to it: what it cannot see is what the notification says. The payload is
 * encrypted to a key pair the browser generated and keeps (RFC 8291), so the
 * service relays bytes it cannot read — and the key Tade signs with (RFC 8292)
 * is generated on this machine, lives in `config.yaml` with every other key,
 * and is never synchronised anywhere.
 */
export const PUSH_GOES_THROUGH_A_STRANGER =
  'A phone cannot be woken by this machine, so every notification goes through the push service ' +
  'its browser chose — Apple’s, Google’s, Mozilla’s — which sees that something was sent to that ' +
  'subscription, when, and how big it was. What it cannot see is what it says: the payload is ' +
  'encrypted to a key that browser generated and keeps, and the key Tade signs with is generated ' +
  'here and goes nowhere else.'

/** The short clause, for the one line a control gets. */
export const PUSH_GOES_THROUGH_A_STRANGER_SHORT =
  'relayed by the phone’s own push service, which cannot read it'

/**
 * What a notification says, named rather than described.
 *
 * Named rather than described, for `LAST_VIEW_IS_A_COPY`'s reason: *minimal*
 * and *generic* are the words a comfortable version of this sentence would keep
 * while dropping what was actually sent. So the list is the sentence, and
 * `packages/web/test/noticed.test.ts` holds the payload to it.
 *
 * The second half is the trade details are, said where somebody turns them on:
 * a notification is **kept** by a push service until the phone takes it and
 * then drawn on a lock screen, which is a different place from a page behind a
 * session.
 */
export const PUSH_SAYS_NOTHING =
  'A notification leads with its status and says how many pieces of work want you in Tade’s own ' +
  'words, never the work itself: no project, no task, no title, no words of yours, nothing an agent wrote and no code. Details add the name of the ' +
  'work — to something a push service keeps until the phone takes it and a lock screen draws ' +
  'without being unlocked — and its address, which names its project and task, to what the ' +
  'push service keeps.'

/** The short clause, for the one line a control gets. */
export const PUSH_SAYS_NOTHING_SHORT =
  'a status and a count or generic subject, with no work named unless details are on'

/**
 * What push cannot do, said where somebody would otherwise assume it.
 *
 * The honest half of "notifications": people expect a notification service to
 * be *a service*, and this one is a window on a laptop. Tade has no daemon
 * (`AWAY_IS_WHILE_OPEN` is the same fact about reading), so a notification is
 * something this window does on its own beat — and a closed window, a shut lid
 * and a machine asleep all send nothing.
 *
 * And it says **nothing is caught up**, because that is the half somebody
 * would otherwise expect for free: a window that comes back does not send what
 * it missed. Six notifications for last night is the behaviour that gets a
 * feature turned off, and what happened is on the page when the phone asks.
 */
export const PUSH_IS_WHILE_OPEN =
  'Notifications are sent by this window on its own beat, so a closed window and a sleeping ' +
  'machine send nothing — Tade has no background service and does not claim one. Nothing is ' +
  'caught up either: a window that comes back says what is true now rather than six things about ' +
  'last night, and what happened is on the page when the phone next asks.'

/** The short clause, for the one line a control gets. */
export const PUSH_IS_WHILE_OPEN_SHORT =
  'only while this window is open and awake, and never caught up'

/**
 * The half `AWAY_IS_WHILE_OPEN` and `PUSH_IS_WHILE_OPEN` leave unsaid on a box
 * whose service manager keeps the window open (`keptByService`). Both stay
 * true word for word — "this window" — and there that window is always open,
 * which is what somebody deciding on that machine needs said plainly:
 * the away view answers and the phone is told through
 * the night, and the quiet hours are what stand between it and three in the
 * morning.
 */
export function alwaysOpenHere(by: string): string {
  return `On this machine that window is always open: ${by} runs it and starts it again if it fails, so the away view answers and notifications go out day and night — the quiet hours are what keep one from waking anybody.`
}

/**
 * Why turning this on sends nothing yet, said where it is turned on.
 *
 * **Two switches, deliberately, and this is the sentence that says so.** This
 * one lets a device *ask*; the other is the browser's own permission prompt on
 * the phone, which nothing here can press and no setting can stand in for.
 * This one is on by default and the phone's never is: two places, two facts.
 *
 * The iOS limit is in it because it is the one that looks like a bug: Safari
 * offers the prompt only to a page that was added to the home screen, and
 * refuses silently otherwise. And the way back is in the same breath, both
 * ways round — the phone's own settings, or signing that device out here.
 */
export const PUSH_NEEDS_A_GESTURE =
  'This lets a paired device ask; it subscribes nothing. Each phone has to allow notifications ' +
  'itself, in its browser’s own prompt — and on iOS that prompt is offered only to a page added ' +
  'to the home screen, which is why nothing happens in Safari’s own tab. Taking the permission ' +
  'back on the phone, or signing that device out here, stops every notification to it.'

/** The short clause, for the one line a control gets. */
export const PUSH_NEEDS_A_GESTURE_SHORT = 'each phone still has to allow them itself'

/**
 * What the key is, said where it is shown.
 *
 * `KEYS_AND_AGENTS` covers what every key in the file is; this is the part
 * that is only true of this one. It is **generated** rather than pasted, there
 * is nowhere to get one from, and the thing somebody would want to do with the
 * field is the thing it is for: clearing it mints a new one, which is how
 * every subscription is revoked at once without asking a push service
 * anything.
 */
/** What is true of the APNs key, said where somebody pastes one. */
export const APNS_KEY_IS_THE_TEAMS =
  'The .p8 signing key from the Apple developer team that builds Tade’s native app, with its key ' +
  'id, team id and the app’s bundle id beside it. Unset, nothing is sent to the app and nothing ' +
  'fails; a browser’s notifications go on as they do.'

export const PUSH_KEY_IS_GENERATED =
  'Generated on this machine the first time a notification is sent, and nowhere else: there is ' +
  'nothing to paste here. Clearing it mints a new one, which makes every subscription a phone ' +
  'holds unusable and is the way to revoke them all at once — every device then has to allow ' +
  'notifications again.'

/**
 * What is true of a public name, said on the control that sets one.
 *
 * It says who can reach the page — anybody — before it says what still stands,
 * because the person deciding has to picture the internet and not a phone. What
 * stands is the code on this machine's screen, and that nothing arriving that
 * way is ever this machine. The way out is in the same breath.
 */
export const PUBLIC_IS_THE_INTERNET =
  'A public name puts this page on the internet, through Caddy: anybody can load it and ask to ' +
  'pair, and pairing still needs the code this machine shows. Whatever arrives that way is ' +
  'public — never this machine, never a session paired on it — and logs in only with its ' +
  'passkey, before which it reads nothing and does nothing. ' +
  'Clearing the name takes it off the internet.'

/** The short clause, for the line the away panel gives what it is listening as. */
export const PUBLIC_IS_THE_INTERNET_SHORT = 'anybody on the internet can load it and ask to pair'

/**
 * What the passkey login stops, and what it does not, said where the hours are
 * set (`surfaces.web.passkey_hours`). Off this machine's own door a session is
 * a passkey login (two doors, decided 16 Dec; `proven` in `@tade/web`).
 *
 * The comfortable version is *only that phone can get in*, and it is wrong
 * twice: a synced passkey is the keychain's, and the login still rides on a
 * session. What it does stop is the one thing a session cookie alone cannot: a
 * copy of it reading or acting. And a device that never made one can do
 * nothing from away until it pairs again — there is no later moment to make
 * one at, because a session could be anybody's.
 */
export const PASSKEY_BEFORE_ACTING =
  'Anywhere but this machine itself, a device logs in with its passkey — a face, a fingerprint ' +
  'or a passcode — and is then this terminal for this many hours; until it does it reads ' +
  'nothing and does nothing, so a session copied off it reads nothing and cannot act. The ' +
  'passkey is made on the device in the minutes after it pairs: one that missed them, or paired ' +
  'before this asked, can do nothing from away until it pairs again. A passkey that syncs is ' +
  'your keychain’s rather than the phone’s, so any device signed into it can log in, and still ' +
  'needs that device’s own session. It is an hour at least, so a session never acts unasked: a ' +
  'nought written into the file reads as one hour.'

/** The short clause, for the line under the row. */
export const PASSKEY_BEFORE_ACTING_SHORT =
  'a copied session reads nothing and cannot act; an hour at least'

/**
 * What `surfaces.web.this_mac` opens, said wherever it is decided (Settings ›
 * Away, `tade web pair --mac`): the loopback alone, and only while a window is
 * open — and the one way in is a code approved here.
 */
export const THIS_MAC_IS_LOOPBACK =
  'Tade’s Mac app on this machine reaches it on 127.0.0.1 alone, while the window is open: never the home network, a tailnet or a public name, even with the away view off, and a device gets in only by a code you approve in this window'

/** The same, short enough for a row. */
export const THIS_MAC_IS_LOOPBACK_SHORT =
  'loopback alone, for the Mac app on this machine; its code is approved in this window'

/**
 * **The fewest hours a passkey's proof lets a device act from the public
 * name**, whoever wrote the number.
 *
 * Nought used to mean never asking, and then any copy of a session acted — and
 * the number is itself a setting a proved device could reach, so one proof was
 * enough to turn the proof off for every copy of that cookie after it. A floor
 * rather than taking the number away from the phone: Amir's phone is meant to
 * reach everything, and an hour asked again is the least a stolen cookie must
 * get past. Written values below it are refused at the write
 * (`settings-away.ts`'s row takes no nought) and, where a hand or an older Tade
 * put one in the file, read as the floor (`passkeyHoursOf`) rather than
 * refusing the file, which would take away everything else written in it.
 */
export const PASSKEY_FLOOR_HOURS = 1

/** The hours a proof lasts, as `passkey_hours` is read: never under the floor. */
export function passkeyHoursOf(written: number): number {
  return Math.max(PASSKEY_FLOOR_HOURS, written)
}

/**
 * The away view's own config block: `surfaces.web`.
 *
 * Here rather than in `config.ts` for the reason the sentences above are here:
 * every one of these keys is a decision about who can reach the control room
 * and what they may do with it, and the words that have to be said about each
 * are three lines away instead of in another file. `config.ts` composes it the
 * way it composes `IntakeSurface`, and `surfaceOf` (`@tade/web`'s
 * `surface.ts`) is still the one reader.
 *
 * **`enabled` is off, and that default is the decision; everything under it
 * is on.** `enabled` is a listener on this machine, and nothing is served
 * without it. The capability keys under it — `acting`, `orchestrator`,
 * `drafts`, `settings`, `install`, `offline`, `push`, `push_details` — default
 * to on, because the person asked for turning the away view on to be one click
 * to a working setup rather than a second page of switches. What that trades is
 * said where it is decided: each key offers a capability to every paired
 * device, because every one is the person's own, and pairing is the one door
 * in. `bind` stays `loopback`: it is a choice of
 * network rather than an on, and `lan` is the clear.
 *
 * Still separate decisions, never one switch, because conflating `enabled` and
 * `bind` is how a laptop in a cafe serves its control room to the cafe,
 * conflating `acting` with either is how reading from the sofa turns into
 * acting from anywhere, and `orchestrator` is a different kind of thing again —
 * bounded verbs against free text. All of them take the person's own words
 * naming them (`surfaces.web` in `reach.ts`'s `ASKED`), with the sentence that
 * says each changes who can reach Tade, or what they can do.
 */
export const WebSurface = z
  .strictObject({
    /** Serve it at all. Nothing listens while this is false — but for `this_mac`'s loopback. */
    enabled: z.boolean().default(false),
    /**
     * Whether Tade's Mac app on this machine may reach it while `enabled` is
     * off: **the loopback listener and nothing else** (THREADS.md §6.3) — no
     * home network, no tailnet, no public name and no trusted hosts, whatever
     * the keys beside it say, so the one thing reachable is this machine's own
     * door, where a device is let in only by a code approved in the window.
     *
     * A decision of its own rather than `enabled`, because pairing the app on
     * the Mac you sit at must never be what serves your control room to the
     * wifi. Approving a `local` device's code in the window turns it on (the
     * person's act at the machine), so turning Away off later leaves the app
     * its door; `tade web pair --mac` turns it on so the app can ask, and
     * `tade web off` turns it off with everything else. `THIS_MAC_IS_LOOPBACK`
     * is what is said where it is decided. With `enabled` on it changes
     * nothing: the listener is the one `enabled` brings up.
     */
    this_mac: z.boolean().default(false),
    /**
     * `loopback` is this machine alone, and is a secure context, so
     * every browser capability works. `lan` is every interface, in the
     * clear, and is a **read-only transport**: a session minted over
     * plain HTTP off this machine can never act, whatever is turned on
     * later (`Device.clear`).
     */
    bind: z.enum(['loopback', 'lan']).default('loopback'),
    /**
     * Whether the away view listens on the home network too, over https — on
     * by default, so a phone on the same wifi reaches it with nothing turned
     * on (Amir, 16 Dec: *"always start available on the network so I can
     * connect from my phone when I am at home"*).
     *
     * **A second listener beside the loopback one, which stays as it was**:
     * every interface, on `port + 1`, at this machine's `<host>.local` name,
     * with a certificate from a certificate authority this machine made and a
     * phone installs once (`@tade/web`'s `certificates.ts`, which says why
     * that and not a tailnet's or a public one). Everything on it is a remote
     * door: pairing needs the code this machine shows, and a device logs in
     * with its passkey every `passkey_hours`. `NETWORK_CA_IS_HERE` is what is
     * said where it is decided. Narrowed under `enabled`, like everything
     * here.
     */
    network: z.boolean().default(true),
    /**
     * Unassigned in IANA's registry, which is the whole of why it is
     * this number. Already in use is a **named warning** and nothing
     * listens — never a quiet bind elsewhere, which is a URL in
     * somebody's hand that goes nowhere.
     */
    port: z.int().min(1).max(65535).default(7654),
    /**
     * Names beyond this machine's own addresses that may reach it: a
     * tailnet, a tunnel. An `https` one of these is also the only
     * origin off this machine a device may ever *act* from, which is
     * what makes a trusted path a prerequisite rather than a nicety.
     */
    trusted_hosts: z.array(z.string().min(1)).default([]),
    /**
     * The name this machine answers the internet by, through Caddy — empty,
     * the default, for none.
     *
     * **A second socket, not a wider first one.** Set, the away view also
     * listens on a Unix socket in `PUBLIC_DIR` that only Caddy's group can
     * open, and everything on it is public whatever it says about itself:
     * never this machine, so never a session paired on it. The loopback
     * listener stays as it was. The name is trusted like a `trusted_hosts`
     * one, because Caddy ends TLS for it. `PUBLIC_IS_THE_INTERNET` is what is
     * said where it is set, and `tade host caddy` prints the rest.
     *
     * A name and never an address: it is what the certificate is for, and a
     * passkey's relying party has to be one. Never `tade.sh` or a name under
     * it (`TADE_SH_IS_THE_INSTALLER`), refused here so every way of setting it
     * gives the same reason.
     */
    public: z
      .string()
      .refine((name) => name === '' || publicName(name), {
        message: 'a host name such as tade.example.com: no scheme, port, path or address',
      })
      .refine((name) => refusedName(name) === null, { message: TADE_SH_IS_THE_INSTALLER })
      .default(''),
    /**
     * How many hours a passkey's proof lets a device act from the public name,
     * an hour at least (`PASSKEY_FLOOR_HOURS`).
     *
     * Only the public listener asks, because it is the one a copied session
     * reaches from anywhere: this machine, an SSH forward and a tailnet name
     * are each already behind something of yours. Only acting asks — reading
     * never does. Twelve hours is the person's decision.
     * `PASSKEY_BEFORE_ACTING` is what is said where it is set; a
     * change builds the listener again, like every key here. **Nought still
     * loads**, because an older Tade wrote it for never asking and a file
     * refused is every other setting in it lost; it reads as the floor
     * (`passkeyHoursOf`), and the row refuses it at the write.
     */
    passkey_hours: z.int().min(0).max(720).default(12),
    /**
     * Whether a paired device may change anything at all.
     *
     * **A third decision.** On by default since turning the away view on was
     * made one click (see above). With this off there is no acting
     * route in the table at all
     * (`routesFor`), so a crafted call is the same `404` as a path nobody
     * built — read-only is enforced by absence rather than by a flag a bug
     * could get past. It is not enough on its own: the request still needs a
     * trusted origin. `ACTING_IS_NOT_YOU` is the sentence that
     * goes with it, and what acting can never reach is in it rather than left
     * to be inferred.
     *
     * Turning it **on** takes effect the next time Tade starts, because the
     * route table is built with the listener. Turning it **off** is read at
     * every act, which is the asymmetry worth having: the direction that
     * takes away authority is immediate.
     */
    acting: z.boolean().default(true),
    /**
     * Whether a paired device may talk to the orchestrator.
     *
     * **A fourth decision, and the one that is categorically different from
     * the other three.** `acting`'s verbs are bounded: each names a target and
     * the state it expects, each is enumerable, and the worst a crafted one
     * can do is the thing it says on it. This hands **free text to a model
     * that holds tools**, which is the difference between answering a question
     * and being able to ask for anything — so it is its own setting, its own
     * event type and its own provenance, and it must never share a switch with
     * `acting` (DESIGN.md Phase 3).
     *
     * What makes it safe is not the sentence Tade prepends to the turn. It is
     * that while a remote turn is in flight the orchestrator's own tools are
     * narrowed to a closed list — `@tade/orchestrator`'s `origin.ts` — and
     * everything unnamed is refused at the two gates the model calls through,
     * so an old `said` line of the person's and an `open`-tier setting are both
     * out of reach however the request is worded. A harness that cannot be
     * narrowed that way serves no remote turn at all and says so, rather than
     * running one unrestricted.
     *
     * Turning it **on** takes effect the next time Tade starts, for the reason
     * `acting` does: the route table is built with the listener. Turning it
     * **off** is read at every turn, so the direction that takes authority
     * away is immediate.
     */
    orchestrator: z.boolean().default(true),
    /**
     * Whether a device may install the shell and open it with nothing
     * to ask.
     *
     * **A decision whose effect outlives the machine saying so.** The
     * ones above are reached at the moment of a request; this one puts files on somebody else's phone. What
     * those files are is the whole of why it is a small decision: the
     * static page — markup, styles, modules, two icons — which carries
     * no projection, is the same bytes for every device, and can draw
     * nothing at all without a session.
     *
     * What it cannot be is quietly undone. A worker's script answering
     * `404` leaves the installed worker exactly where it was
     * (w3c/ServiceWorker issue 204), so turning this off serves an
     * *uninstalling* worker instead, and that lands the next time the
     * device reaches this machine. `INSTALLED_IS_NOT_REVOCABLE` says
     * so where somebody is deciding.
     *
     * It is also the one key a browser can refuse: all of it needs a
     * secure origin, which is this machine's own loopback or an https
     * name and never a plain address on a network
     * (`OFFLINE_NEEDS_HTTPS`).
     */
    install: z.boolean().default(true),
    /**
     * Whether a device may keep a few counts on its own disk.
     *
     * **A seventh decision, narrowed under the sixth**, because what it
     * is for is the cold open and there is no cold open without a shell
     * to open — a key that could be on while nothing could read it is a
     * setting Tade accepts and ignores. What may be kept is counts and
     * a moment and no text whatever, which is `LAST_VIEW_IS_A_COPY`'s
     * list and not a promise about care.
     */
    offline: z.boolean().default(true),
    /**
     * Whether a device that installed the shell may be sent a notification.
     *
     * **An eighth decision, narrowed under the sixth** for the reason the
     * seventh is: a notification is delivered to a *service worker*, and there
     * is no worker without the shell that registers one. A key that could be
     * on while nothing could receive anything is a setting Tade accepts and
     * ignores.
     *
     * **And it is still only half of the switch.** This one lets a device
     * *ask*; the other half is the browser's own permission prompt on the
     * phone, which nothing on this machine can press and no setting can stand
     * in for (`PUSH_NEEDS_A_GESTURE`). This half is on by default; the phone's
     * half never is, because "the laptop is willing" and "this phone agreed"
     * are different facts and conflating them is how a setting turns into a
     * subscription nobody asked for.
     *
     * What it grants is **not** reading: a notification leads with its status and
     * carries no work's name or words (`PUSH_SAYS_NOTHING`), it goes through the
     * phone's own push service (`PUSH_GOES_THROUGH_A_STRANGER`), and it is sent by this window on its
     * own beat or not at all (`PUSH_IS_WHILE_OPEN`).
     *
     * Turning it **off** stops every future send, read at the beat — the
     * direction that takes authority away is immediate, as it is for the three
     * capability keys above.
     */
    push: z.boolean().default(true),
    /**
     * Whether a notification may name the work it is about.
     *
     * **A ninth decision, narrowed under the eighth, and the trade is in
     * `PUSH_SAYS_NOTHING`.** Off, a notification is a status and a count: a phone
     * is told *[Approve] 2 agents* and has to be unlocked to learn which. On — the
     * default, with the rest — it carries the name of the work, which a push
     * service keeps until the phone takes it and a lock screen draws without
     * being unlocked.
     *
     * It is a setting and not a per-device grant because what it decides is
     * what may appear on a lock screen, which is one answer for every phone of
     * yours.
     */
    push_details: z.boolean().default(true),
    /**
     * What a notification may interrupt you for: the two halves that are about
     * the person rather than the phone (`attentionFor('push', …)`). Under
     * `surfaces.voice.attention` until voice went; an old file's are read here
     * (`gone.ts`).
     */
    attention: z
      .strictObject({
        /** Notifications per hour. Beyond it, things wait. Omit for no hourly limit. */
        budget: z.int().nonnegative().optional(),
        /** Local quiet hours, like `22:00-08:00`. Omit for none. */
        quiet: z.string().optional(),
      })
      .prefault({}),
    /**
     * The key notifications are signed with (RFC 8292), as the config holds it.
     *
     * A key like every other key Tade keeps — `config.yaml`, `0600`, readable
     * back, the environment winning over it (`findSecret`) — and two things
     * are true only of this one, which is why `PUSH_KEY_IS_GENERATED` is said
     * where it is shown. It is **generated** on this machine rather than
     * pasted, because there is nobody to get one from. And clearing it is a
     * revocation: a new key makes every subscription a phone holds unusable,
     * which is the only way to take them all back without asking a push
     * service anything.
     *
     * Empty is the default and means *not generated yet*, never an error.
     */
    push_key: z.string().default(''),
    /**
     * The developer team's APNs signing key — the `.p8` Apple hands out once —
     * which is what lets this machine notify Tade's native app.
     *
     * A key like `push_key` (`config.yaml`, `0600`, readable back, the
     * environment winning: `$TADE_APNS_KEY`), and **pasted, never generated**:
     * it belongs to whoever signs the app, not to this machine. Empty is the
     * default and means nothing is sent to a native app — and nothing fails:
     * a browser's notifications go on as they do.
     */
    apns_key: z.string().default(''),
    /** The `.p8`'s key id in the developer account: ten letters and digits. Empty for none. */
    apns_key_id: z
      .string()
      .regex(/^(?:[A-Z0-9]{10})?$/, 'an APNs key id is ten letters and digits')
      .default(''),
    /** The developer team's id: ten letters and digits. Empty for none. */
    apns_team_id: z
      .string()
      .regex(/^(?:[A-Z0-9]{10})?$/, 'an APNs team id is ten letters and digits')
      .default(''),
    /**
     * The app's bundle id, which every notification names (`apns-topic`). A
     * name and only a name, refused at the schema for anything that could
     * end a header line. Empty for none.
     */
    apns_topic: z
      .string()
      .regex(/^(?:[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+)?$/, 'an APNs topic is the app’s bundle id')
      .max(155)
      .default(''),
  })
  .prefault({})

/**
 * Keys under `surfaces.web` that are on and cannot mean what they say.
 *
 * `pushProblems`'s treatment (`project.ts`) and its reason: a setting Tade
 * accepts and ignores is worse than one it does not have, so a file somebody
 * wrote by hand is **told** rather than quietly doing nothing — and told as a
 * warning rather than an issue, because refusing the file would take away
 * everything else they wrote in it and `surfaceOf` already resolves these the
 * safe way.
 *
 * Two keys, and both are narrowed under `install` by `surfaceOf`: a kept view
 * is read by the shell on that phone, and a notification is delivered to the
 * worker that shell registers. Each of them on with nothing to open is the
 * one way somebody turns this on, waits, hears nothing, and has no sentence
 * anywhere to read.
 *
 * Pure, total, and it only ever says things rather than changing them.
 */
export function awayProblems(web: {
  enabled: boolean
  install: boolean
  offline: boolean
  push: boolean
  push_details: boolean
}): string[] {
  const out: string[] = []
  if (!web.enabled) {
    // Nothing is listening, which is the first decision and is said by every
    // surface that draws it. Saying it again per key would be four sentences
    // about one off switch.
    return out
  }
  if (!web.install) {
    if (web.offline) {
      out.push(
        'surfaces.web.offline is on and surfaces.web.install is off, so no device can keep ' +
          'anything: what a kept view is for is opening the installed page with nothing to ask',
      )
    }
    if (web.push) {
      out.push(
        'surfaces.web.push is on and surfaces.web.install is off, so nothing is sent: a ' +
          'notification is delivered to the worker the installed page registers',
      )
    }
  }
  if (web.push_details && !web.push) {
    out.push(
      'surfaces.web.push_details is on and surfaces.web.push is off, so no notification is ' +
        'sent for it to say anything in',
    )
  }
  return out
}
