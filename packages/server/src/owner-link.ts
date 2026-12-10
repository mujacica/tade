import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'

// The owner's way back in at a new name (`tade server owner-link`). A passkey
// is held to the name it was made at, so a server whose address moved — a
// reinstall with another `--origin`, a quick tunnel's name that changed — has
// an owner whose passkeys its desk can no longer ask for, and `Desk.open`
// writes the setup link only where there are none. This is the second way to
// make one: a one-time link for the server's **current** name, minted while it
// runs and asked for over its own socket (`run/server.sock`, `0600` in a
// `0700` folder), so only its own Unix user and root — somebody on the machine
// — can have one. Nothing about it is on a disk: the digest is held in memory,
// one at a time (a new one replaces the last), for `OWNER_LINK_MS`, and it is
// spent on the claim (`take`), before the passkey it carries is checked, so a
// replay, a race and a refused ceremony all find nothing. The passkeys made
// before are kept: a new one is added beside them.

/** How long an owner link holds: long enough to open it on a phone, short enough that a forgotten one is gone. */
export const OWNER_LINK_MS = 15 * 60_000

const digestOf = (secret: string) => createHash('sha256').update(secret).digest()

export class OwnerLinks {
  private held: { digest: Buffer; until: number } | null = null

  /** A new link's secret, and until when it holds; any earlier one is gone. */
  mint(now: number): { secret: string; until: number } {
    const secret = randomBytes(20).toString('base64url')
    this.held = { digest: digestOf(secret), until: now + OWNER_LINK_MS }
    return { secret, until: this.held.until }
  }

  /** Whether this is the link's secret, still in time. Asking spends nothing. */
  holds(given: unknown, now: number): boolean {
    const held = this.held
    if (held === null || typeof given !== 'string' || given.length > 200) return false
    if (now >= held.until) {
      this.held = null
      return false
    }
    return timingSafeEqual(digestOf(given), held.digest)
  }

  /**
   * The claim: true where it held, and then it holds no more. Synchronous, so
   * two claims in one tick are never both first. A wrong secret spends nothing,
   * or anybody who can reach the desk could spend the owner's link.
   */
  take(given: unknown, now: number): boolean {
    if (!this.holds(given, now)) return false
    this.held = null
    return true
  }
}
