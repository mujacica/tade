import {
  DEVICES_SEEN_BY_AGENTS,
  LAN_IS_PLAINTEXT_SHORT,
  NETWORK_CA_IS_HERE_SHORT,
  PUBLIC_IS_THE_INTERNET_SHORT,
  TAILNET_IS_YOURS_SHORT,
} from '@tade/core'
import { blocksFor, codeFor } from '@tade/web'
import { AWAY_CONTROLS, awayPanel } from '../../../src/panels/away/state.ts'
import type { AwayView } from '../../../src/panels/away/view.ts'
import { base, frame, type Scenario, utcDate } from './fixtures.ts'

// The away view, as the window shows it.
//
// Five states worth a golden, because each is a different thing a person is
// deciding: it is off; it is on and there is a code to scan; it is on the
// network and that has to be said before anybody holds a phone up; a device is
// at the door; and the devices already in, every one of them the person's own,
// which is the list read to answer whether one of them should not be.

const NAME = 'studio.yak-bebop.ts.net'
const URL = `https://${NAME}/pair#t=Qp3vNn1bXg7kQ2mPvR4tLz8`
const NETWORK_URL = 'https://studio.local:7655/pair#t=Qp3vNn1bXg7kQ2mPvR4tLz8'
const NETWORK_CODE = codeFor(NETWORK_URL)

/** The strip's chip while it listens, with the one device below that has a page open. */
const LISTENING = { on: true, devices: 1 }

/** What the away subject hands the panel: on, a code, two devices. Settings' scenario draws it too. */
export function awayFixture(over: Partial<AwayView> = {}): AwayView {
  return view(over)
}

function view(over: Partial<AwayView> = {}): AwayView {
  const code = codeFor(URL)
  return {
    listening: true,
    bind: 'loopback',
    bound: ['127.0.0.1:7654', '[::1]:7654'],
    reachable: ['localhost'],
    machine: 'this Mac',
    local: { url: 'http://localhost:7654', loopback: 'http://127.0.0.1:7654' },
    remote: { url: `https://${NAME}`, said: 'Tailscale · pairing and a passkey are required' },
    tailnet: { name: NAME, said: TAILNET_IS_YOURS_SHORT },
    ticket: { url: URL, secondsLeft: 84 },
    code: code === null ? [] : blocksFor(code),
    asking: null,
    devices: [
      {
        id: '00112233445566aa',
        label: 'iPhone',
        from: 'your network',
        pairedAt: Date.parse('2026-09-11T09:12:00.000Z'),
        live: true,
      },
      {
        id: '00112233445566bb',
        label: 'MacBook',
        from: 'this Mac',
        pairedAt: Date.parse('2026-09-11T09:40:00.000Z'),
        live: false,
      },
    ],
    streams: 1,
    lan: LAN_IS_PLAINTEXT_SHORT,
    internet: PUBLIC_IS_THE_INTERNET_SHORT,
    public: null,
    agents: DEVICES_SEEN_BY_AGENTS,
    problem: null,
    ...over,
  }
}

/** The link a code carries at a public name: that name, never `localhost`. */
const PUBLIC_URL = 'https://tade.mujacic.com/pair#t=Hn4sQw9ZkVb2LcR7xPt3mYa'

/** At its public name, with its certificate, and a code carrying the public https link. */
function atItsName(over: Partial<AwayView> = {}): AwayView {
  const code = codeFor(PUBLIC_URL)
  return view({
    machine: 'ipax',
    bound: ['127.0.0.1:7654'],
    reachable: ['tade.mujacic.com'],
    remote: {
      url: 'https://tade.mujacic.com',
      said: 'Public name · pairing and a passkey are required',
    },
    tailnet: null,
    ticket: { url: PUBLIC_URL, secondsLeft: 287 },
    code: code === null ? [] : blocksFor(code),
    public: {
      name: 'tade.mujacic.com',
      up: true,
      lines: [{ said: 'certificate good until 14 Feb 2027', loud: false }],
    },
    devices: [
      {
        id: '00112233445566dd',
        label: 'iPhone',
        from: 'outside your network',
        pairedAt: Date.parse('2026-11-02T08:20:00.000Z'),
        passkey: Date.parse('2026-11-27T22:10:00.000Z'),
        passkeyMade: Date.parse('2026-11-02T08:21:00.000Z'),
        live: true,
      },
    ],
    streams: 2,
    agents: DEVICES_SEEN_BY_AGENTS.replace('this machine', 'ipax'),
    ...over,
  })
}

