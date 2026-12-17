import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import type { Snapshot, Told, WebActing } from '@tade/web'
import { Receipts } from '@tade/web/receipts'
import { carryRelayed } from '@tade/web/relayed'
import { hereReport } from '@tade/web/reported'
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

/** Where the relayed acts' receipts are kept, under this machine's home. */
export const relayedHome = (home: string) => join(home, 'relayed')

export interface PlaceDeps {
  home: string
  /** What this machine calls itself on a tile. */
  name: () => string
  /** This machine's own whole projection, or null before it has one. */
  own: () => Snapshot | null
  /** The acting half a verb runs on (`Away.serverActing`). */
  acting: () => WebActing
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
  return {
    report: () => {
      const snapshot = deps.own()
      return snapshot === null ? null : hereReport(snapshot, deps.name())
    },
    act: async (server, verb, body, by) => {
      acting ??= deps.acting()
      const answer = await carryRelayed(verb, body, {
        acting,
        receipts: await opened(),
        server,
        by,
        rev: deps.own()?.fresh.rev ?? 0,
        now: deps.now(),
      })
      if (answer.warning !== null)
        void deps.log({ type: 'warning', detail: { message: answer.warning } })
      const { task, ...detail } = answer.did
      void deps.log({ type: 'web_did', ...(task === '' ? {} : { task }), detail: words(detail) })
      return { outcome: answer.outcome, again: answer.again, refused: answer.refused }
    },
  }
}

/** A line's detail as the journal takes one: what is there, and nothing undefined. */
function words(detail: Record<string, string | number | boolean | undefined>) {
  const out: Record<string, string | number | boolean> = {}
  for (const [key, value] of Object.entries(detail)) if (value !== undefined) out[key] = value
  return out
}
