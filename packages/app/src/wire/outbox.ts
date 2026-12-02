import type { LaneId } from '@tade/core'
import type { PointerReport, WheelTurn } from '@tade/drivers-core'
import type { Workbench } from '@tade/workbench'

// Everything the window sends a lane from what it was handed to type, in the
// order it was sent.
//
// A terminal hands the window what it read from stdin as one event, and pi-tui
// splits the event into the sequences in it and dispatches every one of them
// before anything else runs. A paste the terminal did not bracket, a dictation
// tool typing on somebody's behalf, the keys that piled up while the window was
// drawing — each is hundreds of sequences in one event, and every one of them
// was a write of its own: 2,025 for a 2 KB paste into a terminal, a syscall
// each under `pty` and a whole process each under `tmux`, which spawns them one
// at a time so that they arrive in order.
//
// So what is sent in one turn is sent once, when the turn is over: a microtask,
// which is after the last sequence of the event and before anything is drawn.
// A write is joined only to the write in front of it, and only when that went
// to the same lane, so the bytes a lane gets are the bytes it was sent in the
// order they were sent — a press or a notch reported to it included. That is
// why those come through here too rather than going straight to the driver: a
// click sent past text still waiting would land before the typing it followed.
//
// Nothing here is awaited and nothing here fails out loud, which is what every
// keystroke already did: a lane that went away while somebody typed at it is
// not news, and the next look says it has gone.
//
// The one thing that waits is a question (`ask`): whose a key is depends on
// the lane as it is when the key arrives — ctrl+k is Search at a shell's
// prompt and a cut in nano — so it is asked of the driver in its place in the
// line, and everything sent after it waits behind the answer. What the answer
// sends goes first, so the bytes a lane gets are still in the order they were
// typed.

/** The four ways the window reaches into a lane, and the question it asks of one. */
export type LaneDoor = Pick<Workbench, 'write' | 'paste' | 'point' | 'wheel' | 'fullScreen'>

/**
 * How long a question may hold everything behind it. A lane that has not
 * answered by then is taken as one at its prompt: a question nobody answered
 * opens Search, which is the window's own, rather than typing a key into a
 * program that never said it wanted it.
 */
export const ASK_MS = 1_000

type Sent =
  | { kind: 'write'; lane: LaneId; data: string }
  | { kind: 'paste'; lane: LaneId; text: string }
  | { kind: 'point'; lane: LaneId; report: PointerReport }
  | { kind: 'wheel'; lane: LaneId; turn: WheelTurn }
  | { kind: 'ask'; lane: LaneId; answer: (fullScreen: boolean) => void }

export class Outbox {
  private readonly door: LaneDoor
  /** Told of every write, as it is asked for: something was typed into a lane, and its echo is owed. */
  private readonly typed: () => void
  /** Told which lane somebody typed into, pasted into or pointed in, as they did. */
  private readonly used: (lane: LaneId) => void
  private sent: Sent[] = []
  /** The end of this turn is already asked for. */
  private due = false
  /** A question is out: everything queued waits for its answer. */
  private asking = false

  constructor(
    door: LaneDoor,
    typed: () => void = () => {},
    used: (lane: LaneId) => void = () => {},
  ) {
    this.door = door
    this.typed = typed
    this.used = used
  }

  /** Type into a lane: joined to the write in front of it where that went to the same lane. */
  write(lane: LaneId, data: string): void {
    this.typed()
    this.used(lane)
    const last = this.sent[this.sent.length - 1]
    if (last?.kind === 'write' && last.lane === lane) last.data += data
    else this.queue({ kind: 'write', lane, data })
  }

  /**
   * Pasted text, wrapped or not as the lane's program asked (the driver's
   * `paste`): never joined to typing, because the wrapping is round the paste
   * alone.
   */
  paste(lane: LaneId, text: string): void {
    this.typed()
    this.used(lane)
    this.queue({ kind: 'paste', lane, text })
  }

  /** What the pointer did, for a program that answers it itself. */
  point(lane: LaneId, report: PointerReport): void {
    this.used(lane)
    this.queue({ kind: 'point', lane, report })
  }

  /** The wheel, for a program that scrolls itself. */
  wheel(lane: LaneId, turn: WheelTurn): void {
    this.used(lane)
    this.queue({ kind: 'wheel', lane, turn })
  }

  /**
   * Whether a lane's program has taken the whole screen, asked in its place in
   * the line: `answer` is told once everything sent before it has gone, and
   * nothing sent after it goes until it has been. What `answer` sends itself
   * goes ahead of that. A lane that cannot say, or does not within `ASK_MS`,
   * is answered false.
   */
  ask(lane: LaneId, answer: (fullScreen: boolean) => void): void {
    this.queue({ kind: 'ask', lane, answer })
  }

  /** Send everything waiting, now and in order. The end of the turn is when. */
  flush(): void {
    if (this.asking) return
    while (this.sent.length > 0) {
      const one = this.sent.shift() as Sent
      if (one.kind === 'ask') {
        this.asking = true
        void answered(this.door.fullScreen(one.lane)).then((full) => this.answered(one, full))
        return
      }
      const went =
        one.kind === 'write'
          ? this.door.write(one.lane, one.data)
          : one.kind === 'paste'
            ? this.door.paste(one.lane, one.text)
            : one.kind === 'point'
              ? this.door.point(one.lane, one.report)
              : this.door.wheel(one.lane, one.turn)
      void went.catch(() => {})
    }
  }

  /** A question answered: what the answer sends, then what waited behind it. */
  private answered(one: Extract<Sent, { kind: 'ask' }>, full: boolean): void {
    const behind = this.sent
    this.sent = []
    try {
      one.answer(full)
    } finally {
      this.sent.push(...behind)
      this.asking = false
      this.flush()
    }
  }

  private queue(one: Sent): void {
    this.sent.push(one)
    if (this.due) return
    this.due = true
    queueMicrotask(() => {
      this.due = false
      this.flush()
    })
  }
}

/** A lane's answer, or false where it could not give one in time. */
function answered(asked: Promise<boolean>): Promise<boolean> {
  return new Promise((resolve) => {
    const late = setTimeout(() => resolve(false), ASK_MS)
    late.unref?.()
    asked.then(
      (full) => {
        clearTimeout(late)
        resolve(full)
      },
      () => {
        clearTimeout(late)
        resolve(false)
      },
    )
  })
}
