import { describe, expect, it } from 'vitest'
import { refusedFor } from '../src/assets/install.js'
import { restartVersionOf } from '../src/assets/next/ask.js'
import { trustPageOf } from '../src/assets/next/copy-hidden.js'
import { restartPutAway } from '../src/assets/next/restart-hidden.js'
import { DID_NOT_GO, GONE_BY_MS, restarter } from '../src/assets/restart.js'
import { shellBars } from '../src/assets/shell-bars.js'

// The bars the shell raises about the page itself, moved out of `boot.js`
// whole: which stand for which state, in what order, and that the two that
// reload do so only on a press — and the restart bar's press, which every
// paired device has but one paired in the clear, which is told who has.

const NONE = { refused: null, restart: false, changed: false, newer: false }
const DOES = { reload: () => {}, update: () => {}, restart: () => {}, hide: () => {} }

const STANDING = { going: false, said: null as string | null }

describe('the shell’s own bars', () => {
  it('raises none where nothing is owed', () => {
    expect(shellBars(NONE, DOES)).toEqual([])
  })

  it('stands them in their order: a copy refused, code newer, the page changed, a new version', () => {
    const all = shellBars({ refused: 'insecure', restart: true, changed: true, newer: true }, DOES)
    expect(all.map((one) => one.key)).toEqual(['refused', 'restart', 'changed', 'update'])
  })

  it('says why a copy was refused only where somebody can do something about it', () => {
    const [insecure] = shellBars({ ...NONE, refused: 'insecure' }, DOES)
    expect(insecure?.lead).toBe('This address cannot keep a copy of this page.')
    // A browser that keeps no copy by its own choice: nothing to press, so no bar over every page.
    expect(shellBars({ ...NONE, refused: 'cannot' }, DOES)).toEqual([])
  })

  it('points a device that does not trust the home network’s certificate at installing it, once', () => {
    const trust = () => {}
    const hid: string[] = []
    const does = { ...DOES, trust, hideCopy: (why: string) => hid.push(why) }
    const [bar] = shellBars({ ...NONE, refused: 'untrusted' }, does)
    expect(bar?.lead).toBe('This device does not trust this machine’s certificate yet.')
    expect(bar?.press?.said).toBe('Install the certificate')
    expect(bar?.press?.does).toBe(trust)
    bar?.shut?.()
    expect(hid).toEqual(['untrusted'])
    // Put away, it stays away for that reason, and comes back for another.
    expect(shellBars({ ...NONE, refused: 'untrusted', copyHidden: 'untrusted' }, does)).toEqual([])
    expect(shellBars({ ...NONE, refused: 'insecure', copyHidden: 'untrusted' }, does)).toHaveLength(
      1,
    )
  })

  it('reads a worker refused over https as a certificate this device does not trust', () => {
    const security = Object.assign(new Error('bad certificate'), { name: 'SecurityError' })
    expect(refusedFor(security, 'https:')).toBe('untrusted')
    expect(refusedFor(security, 'http:')).toBe('cannot')
    expect(refusedFor(new TypeError('no'), 'https:')).toBe('cannot')
  })

  it('opens the certificate’s page on this machine’s own name and port, over plain http', () => {
    expect(trustPageOf('https://mk7pq3xvfw.local:7655/?v=agents')).toBe(
      'http://mk7pq3xvfw.local:7655/ca',
    )
  })

  it('reloads only on a press', () => {
    const [changed] = shellBars({ ...NONE, changed: true }, DOES)
    const [update] = shellBars({ ...NONE, newer: true }, DOES)
    expect(changed?.press?.said).toBe('Reload')
    expect(update?.press?.said).toBe('Reload')
  })
})

