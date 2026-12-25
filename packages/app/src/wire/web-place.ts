import { createHash } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import {
  type AgentOut,
  carrySharedThere,
  chatRev,
  type From,
  hidePathsIn,
  type SharedThereAsk,
  type Snapshot,
  sharesPut,
  type Told,
  type WebActing,
  type WebAsking,
  type WebDocuments,
  type WebSharing,
  type WebTrees,
  type WebWorkFinding,
} from '@tade/web'
import { readHere } from '@tade/web/reads'
import { Receipts } from '@tade/web/receipts'
import { carryRelayed } from '@tade/web/relayed'
import { type HereReport, hereReport } from '@tade/web/reported'
import { hereView } from '@tade/web/viewed'
import type { PlaceOffer } from '../servers.ts'

// This machine as a place on its linked Tade Servers' rails (the Away spike's
// R2, "the Server as hub"): what it reports of itself, read off its own whole
// projection (`Away.own`, `hereReport`), and a verb a server relays down, run
// by this machine's own table, `was` check and receipts (`carryRelayed`) over
// the acting half a Tade Server's held Tade is handed too (`serverActing`).
//
// **Its own receipts, beside the away view's**: `<home>/relayed/`, so a key a
// server relayed is never mistaken for one a page here sent, and the away
// listener — which may be off — need not be up for a relayed act to be kept
// once. Every act is written in this machine's journal as a page's is
// (`web_did`), with the server it came through as `via`.
//
// **Words a server relayed down (`tell`) are the person's own**, typed on the
// server's desk on this machine's screen by a device the server let in with
// its passkey: handed to this machine's orchestrator as its own away view
// hands a paired phone's (`Away.relayedAsking`, the owner arm with `theirs`),
// under the same receipts — the key bound to the server, the device and the
// words — and written down as `web_asked` with `via`, never the words.
//
// **A look a server relayed down (`view`) is a page of this machine's own
// asking about one agent**: answered with the same `AgentOut` its away view
// would answer a paired phone, so the screen was cleaned by `cleanScreen` and
// the conversation by `cleanText` here before any of it leaves, and — asking
// is looking — the lane watched under the relayed device while it is asked.
// A read: nothing is claimed, kept or journalled.
//
// **A read a server relayed down (`read`) is a route of this machine's own
// away view, by name** (`readHere`): an agent's own work answered by the very
// work half a paired phone's page asks (`workHalf`), cleaned by `workOut` on
// the thread that reads records, and cut to a frame. So the server's desk
// draws an agent of this machine with the work view this machine's Desk draws.
//
// **What this machine shares is kept on the server too** (`shares`, the server
// half of shares): its live shares put up whole (`sharesPut`) on every link
// and whenever one moves, so a link made while linked opens at the server's
// address. A reader there — a link's, or a person it was handed to — is
// answered by **this machine's own reader's door, for that share alone**
// (`carrySharedThere`): the share looked up here by its id, live and with
// shares on, and never the server's copy believed. A comment is kept here and
// waits in this machine's Inbox, as one left at its own door does.

/** How long a relayed read is waited on here: inside the server's own `READ_MS`. */
export const READ_HERE_MS = 12_000

/** The most of a read's answer, in bytes as it rides: `@tade/protocol`'s `READ_MOST`. */
export const READ_HERE_MOST = 56 * 1024

/** Where the relayed acts' receipts are kept, under this machine's home. */
export const relayedHome = (home: string) => join(home, 'relayed')

/**
 * The id here of a device of the person's on a linked server that words were
 * relayed from: the server's id for it, behind the server's name — so it is
 * never mistaken for a device paired with this machine's own away view.
 */
export const relayedId = (server: string, by: string) => `${server}/${by}`

/** What the server is told where words could not be handed over for a reason Tade did not write. */
export const TELL_UNSURE =
  'those words were relayed here before and nothing says whether they were handed over; look before saying them again'

