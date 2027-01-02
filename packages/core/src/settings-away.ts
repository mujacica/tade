import {
  ACTING_IS_NOT_YOU,
  ACTING_IS_NOT_YOU_SHORT,
  APNS_KEY_IS_THE_TEAMS,
  AWAY_IS_WHILE_OPEN,
  alwaysOpenHere,
  DEVICES_SEEN_BY_AGENTS,
  INSTALLED_IS_NOT_REVOCABLE,
  LAN_CANNOT_PAIR,
  LAN_IS_PLAINTEXT,
  LAST_VIEW_IS_A_COPY,
  LAST_VIEW_IS_A_COPY_SHORT,
  NETWORK_CA_IS_HERE,
  NETWORK_CA_IS_HERE_SHORT,
  OFFLINE_NEEDS_HTTPS,
  OFFLINE_NEEDS_HTTPS_SHORT,
  PASSKEY_BEFORE_ACTING,
  PASSKEY_BEFORE_ACTING_SHORT,
  PASSKEY_FLOOR_HOURS,
  PUBLIC_IS_THE_INTERNET,
  PUBLIC_IS_THE_INTERNET_SHORT,
  PUSH_GOES_THROUGH_A_STRANGER,
  PUSH_GOES_THROUGH_A_STRANGER_SHORT,
  PUSH_IS_WHILE_OPEN,
  PUSH_KEY_IS_GENERATED,
  PUSH_NEEDS_A_GESTURE,
  PUSH_NEEDS_A_GESTURE_SHORT,
  PUSH_SAYS_NOTHING,
  PUSH_SAYS_NOTHING_SHORT,
  passkeyHoursOf,
  THIS_MAC_IS_LOOPBACK,
  THIS_MAC_IS_LOOPBACK_SHORT,
  UNSENT_IS_KEPT,
} from './away.ts'
import type { Config } from './config.ts'
import { TALKING_IS_NOT_YOU, TALKING_IS_NOT_YOU_SHORT } from './origin.ts'
import { KEYS_AND_AGENTS, SEEN_BY_AGENTS } from './secrets.ts'
import type { SettingGroup } from './settings.ts'

/** The heading the capability rows are drawn under: what a paired device may do. */
export const DEVICE_MAY = 'A paired device may'

// The away view's sixteen controls, as a person changes them.
//
// Its own half of `settingsOf`, split off for the reason the projects half
// was: that file reached the size a file is allowed to be. It is a seam rather
// than a cut — these are exactly the keys under `reach.ts`'s `surfaces.web`
// subtree, each taking the person's own words with the away view's sentence, and
// exactly the ones whose `means` carries a
// sentence the domain says once (`away.ts`) so that no control can say the
// comfortable half of it.
//
// **The page is names and values.** A row's title is what it is — the
// capability rows are short verbs under one heading (`DEVICE_MAY`) rather than
// eight sentences that each began *Let a paired device* and were cut off — and
// what one does is `short`, drawn only under the row you are on. `means` keeps
// the whole of it, every domain sentence included, because it is still what
// search, `tade config` and `tade_settings` read.
//
// **All sixteen are `live: true`.** `this_mac` too: it brings up the loopback
// listener alone, or closes it, as `enabled` does. `enabled` brings the listener up or
// closes it at once (`Away.follow`). The ones the listener is built from — who
// can reach it, the port, the names, the passkey's hours, every capability — waited
// for a restart, because the route table and the epoch a connected phone holds
// are made when the listener comes up; a change to any of them while it is on
// now closes it and brings it up again (`web-follow.ts`), so a page open on a
// phone comes back with a snapshot, as it would after opening Tade again. A
// listener left as it was under a config that had moved on was the panel
// drawing the config's bind and minting a code for an address nothing
// listened on. **The push ones and the key** are read on the window's own beat
// out of the config it holds, so there was never anything for them to wait
// behind.

