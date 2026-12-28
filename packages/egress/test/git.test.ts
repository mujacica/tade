import { describe, expect, it } from 'vitest'
import { judgePush, ownBranch, readPush, refusedReport, ZERO } from '../src/git.ts'

const A = 'a'.repeat(40)
const B = 'b'.repeat(40)
const pkt = (s: string) => `${(Buffer.byteLength(s) + 4).toString(16).padStart(4, '0')}${s}`

describe('what a push asks for', () => {
  it('is read up to the flush, capabilities from the first line', () => {
    const body = Buffer.from(
      `${pkt(`${ZERO} ${A} refs/heads/tade/tade/x/work\0report-status side-band-64k agent=git/2\n`)}${pkt(`${A} ${B} refs/heads/main\n`)}0000PACK...`,
    )
    const read = readPush(body)
    expect(read).toMatchObject({
      kind: 'read',
      push: {
        capabilities: ['report-status', 'side-band-64k', 'agent=git/2'],
        commands: [
          { old: ZERO, next: A, ref: 'refs/heads/tade/tade/x/work' },
          { old: A, next: B, ref: 'refs/heads/main' },
        ],
      },
    })
  })

  it('waits for more, and refuses what is not a command list', () => {
    expect(readPush(Buffer.from(pkt(`${ZERO} ${A} refs/heads/x\n`)))).toEqual({ kind: 'more' })
    expect(readPush(Buffer.from('zzzz'))).toEqual({ kind: 'bad', why: 'not a pkt-line' })
    expect(readPush(Buffer.from('0002'))).toMatchObject({ kind: 'bad' })
    expect(readPush(Buffer.from(`${pkt('shallow abc\n')}0000`))).toMatchObject({
      kind: 'bad',
      why: /not a ref update/,
    })
    expect(readPush(Buffer.from(`${pkt(`nothex ${A} refs/heads/x\n`)}0000`))).toMatchObject({
      kind: 'bad',
    })
  })

  it('allows only the branch a box was made on, where its name does not say whose it is', () => {
    const asked = ['fix', 'fix/work', 'tade/x', 'main'].map((name) => ({
      old: ZERO,
      next: A,
      ref: `refs/heads/${name}`,
    }))
    const refused = judgePush('app/x', asked, 'fix').flatMap((one) => (one.why ? [one.ref] : []))
    expect(refused).toEqual(['refs/heads/tade/x', 'refs/heads/main'])
  })

  it('allows the task’s own branch — the one its box is on — and what is under it, force-pushed or not, and nothing else', () => {
    const task = 'tade/x'
    const own = 'only refs/heads/tade/x and refs/heads/tade/x/* may be pushed'
    expect(ownBranch(task)).toBe('refs/heads/tade/x')
    expect(
      judgePush(task, [
        { old: ZERO, next: A, ref: 'refs/heads/tade/x' },
        { old: A, next: B, ref: 'refs/heads/tade/x' },
        { old: ZERO, next: A, ref: 'refs/heads/tade/x/work' },
        { old: A, next: B, ref: 'refs/heads/main' },
        { old: ZERO, next: A, ref: 'refs/heads/tade/y' },
        { old: ZERO, next: A, ref: 'refs/heads/tade/xy' },
        { old: ZERO, next: A, ref: 'refs/heads/tade/tade/x/work' },
        { old: ZERO, next: A, ref: 'refs/tags/v1' },
        { old: A, next: ZERO, ref: 'refs/heads/tade/x' },
        { old: ZERO, next: A, ref: 'refs/heads/tade/x/' },
        { old: ZERO, next: A, ref: 'refs/heads/tade/x/../../main' },
      ]).map((v) => v.why),
    ).toEqual([
      null,
      null,
      null,
      own,
      own,
      own,
      own,
      own,
      'deleting a branch is not allowed',
      own,
      own,
    ])
  })

  it('reports a refusal as git prints it, in the side band when asked for one', () => {
    const verdicts = [
      {
        ref: 'refs/heads/main',
        why: 'only refs/heads/tade/x and refs/heads/tade/x/* may be pushed',
      },
    ]
    const plain = Buffer.from(refusedReport(['report-status'], verdicts)).toString()
    expect(plain).toBe(
      `${pkt('unpack ok\n')}${pkt('ng refs/heads/main only refs/heads/tade/x and refs/heads/tade/x/* may be pushed\n')}0000`,
    )
    const banded = Buffer.from(refusedReport(['side-band-64k'], verdicts)).toString('latin1')
    expect(banded).toContain('\x02tade egress: this push was refused before it reached the forge')
    expect(banded).toContain('\x01')
    expect(banded.endsWith('0000')).toBe(true)
  })
})