export interface PlaceDeps {
  home: string
  /** What this machine calls itself on a tile. */
  name: () => string
  /** This machine's own whole projection, or null before it has one. */
  own: () => Snapshot | null
  /**
   * What this machine is labelled with, worked out on it (`@tade/core`'s
   * `OwnLabels`): never waits, null before its first look. Absent, a report
   * says no labels, which is not *none*.
   */
  labels?: () => readonly string[] | null
  /** The acting half a verb runs on (`Away.serverActing`). */
  acting: () => WebActing
  /**
   * What the person's words a server relayed are handed over by
   * (`Away.relayedAsking`): the away view's own talking half, its device the
   * relayed one (`relayedId`), noted as having been relayed through `server`.
   */
  asking: (server: string, by: string) => WebAsking
  /**
   * One agent, as this machine's own away view answers a page about it
   * (`agentOf`), its lane watched for the relayed device (`relayedId`) as a
   * paired phone's ask is. `seen` is the conversation's revision held there.
   */
  agent: (server: string, by: string, task: string, seen: string | null) => AgentOut
  /** The work half this machine's own away view reads agents' work with, where it has one (`workHalf`). */
  work?: () => WebWorkFinding | undefined
  /** How long a read may take before nobody waits for it: a server's own wait, less the trip. */
  readMs?: number
  /**
   * This machine's shares and the halves its reader's door reads them with,
   * where it keeps any (`Away`'s): read when asked, never kept.
   */
  sharing?: () => {
    sharing: WebSharing
    documents: WebDocuments | undefined
    trees: WebTrees | undefined
  } | null
  /** One line in the journal, said in the strip if it would not go in (`toldTo`). */
  log: (told: Told) => Promise<void>
  /** This window's lifetime, which each receipt is stamped with. */
  epoch: string
  now: () => number
}

