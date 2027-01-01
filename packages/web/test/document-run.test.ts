import { createHash } from 'node:crypto'
import { runInNewContext } from 'node:vm'
import { describe, expect, it } from 'vitest'
import { DocumentOrigins, WAIT_MS, WAITING_MOST } from '../src/document-origin.ts'
import { asking, runningAround, runningHeaders, runningHtml } from '../src/document-run.ts'

// A document whose own scripts run: what is done to it, and the address it is read at. That each
// wall holds is asked of real browsers, by `scripts/browser-doc-scripts.ts`.

const DESK = 'http://127.0.0.1:4100'
const made = (html: string, notes = false) => runningHtml(html, notes, DESK)
const scriptsOf = (html: string) =>
  [...html.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)].map((one) => one[1] ?? '')
const hashOf = (code: string) =>
  `'sha256-${createHash('sha256').update(code, 'utf8').digest('base64')}'`

/** What a script comes to once it asks the time: its last words, and how often it asked. */
function ran(code: string): { is: unknown; asks: number } {
  const window = { RTCPeerConnection: 1 } as Record<string, unknown>
  let asks = 0
  const is = runInNewContext(asking(code, false) ?? 'nothing()', {
    window,
    __tadeHeld: () => {
      asks += 1
    },
  })
  expect(window).not.toHaveProperty('RTCPeerConnection')
  return { is, asks }
}

describe('a script made to ask whether it has held the page', () => {
  it('asks in every loop and function, and comes to what it did', () => {
    expect(ran('let n=0;for(let i=0;i<3;i++)n+=i;n')).toEqual({ is: 3, asks: 3 })
    expect(ran('let n=0;while(n<4)n++;n')).toEqual({ is: 4, asks: 4 })
    expect(ran('let n=0;do n++;while(n<2);n').asks).toBe(2)
    expect(ran('let s="";for(const a of [1,2])for(const b in {x:1})s+=a+b;s')).toEqual({
      is: '1x2x',
      asks: 4,
    })
    expect(ran('const f=(n)=>n<1?0:1+f(n-1);f(3)')).toEqual({ is: 3, asks: 4 })
    expect(ran('const f=()=>({a:1});f().a').is).toBe(1)
    expect(ran('const f=(a)=>(b)=>a+b;f(1)(2)').is).toBe(3)
    expect(ran('class A{get x(){return 5}static{for(;;)break}};new A().x').is).toBe(5)
    expect(ran('let n=0;a:for(;;){for(;;){n++;break a}}n').is).toBe(1)
    expect(ran('if(false)for(;;);else 7').is).toBe(7)
    expect(ran('const f=()=>{while(false);return 2};f()').is).toBe(2)
  })

  it('leaves what it is strict about, and takes WebRTC away first', () => {
    expect(ran("'use strict';(function(){return this})()").is).toBeUndefined()
    expect(ran("(function(){'use strict';return this})()").is).toBeUndefined()
    expect(ran('function globalThis(){};var self={};typeof window.RTCPeerConnection').is).toBe(
      'undefined',
    )
  })

  it('is nothing where it cannot be read, or could hide the window or answer for the clock', () => {
    expect(asking('let = = 1', false)).toBeNull()
    expect(asking('var window=1;', false)).not.toBeNull()
    expect(asking('function window(){}', true)).toBeNull()
    expect(asking('export default function window(){}', true)).toBeNull()
    // The same words could be put in again as a module, under the hash they had as a script.
    expect(asking('function window(){}', false)).toBeNull()
    expect(asking('function __tadeHeld(){}', false)).toBeNull()
  })
})