export const AWAY_SCREENS: Scenario[] = [
  {
    name: 'away-off',
    about:
      'The away view before anybody turns it on: one line saying it is off, with the way to the ' +
      'switch beside it, and the devices — none — because the list is the mitigation whether ' +
      'or not anything listens.',
    state: { ...base(), panel: awayPanel() },
    frame: frame({
      date: utcDate,
      panel: {
        away: view({
          listening: false,
          bound: [],
          local: null,
          remote: null,
          tailnet: null,
          ticket: null,
          code: [],
          devices: [],
          streams: 0,
        }),
      },
    }),
  },
  {
    name: 'away-pairing',
    about:
      'On with two ways in: this laptop at its localhost address with no pairing or passkey, ' +
      'and phones at the Tailscale HTTPS name with a QR code, pairing link and passkey. Below ' +
      'them, every device already paired — the answer to one having been added here.',
    state: { ...base(), panel: awayPanel() },
    frame: frame({ date: utcDate, remote: LISTENING, panel: { away: view() } }),
  },
  {
    name: 'away-on-the-network',
    about:
      'On the network, which is a second decision from being on at all: that anybody on the ' +
      'same wifi can read it is one clause above the code, before anybody holds a phone up.',
    state: { ...base(), panel: awayPanel() },
    frame: frame({
      date: utcDate,
      remote: LISTENING,
      panel: {
        away: view({
          bind: 'lan',
          bound: ['0.0.0.0:7654', '[::]:7654'],
          reachable: ['192.168.1.10'],
          remote: {
            url: 'https://studio.local:7655',
            said: 'Home network · pairing and a passkey are required',
          },
          tailnet: null,
          network: {
            at: 'studio.local:7655',
            up: true,
            ca: 'http://studio.local:7655/ca',
            said: NETWORK_CA_IS_HERE_SHORT,
          },
          ticket: { url: NETWORK_URL, secondsLeft: 84 },
          code: NETWORK_CODE === null ? [] : blocksFor(NETWORK_CODE),
        }),
      },
    }),
  },
  {
    name: 'away-on-a-narrow-terminal',
    about:
      'Too narrow for the code: said, with the address, rather than drawn cut — a QR with its ' +
      'right-hand side missing scans as nothing while looking exactly like one that works.',
    state: { ...base(), panel: awayPanel() },
    frame: frame({
      date: utcDate,
      remote: LISTENING,
      width: 60,
      height: 24,
      panel: { away: view() },
    }),
  },
  {
    name: 'away-a-device-asking',
    about:
      'A device at the door, as a card above the code: what it calls itself, where it came from ' +
      'in words with the address beside them, that a yes gives full access until it is signed ' +
      'out, the minute it has as a bar, and Approve in green and Refuse in red with the ' +
      'window’s own approve and deny keys drawn as key caps beside them — the same act in the ' +
      'same vocabulary as approving a tool call. Above the code because it is the one question ' +
      'here: under twenty rows of code it was scrolled out of sight.',
    state: { ...base(), panel: awayPanel() },
    frame: frame({
      date: utcDate,
      remote: LISTENING,
      panel: {
        away: view({
          asking: {
            label: 'iPhone',
            from: 'your network',
            address: '192.168.1.42',
            secondsLeft: 47,
            seconds: 60,
          },
        }),
      },
    }),
  },
  {
    name: 'away-devices',
    about:
      'The devices already in, which is the list for answering whether one of them should not ' +
      'be: each with whether it is connected now, what it is, where it paired from and when, ' +
      'and its passkey — a phone paired in the clear said to read only. Nothing to tick, because every paired device is the person’s own; Sign ' +
      'out on each row and Disconnect everything are grey until pointed at, and the pointer is ' +
      'on the first one’s. No code outstanding, because the panel somebody opens to read their ' +
      'own devices is not the one they opened to add a phone.',
    state: {
      ...base(),
      hover: { kind: 'control', id: `${AWAY_CONTROLS.revoke}00112233445566aa` },
      panel: awayPanel(),
    },
    frame: frame({
      date: utcDate,
      remote: LISTENING,
      panel: {
        away: view({
          // Nothing to scan: a claim burns the ticket, and a person who came
          // here to read the list rather than to add a phone has none
          // outstanding either. It is also what keeps this picture about the
          // list — the code is `away-pairing`'s subject and is twenty rows.
          ticket: null,
          code: [],
          devices: [
            {
              id: '00112233445566aa',
              label: 'iPhone',
              from: 'your network',
              pairedAt: Date.parse('2026-09-11T09:12:00.000Z'),
              passkey: Date.parse('2026-09-12T07:30:00.000Z'),
              passkeyMade: Date.parse('2026-09-11T09:13:00.000Z'),
              live: true,
            },
            {
              id: '00112233445566cc',
              label: 'kitchen screen',
              from: 'your network',
              pairedAt: Date.parse('2026-09-10T18:02:00.000Z'),
              readsOnly: 'in the clear',
              live: false,
            },
          ],
        }),
      },
    }),
  },
  {
    name: 'away-at-its-public-name',
    about:
      'On with two ways in: this laptop at localhost with no pairing or passkey, and phones at ' +
      'the public HTTPS name with its certificate, a QR code, pairing link and passkey. Below ' +
      'them, the devices paired here, each with Sign out.',
    state: { ...base(), panel: awayPanel() },
    frame: frame({ date: utcDate, remote: LISTENING, panel: { away: atItsName() } }),
  },
]