export function placeOfferFor(deps: PlaceDeps): PlaceOffer {
  let receipts: Promise<Receipts> | null = null
  const opened = (): Promise<Receipts> => {
    receipts ??= (async () => {
      const home = relayedHome(deps.home)
      await mkdir(home, { recursive: true })
      const kept = new Receipts({
        home,
        epoch: deps.epoch,
        tell: (said) => void deps.log({ type: 'warning', detail: { message: said } }),
      })
      await kept.open()
      return kept
    })().catch((cause: unknown) => {
      // Asked again at the next act, rather than refusing every act for good.
      receipts = null
      throw cause
    })
    return receipts
  }
  let acting: WebActing | null = null
  let reported: { snapshot: Snapshot; name: string; value: HereReport } | null = null
  return {
    report: () => {
      const snapshot = deps.own()
      if (snapshot === null) return null
      const name = deps.name()
      // The five-second poll gets the same snapshot while nothing moved: do not
      // project and clean it again. Labels are outside its revision, read below.
      if (reported === null || reported.snapshot !== snapshot || reported.name !== name) {
        // A server's desk is read by a team: this machine's paths never go up (`hidePathsIn`).
        reported = { snapshot, name, value: hidePathsIn(hereReport(snapshot, name)) }
      }
      const labels = deps.labels?.() ?? null
      return labels === null ? reported.value : { ...reported.value, labels: [...labels] }
    },
    act: async (server, verb, body, by, owner) => {
      acting ??= deps.acting()
      const answer = await carryRelayed(verb, body, {
        acting,
        receipts: await opened(),
        server,
        by,
        owner,
        rev: deps.own()?.fresh.rev ?? 0,
        now: deps.now(),
      })
      if (answer.warning !== null)
        void deps.log({ type: 'warning', detail: { message: answer.warning } })
      const { task, ...detail } = answer.did
      void deps.log({ type: 'web_did', ...(task === '' ? {} : { task }), detail: words(detail) })
      return { outcome: answer.outcome, again: answer.again, refused: answer.refused }
    },
    view: async (server, task, seen, by) => {
      try {
        return { agent: hidePathsIn(hereView(deps.agent(server, by, task, seen))), refused: null }
      } catch (error) {
        // Said here, where somebody can look; the desk is told it could not be read.
        void deps.log({
          type: 'warning',
          detail: { message: `a look ${server} relayed could not be answered: ${String(error)}` },
        })
        return { agent: null, refused: 'this machine could not read that agent just now' }
      }
    },
    read: async (server, ask, _by) => {
      const gone = AbortSignal.timeout(deps.readMs ?? READ_HERE_MS)
      try {
        const read = await readHere(ask, deps.work?.(), gone, READ_HERE_MOST)
        return read.body === null
          ? read
          : { body: JSON.stringify(hidePathsIn(JSON.parse(read.body))), refused: null }
      } catch (error) {
        void deps.log({
          type: 'warning',
          detail: { message: `a read ${server} relayed could not be answered: ${String(error)}` },
        })
        return { body: null, refused: 'this machine could not read that agent’s work just now' }
      }
    },
    ...(deps.sharing === undefined
      ? {}
      : {
          shares: () => {
            const held = deps.sharing?.() ?? null
            return held === null ? [] : sharesPut(held.sharing)
          },
          onShares: (moved: () => void) =>
            deps.sharing?.()?.sharing.store.onChange(moved) ?? (() => {}),
          share: async (server: string, ask: SharedThereAsk, by: string) => {
            const held = deps.sharing?.() ?? null
            if (held === null) return { body: null, refused: 'no_such' }
            try {
              return await carrySharedThere(
                ask,
                {
                  store: held.sharing.store,
                  documents: held.documents,
                  trees: held.trees,
                  enabled: held.sharing.standing().enabled,
                  // Kept, and said in the journal as one left at this machine's own door is.
                  commented: (one) =>
                    void deps.log({
                      type: 'web_did',
                      task: one.what.task,
                      detail: {
                        device: by,
                        tool: 'shared comment',
                        state: 'kept',
                        share: one.id,
                        via: server,
                      },
                    }),
                },
                READ_HERE_MOST,
              )
            } catch (error) {
              void deps.log({
                type: 'warning',
                detail: {
                  message: `a reader ${server} relayed could not be answered: ${String(error)}`,
                },
              })
              return { body: null, refused: 'this machine could not read that just now' }
            }
          },
        }),
    tell: async (server, text, key, by) => {
      const device = relayedId(server, by)
      const said = `said ${text.length} characters to Tade`
      const line = (state: string, why: string) =>
        void deps.log({
          type: 'web_asked',
          detail: { device, tool: 'ask', via: server, state, why: why.slice(0, 200) },
        })
      const no = (why: string) => {
        line('refused', why)
        return { outcome: null, again: false, refused: why.slice(0, 300) || 'not said' }
      }
      let kept: Receipts
      try {
        kept = await opened()
      } catch (error) {
        void deps.log({
          type: 'warning',
          detail: {
            message: `words ${server} relayed could not be written down: ${String(error)}`,
          },
        })
        return no('this machine could not write down that it was told something')
      }
      // Bound to the server, the device and the words, by digest: the same key
      // with other words is refused, the same words again answered once.
      const words = createHash('sha256').update(text).digest('hex')
      const bound = `server ${server}\ntell\n${by}\n${words}`
      // The receipt names the server's own device id, as a relayed act's does
      // (`carryRelayed`): the store is this server's alone (`relayedHome`) and
      // the server is in `bound`, while `ipax/<id>` is no device id it keeps.
      const claim = await kept.claim({
        key,
        bound,
        device: by,
        verb: 'tell',
        task: '',
        now: deps.now(),
      })
      if (claim.kind === 'reused') return no('that key was used for other words')
      if (claim.kind === 'unsure') return no(TELL_UNSURE)
      if (claim.kind === 'again') return { outcome: claim.outcome, again: true, refused: null }
      if (claim.kind === 'running') {
        try {
          return { outcome: await claim.outcome, again: true, refused: null }
        } catch (error) {
          // The first of these failed, and said so where it ran: this one answers as it did.
          return no(`${TELL_UNSURE} (${String(error).slice(0, 120)})`)
        }
      }
      const from: From = { how: 'remote', device }
      const asking = deps.asking(server, by)
      let outcome: { did: boolean; rev: string; said: string }
      try {
        outcome = await kept.while(key, () =>
          asking.ask({ was: chatRev({ busy: false }), said: text, key }, from),
        )
      } catch (error) {
        // Refused in the window's own words — no orchestrator, a harness that
        // cannot answer a device — and the key stands, so nothing says them twice.
        return no(error instanceof Error ? error.message : String(error))
      }
      await kept.came(key, bound, outcome, deps.now())
      line(outcome.did ? 'done' : 'nothing to do', said)
      return { outcome, again: false, refused: null }
    },
  }
}

/** A line's detail as the journal takes one: what is there, and nothing undefined. */
function words(detail: Record<string, string | number | boolean | undefined>) {
  const out: Record<string, string | number | boolean> = {}
  for (const [key, value] of Object.entries(detail)) if (value !== undefined) out[key] = value
  return out
}
