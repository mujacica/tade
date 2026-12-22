// A few things at a time, the rest waiting their turn in the order asked.
//
// Removing twenty agents at once is twenty conversations to archive, each a
// copy and a gzip of a store of up to 14 MB: all at once they fight over the
// disk and the one thread, one at a time they are the minute and a quarter a
// removal of 22 took on 22 Dec. `Pool` is the middle.

export class Pool {
  private readonly most: number
  private running = 0
  private readonly waiting: (() => void)[] = []

  constructor(most: number) {
    this.most = Math.max(1, most)
  }

  /** Do `what` once fewer than `most` are being done; its answer, or its failure, is the caller's. */
  async run<T>(what: () => Promise<T>): Promise<T> {
    if (this.running >= this.most) await new Promise<void>((go) => this.waiting.push(go))
    else this.running++
    try {
      return await what()
    } finally {
      // The turn is handed on rather than given back, so a newcomer never jumps the queue.
      const next = this.waiting.shift()
      if (next) next()
      else this.running--
    }
  }
}

/** Whether `doing` finished within `ms`; past it, given up on and never awaited again. */
export async function inTime(doing: Promise<unknown>, ms: number): Promise<boolean> {
  let timer: NodeJS.Timeout | undefined
  const late = new Promise<false>((done) => {
    timer = setTimeout(() => done(false), ms)
  })
  try {
    return await Promise.race([doing.then(() => true as const), late])
  } finally {
    clearTimeout(timer)
  }
}
