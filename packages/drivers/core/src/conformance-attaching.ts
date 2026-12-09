import { spawn as openPty } from '@lydell/node-pty'
import type { LaneId } from '@tade/core'
import { expect, it } from 'vitest'
import type { AttachOptions, LaneSpec, WorkspaceDriver } from './port.ts'
import { kill, until } from './waiting.ts'

// What the suite asks of `attachCommand`: the escape hatch that makes the rest
// safe to rely on — whatever else is broken, a human can still see the lane —
// and the far half of a lane on another machine drawn as a pane of this
// machine's window. Apart from `conformance.ts` so both
// have room; run from inside it, with its driver and its lanes — and, like it,
// never shipped: it imports vitest (`conformance-*.ts`, `NOT_SHIPPED` in
// `scripts/release/stage.ts`).

/** What the suite hands over: the driver of this test, a fresh lane's spec, and a wait on its screen. */
export interface Attaching {
  driver(): WorkspaceDriver
  spec(): LaneSpec
  waitFor(id: LaneId, text: string): Promise<unknown>
  /** A second driver onto the same lanes: Tade started again. */
  reopen(): WorkspaceDriver | Promise<WorkspaceDriver>
}

const utf8 = new TextEncoder()
const line = (s: string) => utf8.encode(`${s}\n`)

/** A terminal of its own running `command`, and everything it has shown so far. */
export function terminal(command: string, cols = 80, rows = 24) {
  const seen: string[] = []
  const term = openPty('/bin/sh', ['-c', command], {
    name: 'xterm-256color',
    cols,
    rows,
    cwd: process.cwd(),
    env: process.env as Record<string, string>,
  })
  term.onData((chunk) => seen.push(chunk))
  // Gone the way a terminal window goes: its end of the pty closed, then the
  // shell hung up (`destroy`). Never only a signal to the shell (`kill`), which
  // leaves the tmux client it runs to the kernel's hang-up of the foreground
  // group when the shell ends — Linux does that and gVisor does not, so under
  // gVisor the client stayed attached and these cases timed out (server p0
  // gVisor spike; the reproducer is `sandboxes/gvisor/test/hangup.test.ts`).
  let closed = false
  const close = () => {
    if (closed) return
    closed = true
    ;(term as typeof term & { destroy(): void }).destroy()
  }
  return { term, shown: () => seen.join(''), close }
}