describe('the restart bar', () => {
  it('is one line of news that leads to where Tade is restarted, and never restarts it', () => {
    const [bar] = shellBars({ ...NONE, restart: true, theirs: true }, DOES)
    expect(bar?.lead).toBe('Tade’s code changed since it started.')
    expect(bar?.under).toBe('')
    expect(bar?.press?.said).toBe('Restart…')
    expect(bar?.press?.does).toBe(DOES.restart)
    expect(bar?.shut).toBe(DOES.hide)
  })

  it('offers a device paired in the clear no way there, and says where it is restarted', () => {
    const [bar] = shellBars({ ...NONE, restart: true, theirs: false }, DOES)
    expect(bar?.press).toBeUndefined()
    expect(bar?.under).toBe('It is restarted at the machine.')
  })

  it('stays put away once hidden, until Tade says it again', () => {
    expect(shellBars({ ...NONE, restart: true, theirs: true, hidden: true }, DOES)).toEqual([])
  })

  it('stays put away for the version it was put away for, and comes back for the next', () => {
    // Nothing newer on disk: no bar, whatever was put away.
    expect(restartPutAway(null, '0.6.0')).toBe(false)
    expect(restartPutAway('0.6.0', null)).toBe(false)
    expect(restartPutAway('0.6.0', '0.6.0')).toBe(true)
    expect(restartPutAway('0.7.0', '0.6.0')).toBe(false)
  })

  it('reads the version a restart frame names, and none from one that names none', () => {
    expect(restartVersionOf('{"version":"0.6.0"}')).toBe('0.6.0')
    expect(restartVersionOf('{}')).toBe('')
    expect(restartVersionOf('not json')).toBe('')
  })

  it('says a restart pressed on Updates is going, and one that never went, over every page', () => {
    const going = { ...NONE, restart: true, hidden: true, restarting: { ...STANDING, going: true } }
    const [bar] = shellBars(going, DOES)
    expect([bar?.key, bar?.lead, bar?.press, bar?.shut]).toEqual([
      'restart-going',
      'Tade is starting again.',
      undefined,
      undefined,
    ])
    const stuck = shellBars(
      { ...NONE, restart: true, restarting: { ...STANDING, said: DID_NOT_GO } },
      DOES,
    )
    expect(stuck.map((one) => [one.key, one.under])).toEqual([['restart-said', DID_NOT_GO]])
    // What the machine answered the press itself is said where it was pressed.
    const refused = shellBars(
      { ...NONE, restart: true, theirs: true, restarting: { ...STANDING, said: 'no window' } },
      DOES,
    )
    expect(refused.map((one) => one.key)).toEqual(['restart'])
  })
})

describe('the restart press', () => {
  // A paired device: the person's own.
  const FULL = { device: 'dev_7f3a9c21', label: 'iPhone' }

  /** A press against answers in order, recording what was sent. */
  function pressing(answers: { status: number; body: unknown }[], you: unknown = FULL) {
    const sent: unknown[] = []
    let painted = 0
    // The clock, held: each deadline the press sets, run when a test says.
    const due: { fn: () => void; ms: number }[] = []
    const one = restarter(
      {
        ask: async (_method, path, body) => {
          sent.push({ path, body })
          return answers.shift() ?? { status: 0, body: null }
        },
        session: () => you,
      },
      () => {
        painted += 1
      },
      (fn, ms) => due.push({ fn, ms }),
    )
    return { one, sent, due, painted: () => painted }
  }

  const settle = () => new Promise((done) => setTimeout(done, 0))

  it('sends nought first, then the number the machine answered, and is going once it says so', async () => {
    const { one, sent } = pressing([
      { status: 200, body: { restarting: false, stops: 2, said: null } },
      { status: 200, body: { restarting: true, stops: 2, said: null } },
    ])
    await one.press()
    expect(one.standing()).toMatchObject({ theirs: true, armed: true, stops: 2, going: false })
    await one.press()
    expect(sent).toEqual([
      { path: '/api/restart', body: { stops: 0 } },
      { path: '/api/restart', body: { stops: 2 } },
    ])
    expect(one.going()).toBe(true)
    // Going, a press asks nothing more; back, it starts from nothing.
    one.press()
    await settle()
    expect(sent).toHaveLength(2)
    one.back()
    expect(one.standing()).toMatchObject({ armed: false, stops: 0, going: false, said: null })
  })

  it('keeps what the machine said where it cannot, and a trouble where nothing answered', async () => {
    const cannot = pressing([
      { status: 200, body: { restarting: false, stops: null, said: 'no window' } },
    ])
    cannot.one.press()
    await settle()
    expect(cannot.one.standing()).toMatchObject({ said: 'no window', cannot: true })
    const down = pressing([{ status: 0, body: null }])
    down.one.press()
    await settle()
    expect(down.one.standing().said).not.toBeNull()
    expect(down.one.standing().cannot).toBe(false)
  })

  it('says a restart did not happen where the stream never ended by its deadline', async () => {
    const going = { status: 200, body: { restarting: true, stops: 0, said: null } }
    const stuck = pressing([going])
    stuck.one.press()
    await settle()
    expect(stuck.due.map((one) => one.ms)).toEqual([GONE_BY_MS])
    for (const one of stuck.due) one.fn()
    expect(stuck.one.standing()).toMatchObject({ going: false, said: DID_NOT_GO, cannot: false })
    // Ended in time, the deadline finds it going and leaves it.
    const went = pressing([going])
    went.one.press()
    await settle()
    went.one.ended()
    for (const one of went.due) one.fn()
    expect(went.one.going()).toBe(true)
  })

  it('reads whether this device may ask off its own session', () => {
    expect(pressing([]).one.standing().theirs).toBe(true)
    expect(pressing([], { ...FULL, clear: true }).one.standing().theirs).toBe(false)
    expect(pressing([], null).one.standing().theirs).toBe(false)
  })
})
