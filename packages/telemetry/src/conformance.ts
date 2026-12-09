import { describe, expect, it } from 'vitest'
import type { MakeReporter, ReporterOptions } from './port.ts'

// The suite every reporter passes. It asserts the promise the port makes —
// that reporting never throws, never blocks, never sends what it was told not
// to, and always answers with a span that can be ended — rather than what any
// one of them puts on a wire.

export interface ReporterConformanceOptions {
  /** Somewhere to send that this reporter accepts. */
  dsn: string
}

export function reporterConformance(
  id: string,
  make: MakeReporter,
  options: ReporterConformanceOptions,
): void {
  const open = (over: Partial<ReporterOptions> = {}) =>
    make({
      dsn: options.dsn,
      release: 'tade@9.9.9',
      environment: 'test',
      errors: true,
      logs: true,
      metrics: true,
      traces: 1,
      agents: true,
      home: '/home/someone',
      sink: () => {},
      ...over,
    })

  describe(`${id} (reporter conformance)`, () => {
    it('says which it is, and whether anything is sent', async () => {
      const reporter = await open()
      expect(reporter.id).toBe(id)
      expect(typeof reporter.on).toBe('boolean')
      await reporter.close()
    })

    it('sends nothing when it has nowhere to send', async () => {
      const nowhere = await open({ dsn: '' })
      expect(nowhere.on).toBe(false)
      nowhere.trouble({ error: new Error('x'), where: 'the suite' })
      await expect(nowhere.flush(100)).resolves.toBeUndefined()
      await nowhere.close()
    })

    it('never throws, whatever it is given', async () => {
      const reporter = await open()
      expect(() => reporter.trouble({ error: new Error('boom'), where: 'the suite' })).not.toThrow()
      expect(() => reporter.trouble({ error: 'a string', where: 'the suite' })).not.toThrow()
      expect(() => reporter.trouble({ error: { odd: true }, where: 'the suite' })).not.toThrow()
      expect(() =>
        reporter.note({ at: Date.now(), level: 'info', said: 'something' }),
      ).not.toThrow()
      expect(() =>
        reporter.measure({ at: Date.now(), name: 'tade.x', kind: 'gauge', value: 1 }),
      ).not.toThrow()
      await reporter.close()
    })

    it('answers with a span that can be ended, whatever it does with it', async () => {
      const reporter = await open()
      const span = reporter.doing({ name: 'something', op: 'tade.test' })
      expect(() => {
        span.about({ task: 'app/refunds' })
        const inside = span.inside({ name: 'inside it', op: 'tade.test.inner' })
        inside.end()
        span.wrong(new Error('it went wrong'))
        span.end()
      }).not.toThrow()
      // Ending a span nobody timed is still nothing to worry about.
      const untimed = (await open({ traces: 0 })).doing({ name: 'x', op: 'tade.test' })
      expect(() => untimed.end()).not.toThrow()
      await reporter.close()
    })

    it('carries a trace on, and goes on with one somebody else began', async () => {
      // A node, a box and a request leaving Tade are other processes: what one
      // is handed is either nothing — no trace, its own — or a trace of the
      // one shape there is, and work begun from it is in the same trace.
      const reporter = await open()
      const begun = '0af7651916cd43dd8448eb211c80319c-b7ad6b7169203331-1'
      const span = reporter.doing({ name: 'went on', op: 'tade.test', from: { trace: begun } })
      const carried = span.carry()
      if (carried) {
        expect(carried.trace).toMatch(/^[0-9a-f]{32}-[0-9a-f]{16}(-[01])?$/)
        expect(carried.trace.slice(0, 32)).toBe(begun.slice(0, 32))
      }
      span.end()
      // What arrived in any other shape starts nothing and throws nothing.
      const odd = reporter.doing({
        name: 'odd',
        op: 'tade.test',
        from: { trace: '../../etc; drop' },
      })
      expect(odd.carry()?.trace.slice(0, 32) ?? null).not.toBe('../../etc; drop')
      odd.end()
      await reporter.close()
    })

    it('queues rather than sends, so nothing Tade does waits on the network', async () => {
      // The window draws four times a second on one thread, so a reporter
      // that sent where it was called would stop the drawing for as long as
      // the network took, and no key would end that wait — the same defect as
      // `execFileSync('security', …)` on the settings page.
      //
      // Asserted as "nothing was on the wire when the call returned" rather
      // than as a number of milliseconds: a duration is a fact about the
      // machine, and CI's is a machine four suites are running on.
      const sent: unknown[] = []
      const reporter = await open({ sink: (envelope) => sent.push(envelope) })
      reporter.trouble({ error: new Error('boom'), where: 'the suite' })
      reporter.note({ at: Date.now(), level: 'info', said: 'something' })
      reporter.measure({ at: Date.now(), name: 'tade.x', kind: 'gauge', value: 1 })
      reporter.doing({ name: 'something', op: 'tade.test' }).end()
      expect(sent).toEqual([])
      await reporter.flush(2_000)
      await reporter.close()
    })

    it('is not held open by a span nobody ended', async () => {
      // Every span that starts must end, and one day one will not. A flush
      // that waited for it would be a window that will not close, so what is
      // asserted is that both answer at all — the suite's own timeout is the
      // ceiling, and it is honest about being one.
      const reporter = await open()
      reporter.doing({ name: 'work nobody finished', op: 'tade.test' })
      await expect(reporter.flush(500)).resolves.toBeUndefined()
      await expect(reporter.close()).resolves.toBeUndefined()
    })

    it('carries on when what it sends to fails, and gives up in time', async () => {
      const angry = await open({
        sink: () => {
          throw new Error('the network is gone')
        },
      })
      angry.trouble({ error: new Error('boom'), where: 'the suite' })
      const started = Date.now()
      await expect(angry.flush(500)).resolves.toBeUndefined()
      expect(Date.now() - started).toBeLessThan(3_000)
      await angry.close()
    })

    it('sends nothing of a kind it was told not to send', async () => {
      const sent: unknown[] = []
      const reporter = await open({
        errors: false,
        logs: false,
        metrics: false,
        traces: 0,
        agents: false,
        sink: (envelope) => sent.push(envelope),
      })
      reporter.trouble({ error: new Error('boom'), where: 'the suite' })
      reporter.note({ at: Date.now(), level: 'info', said: 'something' })
      reporter.measure({ at: Date.now(), name: 'tade.x', kind: 'gauge', value: 1 })
      reporter.doing({ name: 'something', op: 'tade.test' }).end()
      await reporter.flush(500)
      // A session says a Tade ran; nothing it was told not to send is in it.
      const text = JSON.stringify(sent)
      expect(text).not.toContain('boom')
      expect(text).not.toContain('tade.x')
      expect(text).not.toContain('tade.test')
      await reporter.close()
    })

    it('closes without being opened, and twice', async () => {
      const reporter = await open()
      await reporter.close()
      await expect(reporter.close()).resolves.toBeUndefined()
    })
  })
}