export function awayGroup(config: Config, keptBy: string | null = null): SettingGroup {
  const web = config.surfaces.web
  // Said after each "while this window is open", where that window always is (`keptByService`).
  const always = keptBy === null ? '' : ` ${alwaysOpenHere(keptBy)}`
  return {
    id: 'away',
    title: 'Away view',
    about: `One page, served from this machine, to a device you pair by scanning the code this page shows once it is on, or by opening its link. It shows what is working, what is queued, what is stopped and what it cost, and every device you pair is yours: it can do from there what you can here. ${AWAY_IS_WHILE_OPEN}${always} Off by default and everything under it on, so turning it on is the one click — and ${DEVICES_SEEN_BY_AGENTS}, which is why the device list shows every device there is.`,
    keywords: [
      'away',
      'web',
      'phone',
      'mobile',
      'browser',
      'remote',
      'page',
      'server',
      'listen',
      'port',
      'pair',
      'pairing',
      'qr',
      'code',
      'link',
      'url',
      'device',
      'devices',
      'lan',
      'tailscale',
      'proxy',
      'https',
      'act',
      'acting',
      'ask',
      'talk',
    ],
    settings: [
      {
        path: 'surfaces.web.enabled',
        title: 'Serve the away view',
        means:
          'on: listening now, while the window is open, with the code and link to pair a device shown here; off: nothing is listening at all',
        short: 'on: listening while this window is open, with the code to pair shown here',
        value: String(web.enabled),
        fallback: 'false',
        type: { kind: 'flag' },
        // `true` both ways (`Away.follow`): off to on has no listener to tear
        // down, and on to off is the direction owed at once.
        live: true,
      },
      {
        path: 'surfaces.web.this_mac',
        // Beside `enabled` because it is the one other thing that brings a
        // listener up, and a second row rather than a third value of it: the
        // Mac app on the Mac you sit at must never be what serves Away to the
        // wifi. Approving its code in this window turns it on.
        title: 'Mac app on this Mac',
        means: `on: the loopback listener alone, even with the away view off, so Tade’s Mac app on this machine can pair and stay paired; approving its code in this window turns this on. ${THIS_MAC_IS_LOOPBACK}; off: nothing listens for it unless the away view is on`,
        short: THIS_MAC_IS_LOOPBACK_SHORT,
        value: String(web.this_mac),
        fallback: 'false',
        type: { kind: 'flag' },
        live: true,
        keywords: ['mac', 'macos', 'desktop', 'app', 'menu bar', 'notification', 'loopback'],
      },
      {
        path: 'surfaces.web.bind',
        // Deliberately a *second* decision from `enabled`, which is why it is
        // a second row rather than a third option on the first one: "on" and
        // "on the network" being one control is how a laptop in a café ends
        // up serving its control room to the café.
        title: 'Who can reach it',
        means: `loopback: this machine alone, which is what a tunnel or tailscale serve connects to; lan: every interface, in the clear. ${LAN_IS_PLAINTEXT} On lan, ${LAN_CANNOT_PAIR}.`,
        short:
          'loopback: this machine, and a tunnel to it; lan: your network in plain http, which pairs nothing',
        value: web.bind,
        fallback: 'loopback',
        type: { kind: 'choice', options: ['loopback', 'lan'] },
        live: true,
        keywords: ['network', 'wifi', 'plaintext', 'interface', 'expose'],
      },
      {
        path: 'surfaces.web.network',
        // The home network over https, beside the loopback listener rather
        // than a third `bind`: on by default (16 Dec), so a phone on the same
        // wifi reaches it with nothing turned on, and one press to turn off.
        title: 'On your home network',
        means: `on: also listens on every interface over https, on the port after this one, at this machine’s .local name, with a certificate from a certificate authority this machine made — a phone installs it once, from the link under the pairing code — used only where Tailscale does not serve this machine’s tailnet name, which needs nothing installed; off: this machine alone. ${NETWORK_CA_IS_HERE}`,
        short: NETWORK_CA_IS_HERE_SHORT,
        value: String(web.network),
        fallback: 'true',
        type: { kind: 'flag' },
        live: true,
        keywords: [
          'network',
          'wifi',
          'home',
          'lan',
          'https',
          'certificate',
          'local',
          'bonjour',
          'phone',
        ],
      },
      {
        path: 'surfaces.web.port',
        title: 'Port',
        means:
          'the port it listens on, and the one the pairing code carries. Already in use is said and nothing listens — never a quiet bind somewhere else',
        short: 'what it listens on and the code carries; one in use is said, never swapped',
        value: String(web.port),
        fallback: '7654',
        type: { kind: 'number' },
        live: true,
      },
      {
        path: 'surfaces.web.trusted_hosts',
        title: 'Trusted hostnames',
        means:
          'names beyond this machine’s own addresses that may reach it — a tailnet name, a tunnel. This is also the only way an https origin off this machine is trusted, because no forwarded header is ever read: a proxy is trusted by being named here, never by what it writes in a header',
        short: 'a tailnet or tunnel name: the only way an https origin off this machine is trusted',
        value: web.trusted_hosts.join(' '),
        fallback: 'none',
        type: { kind: 'text', placeholder: 'studio.yak-bebop.ts.net', list: true },
        live: true,
        keywords: ['tailscale', 'tailnet', 'tunnel', 'cloudflare', 'reverse proxy', 'origin'],
      },
      {
        path: 'surfaces.web.public',
        // A third decision about who can reach it, and the widest: a second
        // socket for Caddy, which is the internet. Its own row rather than a
        // third `bind`, because the loopback listener stays as it was.
        title: 'Public name',
        means: `the name this machine answers the internet by, through Caddy on this box: a second listener on a socket only Caddy can open, and the name a pairing code carries. Trusted on its own, so it is not written into the trusted hostnames, and changing it takes back a copy Tade wrote there before; those are for a Caddy in front of the loopback listener with no public socket. The records it needs are drawn under it, as \`tade host domain\` prints them; \`tade host caddy\` prints the site block and the line that makes its directory. Never tade.sh or a name under it. ${PUBLIC_IS_THE_INTERNET}`,
        short: `${PUBLIC_IS_THE_INTERNET_SHORT}; \`tade host caddy\` sets Caddy up`,
        value: web.public,
        fallback: 'none',
        type: { kind: 'text', placeholder: 'tade.example.com' },
        live: true,
        keywords: ['caddy', 'domain', 'internet', 'vps', 'certificate', 'reverse proxy', 'dns'],
      },
      {
        path: 'surfaces.web.passkey_hours',
        // Beside the public name because it is about nothing else: only that
        // listener asks. A number of hours rather than a switch, because the
        // person's decision was *how long* — and never no time at all
        // (`PASSKEY_FLOOR_HOURS`), so the arrows stop at one and nought is
        // refused typed. Shown as it is read, so a nought in the file shows as
        // the hour it means.
        title: 'Passkey before acting',
        means: `how many hours a passkey login lasts off this machine. ${PASSKEY_BEFORE_ACTING}`,
        short: PASSKEY_BEFORE_ACTING_SHORT,
        value: String(passkeyHoursOf(web.passkey_hours)),
        fallback: '12',
        type: { kind: 'number', unit: 'hours', from: PASSKEY_FLOOR_HOURS },
        live: true,
        keywords: ['passkey', 'webauthn', 'face id', 'touch id', 'step up', 'second factor', '2fa'],
      },
      {
        path: 'surfaces.web.push_key',
        // The key, shown as itself like every other key Tade keeps, and the
        // only one that is **generated** rather than pasted — which is why its
        // own sentence is here as well as `KEYS_AND_AGENTS`. Clearing it is
        // the revocation lever, and the row says so, because a field nobody
        // can see the point of is a field somebody pastes something into.
        title: 'Notification signing key',
        short: `${SEEN_BY_AGENTS}; generated here, and clearing it revokes every subscription`,
        means: `${PUSH_KEY_IS_GENERATED} ${KEYS_AND_AGENTS}`,
        value: web.push_key,
        fallback: 'generated when it is first needed',
        type: { kind: 'text', placeholder: 'generated — clear this to mint a new one' },
        live: true,
        keywords: ['vapid', 'key', 'secret', 'sign', 'signing', 'revoke', 'rotate'],
      },
      {
        path: 'surfaces.web.apns_key',
        // The developer team's `.p8`, shown as itself like every key Tade
        // keeps, and pasted rather than generated: it belongs to whoever signs
        // the app. `$TADE_APNS_KEY` wins over it (`findSecret`).
        title: 'APNs signing key',
        short: `${SEEN_BY_AGENTS}; the app team’s .p8, or $TADE_APNS_KEY`,
        means: `${APNS_KEY_IS_THE_TEAMS} ${KEYS_AND_AGENTS}`,
        value: web.apns_key,
        fallback: 'not set — nothing is sent to the app',
        type: { kind: 'text', placeholder: 'paste the .p8 — or export TADE_APNS_KEY' },
        live: true,
        keywords: ['apns', 'apple', 'ios', 'iphone', 'ipad', 'p8', 'native', 'app', 'key'],
      },
      {
        path: 'surfaces.web.apns_key_id',
        title: 'APNs key id',
        short: 'the .p8’s ten-character key id',
        means: `the ten-character id Apple shows beside the .p8. ${APNS_KEY_IS_THE_TEAMS}`,
        value: web.apns_key_id,
        fallback: 'not set',
        type: { kind: 'text', placeholder: 'ABCDE12345' },
        live: true,
        keywords: ['apns', 'apple', 'kid', 'key id', 'ios'],
      },
      {
        path: 'surfaces.web.apns_team_id',
        title: 'APNs team id',
        short: 'the developer team’s ten-character id',
        means: `the developer team’s ten-character id. ${APNS_KEY_IS_THE_TEAMS}`,
        value: web.apns_team_id,
        fallback: 'not set',
        type: { kind: 'text', placeholder: 'ABCDE12345' },
        live: true,
        keywords: ['apns', 'apple', 'team', 'developer', 'ios'],
      },
      {
        path: 'surfaces.web.apns_topic',
        title: 'APNs app bundle id',
        short: 'the native app’s bundle id, which every notification names',
        means: `the native app’s bundle id, which every notification names as its topic. ${APNS_KEY_IS_THE_TEAMS}`,
        value: web.apns_topic,
        fallback: 'not set',
        type: { kind: 'text', placeholder: 'sh.tade.mobile' },
        live: true,
        keywords: ['apns', 'apple', 'bundle', 'topic', 'ios'],
      },
      {
        path: 'surfaces.web.acting',
        // A **third** decision, and a row of its own for the same reason
        // `bind` is one: reading from the sofa and changing work from anywhere
        // are different things to want, and a control that granted both at
        // once would be a yes to a question nobody was asked. Still not
        // enough on its own — the request needs this machine or an https host
        // you named — which is why the sentence says what acting can never reach
        // rather than leaving it to be inferred.
        title: 'Act',
        section: DEVICE_MAY,
        short: `answer, steer and queue; ${ACTING_IS_NOT_YOU_SHORT}`,
        means: `on: a paired device can answer an approval, tell an agent something, put work in a queue and change what is queued, mark work finished, run its agents and close a project; off: there is no route to do any of it. ${ACTING_IS_NOT_YOU}`,
        value: String(web.acting),
        fallback: 'true',
        type: { kind: 'flag' },
        // `true`: the route table is built with the listener, and a change
        // builds the listener again (`web-follow.ts`). Off is also read at
        // every act, so the direction that takes authority away holds even
        // while that is under way.
        live: true,
        keywords: ['act', 'acting', 'approve', 'steer', 'park', 'change', 'answer', 'verb'],
      },
      {
        path: 'surfaces.web.orchestrator',
        // A **fourth** decision, and the one that must never share a switch
        // with Acting. Acting's verbs each name a target and the state they
        // expect; this hands free text to a model that holds tools, which is
        // the difference between answering a question and being able to ask
        // for anything.
        title: 'Talk to Tade',
        section: DEVICE_MAY,
        short: `send it a message; ${TALKING_IS_NOT_YOU_SHORT}`,
        means: `on: a paired device can send a message into the same conversation you type into, and is answered in words; off: there is no route to send one. ${TALKING_IS_NOT_YOU}`,
        value: String(web.orchestrator),
        fallback: 'true',
        type: { kind: 'flag' },
        // `true` the way `acting` is: the listener is built again, and off is
        // read at every turn as well.
        live: true,
        keywords: ['ask', 'talk', 'chat', 'message', 'orchestrator', 'conversation', 'prompt'],
      },
      {
        path: 'surfaces.web.install',
        saidAs: ['install the page', 'install the away', 'phone install', 'pwa'],
        saidTogether: [
          ['phone', 'install'],
          ['device', 'install'],
        ],
        // A **sixth** decision, and the first one whose effect is on somebody
        // else's hardware. The row says what is put there — the page, and
        // nothing of the work — and then the two things a person cannot find
        // out by trying it: that a browser refuses all of it off a secure
        // origin, and that turning it off again is something a device has to
        // be *told*, which happens when it next reaches this machine.
        title: 'Install the page',
        section: DEVICE_MAY,
        short: `on a home screen, never your work; ${OFFLINE_NEEDS_HTTPS_SHORT}`,
        means: `on: a paired device can add this to a home screen and open it with nothing to ask, showing the page and never your work; off: a device that installed it is served a worker that removes it again. ${OFFLINE_NEEDS_HTTPS} ${INSTALLED_IS_NOT_REVOCABLE}`,
        value: String(web.install),
        fallback: 'true',
        type: { kind: 'flag' },
        // `true`: what `/sw.js` answers with is built when the listener comes
        // up, and a change builds it again. The *device* still waits until it
        // next reaches this machine, which is said in the sentence rather than
        // implied.
        live: true,
        keywords: [
          'install',
          'pwa',
          'offline',
          'home screen',
          'icon',
          'manifest',
          'service worker',
          'cache',
          'standalone',
        ],
      },
      {
        path: 'surfaces.web.offline',
        saidAs: ['keep its last view', 'work offline', 'offline view'],
        saidTogether: [
          ['phone', 'offline'],
          ['device', 'offline'],
        ],
        // A **seventh** decision, under the sixth rather than beside it: this
        // is for the cold open and there is no cold open without a shell to
        // open. The sentence is a *list* of what is kept, because minimal and
        // redacted are the words a comfortable version of it would keep while
        // dropping what was actually on the disk.
        title: 'Keep its last view',
        section: DEVICE_MAY,
        short: `opens offline on ${LAST_VIEW_IS_A_COPY_SHORT}`,
        means: `on: an installed device keeps a few counts and the moment they were true, so opening it with nothing to ask says what it last knew; off: it opens with nothing. ${LAST_VIEW_IS_A_COPY} ${UNSENT_IS_KEPT}`,
        value: String(web.offline),
        fallback: 'true',
        type: { kind: 'flag' },
        // `true`, by the listener being built again. Turning it off clears
        // what is on a device the next time that device reaches this machine,
        // which is the same *told, not assumed* rule the row above has.
        live: true,
        keywords: ['offline', 'cache', 'last seen', 'counts', 'stale', 'train', 'aeroplane'],
      },
      {
        path: 'surfaces.web.push',
        // An **eighth** decision, under the sixth: a notification is delivered
        // to a service worker, and there is no worker without the shell that
        // registers one. The row says the two things a person cannot find out
        // by trying it — that this is only half the switch, and that a closed
        // laptop sends nothing — and says them before the switch rather than
        // after it.
        title: 'Get notifications',
        section: DEVICE_MAY,
        short: `${PUSH_GOES_THROUGH_A_STRANGER_SHORT}; ${PUSH_NEEDS_A_GESTURE_SHORT}`,
        means: `on: a device that installed this and allowed notifications is sent one when work wants you, gets stuck, goes red or finishes — ${PUSH_SAYS_NOTHING_SHORT}; off: nothing is sent. ${PUSH_NEEDS_A_GESTURE} ${PUSH_GOES_THROUGH_A_STRANGER} ${PUSH_IS_WHILE_OPEN}${always}`,
        value: String(web.push),
        fallback: 'true',
        type: { kind: 'flag' },
        // `true`, and honestly: a notification is decided on the window's own
        // beat out of the config it holds, so there is no start-up table for
        // either direction to wait behind.
        live: true,
        keywords: [
          'push',
          'notification',
          'notifications',
          'alert',
          'alerts',
          'notify',
          'badge',
          'lock screen',
          'vapid',
          'web push',
          'apns',
          'fcm',
        ],
      },
      {
        path: 'surfaces.web.push_details',
        // A **ninth** decision, under the eighth, and a row of its own rather
        // than a clause on it: *send me notifications* and *put the name of my
        // work on a lock screen* are different things to want, and a control
        // that granted both at once would be a yes to a question nobody was
        // asked. The sentence is the list of what is sent, because *generic*
        // is the word a comfortable version of it would keep.
        title: 'Get work names in them',
        section: DEVICE_MAY,
        short: 'the name of the work on a lock screen, never more than that device may read',
        means: `on: a notification carries the name of the piece of work it is about; off: ${PUSH_SAYS_NOTHING_SHORT}. ${PUSH_SAYS_NOTHING} It can never say more than that device was granted to read.`,
        value: String(web.push_details),
        fallback: 'true',
        type: { kind: 'flag' },
        live: true,
        keywords: ['details', 'payload', 'title', 'generic', 'redacted', 'privacy', 'lock screen'],
      },
      {
        path: 'surfaces.web.attention.quiet',
        title: 'Quiet hours',
        section: DEVICE_MAY,
        means: 'when no notification is sent, however urgent; it waits for the morning',
        value: web.attention.quiet ?? '',
        fallback: '22:00-08:00',
        type: { kind: 'hours' },
        live: true,
        keywords: ['quiet', 'night', 'do not disturb', 'sleep'],
      },
      {
        path: 'surfaces.web.attention.budget',
        saidAs: ['notifications an hour', 'interruptions an hour', 'interruption budget'],
        title: 'Notifications',
        section: DEVICE_MAY,
        means:
          'no hourly limit by default; when set, notifications an hour at most, and beyond it they wait and come back as one',
        short: 'no hourly limit by default; past one you set, they wait and come back as one',
        value: web.attention.budget === undefined ? '' : String(web.attention.budget),
        fallback: 'no limit',
        type: { kind: 'number', unit: 'an hour, at most' },
        live: true,
      },
    ],
  }
}