export function testAttaching(at: Attaching): void {
  const attach = (id: LaneId, options?: AttachOptions) => at.driver().attachCommand(id, options)

  // The line reaches its lane, however that lane is titled by then. It used to
  // be held to naming the lane, which tmux's did by the window's name — and
  // `setTitle` renames the window, so a lane somebody retitled opened on
  // whichever lane tmux had in front: another agent. So the lane is retitled,
  // another is put in front where there is a front, and the line is run.
  it('attachCommand reaches its lane however it is titled', async () => {
    const s = at.spec()
    const other = at.spec()
    await at.driver().open(s)
    await at.driver().open(other)
    const before = attach(s.id)
    expect(before.length).toBeGreaterThan(0)
    await at.driver().setTitle(s.id, 'renamed · by somebody')
    if (at.driver().capabilities.focus) await at.driver().focus(other.id)
    // A line nobody here can run still never goes by the title.
    expect(attach(s.id)).toBe(before)
    if (!at.driver().capabilities.remoteAttach) return
    await at.waitFor(s.id, 'ready')
    await at.waitFor(other.id, 'ready')
    await at.driver().write(s.id, line('mine'))
    await at.driver().write(other.id, line('theirs'))
    await at.waitFor(s.id, 'got:mine')
    await at.waitFor(other.id, 'got:theirs')
    const viewer = terminal(attach(s.id))
    try {
      await until(() => viewer.shown().includes('got:mine'))
      expect(viewer.shown()).not.toContain('got:theirs')
    } finally {
      viewer.close()
    }
  })

  // A string that looks plausible and does not run is worse than no escape
  // hatch at all, because you find out at the moment you needed it — so it
  // gets run.
  //
  // Gated on `remoteAttach`, which is exactly the claim that the command
  // works from another terminal with no Tade in the picture. A driver
  // without it hands back something like `tade attach <lane>`, which needs
  // the window that owns the lane and cannot be tested from out here.
  it('attachCommand actually attaches, not just reads like it would', async () => {
    if (!at.driver().capabilities.remoteAttach) return
    const s = at.spec()
    await at.driver().open(s)
    await at.waitFor(s.id, 'ready')
    await at.driver().write(s.id, line('marker'))
    await at.waitFor(s.id, 'got:marker')
    const viewer = terminal(attach(s.id))
    try {
      // What the lane already said has to show up in somebody else's
      // terminal, which is the whole claim.
      await until(() => viewer.shown().includes('got:marker'))
    } finally {
      viewer.close()
    }
  })

  it('two terminals attached to one lane see the same thing', async () => {
    if (!at.driver().capabilities.remoteAttach) return
    const s = at.spec()
    await at.driver().open(s)
    await at.waitFor(s.id, 'ready')
    const a = terminal(attach(s.id))
    const b = terminal(attach(s.id))
    try {
      await at.driver().write(s.id, line('shared'))
      // Neither is privileged: one attacher is a view, not an owner.
      await until(() => a.shown().includes('got:shared'))
      await until(() => b.shown().includes('got:shared'))
    } finally {
      a.close()
      b.close()
    }
  })

  // Two agents opened at once are two panes. `tmux attach` puts both terminals
  // on one session, whose current window is one for all of them: the second
  // moved the first to its own lane, and the two panes showed one agent.
  it('two terminals attached to two lanes each show their own, and leave both running', async () => {
    if (!at.driver().capabilities.remoteAttach) return
    const one = at.spec()
    const two = at.spec()
    await at.driver().open(one)
    await at.driver().open(two)
    await at.waitFor(one.id, 'ready')
    await at.waitFor(two.id, 'ready')
    const a = terminal(attach(one.id, { embedded: true }))
    await until(() => a.shown().includes('ready'))
    const b = terminal(attach(two.id, { embedded: true }))
    try {
      await until(() => b.shown().includes('ready'))
      await at.driver().write(one.id, line('first'))
      await at.driver().write(two.id, line('second'))
      await until(() => a.shown().includes('got:first'))
      await until(() => b.shown().includes('got:second'))
      expect(a.shown()).not.toContain('got:second')
    } finally {
      a.close()
      b.close()
    }
    // A terminal going away is somebody closing a pane, or a connection
    // dropping: never the lane. On tmux 3.4 the obvious way of tidying up
    // after one ended the whole server, every lane on it.
    for (const s of [one, two]) {
      await at.driver().write(s.id, line('after'))
      await at.waitFor(s.id, 'got:after')
    }
  })

  // Embedded is a pane of another window: every key is the lane's, a backend's
  // own prefix key included (ctrl+b, which tmux keeps by default and which
  // turns the `t` after it into a clock), and the lane is drawn at the size of
  // the pane rather than cut to the size it was opened at.
  it('an embedded terminal hands the lane every key and its own size', async () => {
    if (!at.driver().capabilities.remoteAttach) return
    const s = at.spec()
    await at.driver().open(s)
    await at.waitFor(s.id, 'ready')
    const pane = terminal(attach(s.id, { embedded: true }), 100, 30)
    try {
      await until(() => pane.shown().includes('ready'))
      await at.waitFor(s.id, 'size 100x30')
      pane.term.write('\x02typed\r')
      await at.waitFor(s.id, 'got:typed')
    } finally {
      pane.close()
    }
  })

  // A lane with several screens on it is the size of the one a person last
  // used, and the next one's when that one goes. What sized it wrong was a
  // Tade nobody sits at: started again behind a terminal already attached, it
  // told the agent its own made-up size, the terminal never changed size, and
  // the agent stayed a small box in the corner of somebody's pane.
  const apart = { timeout: 15_000 }

  /** The size the lane's program says it is drawing for, as it last said. */
  const sizeOf = async (id: LaneId) =>
    [...(await at.driver().capture(id, { lines: 200 })).matchAll(/(?:size|ready) (\d+x\d+)/g)].at(
      -1,
    )?.[1]
  const becomes = (id: LaneId, size: string) =>
    until(async () => (await sizeOf(id)) === size, apart)

  /** A size that must not move, asked again after every one of `looks` answers from the lane. */
  const stays = async (id: LaneId, size: string, looks = 10) => {
    for (let n = 0; n < looks; n++) {
      await at.driver().write(id, line(`look${n}`))
      await at.waitFor(id, `got:look${n}`)
      expect(await sizeOf(id)).toBe(size)
    }
  }

  const opened = async () => {
    const s = at.spec()
    await at.driver().open(s)
    await at.waitFor(s.id, 'ready')
    return s.id
  }
  const pane = (id: LaneId, cols: number, rows: number) =>
    terminal(attach(id, { embedded: true }), cols, rows)

  it('a lane stays the size of the terminal showing it, whatever size its Tade draws it at', async () => {
    if (!at.driver().capabilities.remoteAttach) return
    const id = await opened()
    const far = pane(id, 110, 31)
    try {
      await becomes(id, '110x31')
      await at.driver().resize(id, 90, 20)
      await stays(id, '110x31')
      expect(await at.driver().get(id)).toMatchObject({ cols: 110, rows: 31 })
      // Its real height, which is how far up its program can still rewrite.
      expect((await at.driver().screen(id)).rows).toBe(31)
    } finally {
      far.close()
    }
    // Nobody else looking: the size its Tade draws it at comes back.
    await becomes(id, '90x20')
  })

  // **A known gVisor gap, skipped only inside a gVisor sandbox and by name.**
  // There, once a Tade is started again behind it, a terminal that closes is
  // still listed by tmux as attached after its client process has gone, so
  // the lane keeps that terminal's size. Every other case here passes in
  // gVisor; this one fails three runs in three. Not yet cut down to a
  // reproducer without the driver (the obvious one, a control client
  // replaced and then the terminal closed, passes), so it is a leftover of
  // task server-p1-sandbox-and-proxy, not a report upstream yet. The sandbox
  // provider says where it is in `TADE_SANDBOX`.
  const inGvisor = process.env.TADE_SANDBOX === 'gvisor'
  it.skipIf(inGvisor)(
    'a Tade started again leaves a lane the size of the terminal showing it',
    async () => {
      if (!at.driver().capabilities.remoteAttach || !at.driver().capabilities.adopt) return
      const id = await opened()
      const far = pane(id, 110, 31)
      const next = await at.reopen()
      try {
        await becomes(id, '110x31')
        await at.driver().detach()
        expect((await next.adopt({})).map((one) => one.id)).toContain(id)
        // Every lane is sized as the window is laid out, and again as it changes.
        await next.resize(id, 90, 20)
        await next.resize(id, 91, 21)
        const size = async () =>
          [...(await next.capture(id, { lines: 200 })).matchAll(/(?:size|ready) (\d+x\d+)/g)].at(
            -1,
          )?.[1]
        for (let n = 0; n < 10; n++) {
          await next.write(id, line(`again${n}`))
          await until(async () => (await next.capture(id, { lines: 50 })).includes(`got:again${n}`))
          expect(await size()).toBe('110x31')
        }
        far.close()
        await until(async () => (await size()) === '91x21', apart)
      } finally {
        far.close()
        await next.shutdown()
      }
    },
  )

  it('a lane follows the terminal showing it as that grows and shrinks', async () => {
    if (!at.driver().capabilities.remoteAttach) return
    const id = await opened()
    await at.driver().resize(id, 90, 20)
    const far = pane(id, 110, 31)
    try {
      await becomes(id, '110x31')
      far.term.resize(70, 18)
      await becomes(id, '70x18')
      await stays(id, '70x18', 4)
      far.term.resize(140, 45)
      await becomes(id, '140x45')
      await stays(id, '140x45', 4)
    } finally {
      far.close()
    }
  })

  it('of two terminals on one lane the last used sets its size, and the other’s comes back when it goes', async () => {
    if (!at.driver().capabilities.remoteAttach) return
    const id = await opened()
    await at.driver().resize(id, 90, 20)
    const a = pane(id, 110, 31)
    await becomes(id, '110x31')
    const b = pane(id, 70, 18)
    try {
      // Opened last is used last.
      await becomes(id, '70x18')
      // When it was used is only told to the second, so typed until it counts.
      await until(
        async () => {
          a.term.write('a\r')
          return (await sizeOf(id)) === '110x31'
        },
        { ...apart, interval: 200 },
      )
      await until(
        async () => {
          b.term.write('b\r')
          return (await sizeOf(id)) === '70x18'
        },
        { ...apart, interval: 200 },
      )
      await stays(id, '70x18', 4)
      b.close()
      await becomes(id, '110x31')
      await stays(id, '110x31', 4)
      a.close()
      await becomes(id, '90x20')
    } finally {
      a.close()
      b.close()
    }
  })

  it('a lane a person uses in its own window is that window’s size, until the terminal is used', async () => {
    if (!at.driver().capabilities.remoteAttach) return
    const id = await opened()
    const far = pane(id, 110, 31)
    try {
      await becomes(id, '110x31')
      await at.driver().resize(id, 90, 20)
      await stays(id, '110x31', 4)
      await at.driver().resize(id, 90, 20, { used: true })
      await becomes(id, '90x20')
      await stays(id, '90x20', 4)
      // The window grew while it was the one used: that is its size.
      await at.driver().resize(id, 95, 25)
      await becomes(id, '95x25')
      await until(
        async () => {
          far.term.write('far\r')
          return (await sizeOf(id)) === '110x31'
        },
        { ...apart, interval: 200 },
      )
      // Used again, and then its Tade closes: the terminal is who is left.
      await at.driver().resize(id, 95, 25, { used: true })
      await becomes(id, '95x25')
      if (!at.driver().capabilities.detach) return
      await at.driver().detach()
      const next = await at.reopen()
      await next.adopt({})
      await until(
        async () =>
          [...(await next.capture(id, { lines: 200 })).matchAll(/(?:size|ready) (\d+x\d+)/g)].at(
            -1,
          )?.[1] === '110x31',
        apart,
      )
      await next.shutdown()
    } finally {
      far.close()
    }
  })

  it('a lane nobody ever looked at fills the first terminal that does', async () => {
    if (!at.driver().capabilities.remoteAttach) return
    const id = await opened()
    const far = pane(id, 133, 44)
    try {
      await becomes(id, '133x44')
      await stays(id, '133x44', 4)
    } finally {
      far.close()
    }
  })

  it('bringing another lane to the front moves no terminal off its own, nor either lane’s size', async () => {
    if (!at.driver().capabilities.remoteAttach || !at.driver().capabilities.focus) return
    const one = await opened()
    const two = await opened()
    const far = pane(one, 110, 31)
    try {
      await becomes(one, '110x31')
      await at.driver().resize(two, 90, 20)
      await at.driver().focus(two)
      await at.driver().focus(one)
      await at.driver().focus(two)
      await at.driver().write(two, line('other'))
      await at.waitFor(two, 'got:other')
      await stays(one, '110x31', 4)
      expect(far.shown()).not.toContain('got:other')
      expect(await sizeOf(two)).toBe('90x20')
    } finally {
      far.close()
    }
  })

  // A terminal is on one agent and never on another: a person's next key would
  // be typed to an agent they are not looking at, or to nobody.
  it('a lane closed ends the terminals on it, however long they were there, and no other', async () => {
    if (!at.driver().capabilities.remoteAttach) return
    const one = await opened()
    const two = await opened()
    if (at.driver().capabilities.focus) await at.driver().focus(two)
    const mine = [pane(one, 110, 31), terminal(attach(one), 100, 30)]
    const other = pane(two, 90, 20)
    let left = mine.length
    let others = 0
    for (const each of mine) each.term.onExit(() => left--)
    other.term.onExit(() => others++)
    try {
      for (const each of mine) await until(() => each.shown().includes('ready'), apart)
      await becomes(two, '90x20')
      await at.driver().close(one)
      await until(() => left === 0, apart)
      // The one on another lane is still there, and still that lane's.
      other.term.write('still\r')
      await at.waitFor(two, 'got:still')
      expect(others).toBe(0)
      expect(await at.driver().get(two)).toMatchObject({ alive: true, cols: 90, rows: 20 })
    } finally {
      for (const each of [...mine, other]) each.close()
    }
  })

  it.each(['killed', 'ended by itself'])(
    'a lane whose program was %s takes its terminal to no other lane, and ends it when closed',
    async (how) => {
      if (!at.driver().capabilities.remoteAttach) return
      const one = await opened()
      const two = await opened()
      if (at.driver().capabilities.focus) await at.driver().focus(two)
      const mine = pane(one, 110, 31)
      let ended = false
      mine.term.onExit(() => {
        ended = true
      })
      try {
        await becomes(one, '110x31')
        const { pid } = (await at.driver().get(one)) ?? {}
        if (how === 'killed') kill(pid ?? 0)
        else await at.driver().write(one, line('exit'))
        await until(async () => (await at.driver().get(one))?.alive === false, apart)
        if (!ended) mine.term.write('astray\r')
        await at.driver().write(two, line('after'))
        await at.waitFor(two, 'got:after')
        expect(await at.driver().capture(two, { lines: 50 })).not.toContain('astray')
        await at.driver().close(one)
        await until(() => ended, apart)
        expect(await at.driver().capture(two, { lines: 50 })).not.toContain('astray')
      } finally {
        mine.close()
      }
    },
  )

  it('a terminal asked for on a lane that has gone by then ends, and shows no other lane', async () => {
    if (!at.driver().capabilities.remoteAttach) return
    const one = await opened()
    const two = await opened()
    if (at.driver().capabilities.focus) await at.driver().focus(two)
    const command = attach(one, { embedded: true })
    await at.driver().close(one)
    const late = terminal(command, 90, 20)
    let ended = false
    late.term.onExit(() => {
      ended = true
    })
    try {
      await at.driver().write(two, line('theirs'))
      await at.waitFor(two, 'got:theirs')
      await until(() => ended, apart)
      expect(late.shown()).not.toContain('got:theirs')
      expect(await at.driver().get(two)).toMatchObject({ alive: true })
    } finally {
      late.close()
    }
  })
}