describe('a document that runs', () => {
  it('names each script that may run by its hash, ours first, and lets no other', () => {
    const { html, policy } = made(
      '<!doctype html><script>let a=1</script><script type="module">let b=2</script><script src="x.js"></script><script type="text/template">no</script>',
    )
    const [ours = '', one = '', two = ''] = scriptsOf(html)
    expect(html.startsWith('<!doctype html><script>')).toBe(true)
    const rule = policy.split('; ').find((each) => each.startsWith('script-src'))
    expect(rule).toBe(`script-src ${hashOf(ours)} ${hashOf(one)} ${hashOf(two)} 'unsafe-eval'`)
    expect(policy).not.toMatch(/unsafe-inline'[^;]*;[^;]*script|nonce|https?:\/\/(?!127)|\*/)
  })

  it('loads nothing, sends nothing, and is nobody’s origin', () => {
    const rules = made('x').policy.split('; ')
    for (const rule of [
      "default-src 'none'",
      "form-action 'none'",
      "base-uri 'none'",
      "worker-src 'none'",
      "require-trusted-types-for 'script'",
      'trusted-types default',
      `frame-ancestors ${DESK}`,
      'sandbox allow-scripts',
    ])
      expect(rules).toContain(rule)
    expect(runningHeaders('p')).toMatchObject({
      'content-security-policy': 'p',
      'connection-allowlist': '()',
      'x-dns-prefetch-control': 'off',
      'cache-control': 'no-store',
    })
  })

  it('has no link, refresh or frame left in it, wherever it is written', () => {
    const { html } = made(
      '<LINK rel=preconnect href=//a><meta http-equiv=refresh><iframe srcdoc=x></iframe><div title="<link rel=x>"></div><!-- <embed> --><linked>',
    )
    const own = html.slice(html.indexOf('</script>'))
    expect(own).not.toMatch(/<(?:link|meta|iframe|embed)[\s>]/i)
    expect(own).toContain('<linked>')
  })

  it('opens a shadow root it writes shut, and says what is selected where it is commented on', () => {
    expect(made('<template shadowrootmode="closed">').html).toContain('shadowrootmode="open"')
    expect(made('x', true).html).toContain("say('passage'")
    expect(made('x').html).not.toContain("say('passage'")
  })

  it('leaves a script it cannot read with no hash', () => {
    const { policy } = made('<script>let = = 1</script>')
    expect(policy.match(/sha256-/g)).toHaveLength(1)
  })

  it('is framed by a page that frames its address and no other, and runs nothing', () => {
    const { html, policy } = runningAround('http://127.0.0.1:5000/name')
    expect(html).toContain('<iframe sandbox="allow-scripts" src="http://127.0.0.1:5000/name">')
    expect(policy.split('; ')).toEqual(
      expect.arrayContaining([
        "default-src 'none'",
        'frame-src http://127.0.0.1:5000',
        "frame-ancestors 'self'",
      ]),
    )
    expect(policy).not.toContain('script-src')
  })
})

describe('the address it is read at', () => {
  const page = { html: '<p>here</p>', policy: "default-src 'none'" }
  const door = { scheme: 'http', host: '127.0.0.1', bind: ['127.0.0.1'], tls: false } as const
  const opened = async (now = () => 0) => {
    const origins = new DocumentOrigins({ now, tls: () => null, warn: () => {} })
    const enter = async () => {
      const at = await origins.enter(page, door)
      if (typeof at !== 'string') throw new Error(at.refusal)
      return at
    }
    return { origins, enter }
  }

  it('is its own, answers one document once, and hands out no login', async () => {
    const { origins, enter } = await opened()
    const at = await enter()
    const got = await fetch(at)
    expect([got.status, await got.text()]).toEqual([200, page.html])
    expect(got.headers.get('set-cookie')).toBeNull()
    expect(got.headers.get('content-security-policy')).toBe(page.policy)
    expect((await fetch(at)).status).toBe(404)
    expect((await fetch(new URL('/', at))).status).toBe(404)
    expect(new URL(await enter()).origin).toBe(new URL(at).origin)
    await origins.close()
    await expect(fetch(at)).rejects.toThrow()
  })

  it('answers no other name for this machine, and nothing that waited too long', async () => {
    let now = 0
    const { origins, enter } = await opened(() => now)
    const at = await enter()
    expect((await fetch(at.replace('127.0.0.1', 'localhost'))).status).toBe(404)
    now = WAIT_MS
    expect((await fetch(at)).status).toBe(404)
    const first = await enter()
    for (let n = 0; n < WAITING_MOST; n++) await enter()
    expect((await fetch(first)).status).toBe(404)
    await origins.close()
  })

  it('says why where there is no certificate, or Tade is closing', async () => {
    const { origins } = await opened()
    expect(await origins.enter(page, { ...door, scheme: 'https', tls: true })).toEqual({
      refusal: 'the home network’s certificate is not here',
    })
    await origins.close()
    expect(await origins.enter(page, door)).toEqual({ refusal: 'Tade is closing' })
  })
})
